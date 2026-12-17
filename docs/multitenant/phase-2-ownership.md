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
