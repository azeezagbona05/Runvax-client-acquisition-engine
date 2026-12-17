# Phase 2: organization data ownership (tranche 1)

## Why
Every business table is keyed by `userId`, so a new organization shows the same data as the one before. Phase 2 moves ownership to the organization, table by table, without a big-bang rewrite.

## Method (expand, backfill, switch, contract)
1. **Expand (migration 26, additive):** nullable `orgId` + index on the table. No foreign key yet (added in the contract step, once no NULLs remain).
2. **Dual-write (this change):** every new row records `userId` (creator) **and** `orgId` (active organization, resolved on the server).
3. **Backfill (resumable):** stamp old rows with their owner's personal organization; leads copy their campaign's organization.
4. **Switch reads:** behind `ORG_SCOPED_READS=1`. Off = exactly the old behaviour.
5. **Contract (later, needs approval):** NOT NULL + foreign key + drop the userId-only paths.

## Table classification
| Class | Tables | Decision |
|---|---|---|
| **Tranche 1 (done)** | OutreachCampaign, OutreachLead, CampaignTemplate, CustomAgent | orgId added, dual-write, backfill, scoped reads on the main routes |
| **Children (inherit via parent, no orgId)** | CustomAgentPost/Chat, KnowledgeSource/Chunk, CampaignLog, CampaignReply, LeadWhatsApp, LeadAppointment | filtered through the parent (`agent: <scope>`); orgId only if a query needs it |
| **Tranche 2 (next)** | Prospect (classic CRM), CrmMember/LeadAssignment/CrmTask/CrmNote (team CRM -> Membership), IntegrationConnection, EmailWallet/ledger, AgentActivity, AtlasBrief/BillingBrief (org selector per decision 7) | needs design: integrations hold sealed secrets; wallets are billing |
| **Personal, never org-owned** | Career* tables, JobListing/Match/Application, WebAuthn, Account/Session, tokens, UserSettings, SupportTicket | Career Agent stays personal (decision 3) |
| **System / admin** | Acquisition* (admin-only), PaymentEvent/Refund/SubscriptionHistory, GrowthVisit, platform campaigns | not tenant data; platform campaigns are stamped with the admin's personal org |

## What is scoped in tranche 1
Agents: list, create, detail/update/delete, run, test, Telegram, posts, summary, analytics. Campaigns: list, create, detail/update/delete, personalize, verify, leads, preflight, test, results, reschedule. Templates: list/create/update/delete. Leads are stamped from their campaign.

## NOT scoped yet (so the flag must stay OFF)
Leads list page, CRM, inbox/replies, email activity, overview numbers (`acqData`), appointments, integrations, MCP tools, the cron sender (`outreachSender` still gates on `userId`), and suppression/unsubscribe checks (still per user; they become org-level with the CRM phase). Switching reads on now would make some pages organization-scoped and others not.

## Rollout runbook (needs your approval at each production step)
1. Back up (the `mysqldump` client cannot reach the server: use a host export or an older client).
2. Apply migration 26 (`scripts/apply-v2-migration.sh`); additive, instant `ADD COLUMN`.
3. Deploy this code (dual-write starts; reads unchanged).
4. `POST /api/admin/tenant/backfill` (admin): personal orgs first; then `{table}` for OutreachCampaign, CampaignTemplate, CustomAgent, then OutreachLead. Each is a dry run unless `dryRun:false`; repeat until `done`.
5. `GET /api/admin/tenant/backfill` -> `ownership` must show `withoutOrg: 0` for every table.
6. After tranche 2 ships: set `ORG_SCOPED_READS=1`.
Rollback: unset the flag (instant); `26_org_ownership_core/down.sql` drops the columns.

## Known limits
- A collaborator (member of an org, not the creator) can read org rows once the flag is on, but the sender/cron still check `userId`, so they cannot send another member's campaign. Role rules arrive in Phase 4.
- Viewers/agents are not yet blocked from writing: backend role enforcement per action is Phase 4.

---

# Tranche 2a: team CRM and lead reads

Implements the accepted Tranche 2 design (D1-D7) for the team CRM and for reads of leads. Nothing here touches wallets, integrations, prospects or briefs (Tranche 2b).

## What changed
- **Migration `27_org_team_crm`** (additive): nullable `orgId` + index on `LeadAssignment`, `CrmTask`, `CrmNote`. `down.sql` drops them. Leads remain the contact record.
- **Legacy team -> organizations** (`src/lib/org/legacyTeam.ts`): a `CrmMember` (owner + email + admin|member) becomes a `Membership` in the owner's personal organization (admin->admin, member->agent). Pending invitations become `Invitation` rows with token hash `legacy-<CrmMember.id>`, claimable ONLY by signing in with that VERIFIED address (same behaviour as before). `CrmMember` is never edited or deleted by the migration. Runs on demand per user (`resolveOrgContext`, 60 s memo) and in bulk via `POST /api/admin/tenant/backfill {legacyTeam:true}` (dry run by default, resumable).
- **D7**: a user who only joined someone's team gets no personal organization (`onlyJoinedTeams`); the personal-org backfill skips them too.
- **Access** (`src/lib/crm/access.ts`): two modes behind `ORG_SCOPED_READS`. Off = the original workspace rules, untouched. On = the active organization (resolved server-side from memberships, never from the browser id) and the caller's role:
  | Role | Contacts | Assign | Team |
  |---|---|---|---|
  | owner / admin | all | anyone | invite, change roles, remove |
  | manager | all | anyone | none |
  | agent | unassigned + assigned to them | take unassigned / hand back own | none |
  | viewer | unassigned only (conservative) | read-only everywhere | none |
  Assignees must be active members. Admins cannot touch or invite owners; the last owner can never be demoted or removed.
- **Converted to org scope + role visibility:** `/api/crm/{contacts,contacts/[id],contacts/[id]/notes,tasks,tasks/[id],team,team/[id],today}`; `/api/client-acquisition/{inbox,activity,leads,search,overview,replies,workforce}`; gates in `pipeline/[leadId]`, `appointments/[leadId]`, `outreach-campaigns/[id]` (lead list) and `outreach-campaigns/[id]/leads/[leadId]`. Viewers get 403 on every write above. New CRM rows record `orgId` (dual-write).
- **Team screen in org mode** lists Memberships/Invitations (ids are their ids) and mirrors role changes/removals into `CrmMember` so the legacy sync cannot resurrect a removed person; in flag-off mode team edits are mirrored into the organization tables for the same reason.
- **Backfill** (`ownership.ts`) now also covers `LeadAssignment`, `CrmTask`, `CrmNote` (from their lead; tasks with no lead from the owner's personal org). Run leads first.

## Deliberately unchanged
Ingestion and senders (`acqReplies`, `outreachSender`, WhatsApp, cron, reply respond/book) still act with the campaign creator's mailbox/calendar (`userId`): mailboxes are personal (D2). A teammate can read and work contacts but cannot send as someone else. MCP tools unchanged.

## Runbook additions (each production step needs approval)
1. Apply 26 then 27 (`scripts/apply-v2-migration.js`, additive). 2. Deploy (dual-write starts, reads unchanged). 3. Personal-org backfill (D7-aware). 4. `{legacyTeam:true}` dry run, then real. 5. Ownership backfills in order: campaigns/templates/agents, OutreachLead, LeadAssignment, CrmTask, CrmNote. 6. `GET` report: `withoutOrg: 0` everywhere. 7. Flag only after 2b.
Rollback: unset the flag; `27/down.sql`. Invitations created in org mode are lost on a flag-off rollback only if they never reached `CrmMember` (they are not mirrored).

## Known limits
- The CRM screens still read `me.role` in the old vocabulary (owner/admin/member); managers/viewers are enforced server-side but the UI does not yet hide controls for them (`me.orgRole` is returned for the UI phase).
- Flag off keeps the old rule that a member sees the whole workspace.
- Reply respond/book by a teammate needs their own mailbox/calendar.

---

# Tranche 2b: prospects, integrations, sending, briefs

Code: `src/lib/org/{prospects,integrations,integrationStore,sender,briefs}.ts`, routes `/api/orgs/integrations[/provider]`, migration `28_org_integrations_prospects`. Permission table: `permission-matrix.md`. Still behind `ORG_SCOPED_READS` (off).

## Migration 28 (additive, reversible)
`Prospect.orgId` (+ index), `OutreachCampaign.senderKind` (NOT NULL DEFAULT `'personal'`, so every existing campaign keeps its own mailbox), new tables `OrgIntegration` and `OrgBrief` (FK to Organization, cascade). `down.sql` drops exactly these. Apply with `scripts/apply-v2-migration.js` (idempotent). The app code from this tranche needs 28 applied: roll the code back before running `down.sql`.

## Saved prospects (D1)
Organization-owned, shared by every member, deduplicated per organization (a teammate saving a business that is already saved gets the shared record). Viewers read only. Existing rows keep `userId`; `orgId` is backfilled from the owner's personal organization (`Prospect` added to the ownership backfill, order: any time after the personal-org backfill). Limit: the database still enforces one row per (person, business) until the contract step, so the same person cannot hold one business in two organizations (the API answers 409 with a clear message). Plan limits still count the person's own saves.

## Integrations (D2, D3)
Organization-level WhatsApp Business, CRM webhook, Google calendar and a shared mailbox live in `OrgIntegration`, sealed with the same key as personal ones (do not change `NEXTAUTH_SECRET`). Only owners/admins connect, replace, test or remove (checked in the route and again in the service); each change writes an `integration.*` row to the organization audit log with non-secret facts only. Members see status, never credentials; the webhook signing secret is returned once at connect time, as the personal webhook already does. Personal mailboxes are unchanged and remain the default.

## Sending and ingestion
- **Explicit sender per campaign** (`senderKind`): `personal` (creator's mailbox) or `org` (shared mailbox). Validated on create/edit (role must be able to use it; the mailbox must be connected; cannot change while running). **No silent fallback**: a campaign whose chosen sender is unavailable does not send, and removing the shared mailbox pauses its running campaigns.
- **Inbound routing:** the cron and the Inbox check read the shared mailbox and file replies only on contacts of campaigns that send *from it in that organization*; the reply is recorded against the campaign creator (so existing screens keep working) and is visible to the organization through organization scope. The personal inbox scan now skips shared-sender campaigns. Reply emails go out from the campaign's own sender; a teammate may answer only shared-sender campaigns.
- **Calendar:** booking takes an explicit `calendar: "personal" | "org"`. The organization calendar requires a role that may use it, a contact the caller can see, and a connected org calendar. Meeting webhooks also go to the organization webhook.
- **Histories preserved:** existing campaigns, leads, replies and email history are untouched; replies keep their original `userId`.

## Briefs (decision 7)
Personal organization: unchanged (`AtlasBrief` / `BillingBrief`, history intact). A business organization gets one `OrgBrief` per person per day, built from the organization's shared prospects, never readable by other members or organizations. Atlas delegated actions follow the selected organization (viewers are refused). The billing brief says plainly that plan and usage are the person's own. The Command Centre reloads briefs when the organization switcher changes. Active only when `ORG_SCOPED_READS=1`.

## Wallets (D4)
No code path in this tranche reads or writes `EmailWallet`, ledgers, plans or payments (a test asserts no wallet rows are created).

## Backfills to verify before cutover
Order: personal orgs → `{legacyTeam:true}` → OutreachCampaign / CampaignTemplate / CustomAgent / **Prospect** → OutreachLead → LeadAssignment / CrmTask / CrmNote. `GET /api/admin/tenant/backfill` must report `withoutOrg: 0` for all eight tables (and `OrgIntegration` needs none: it is born with an org).
