# Phase 2, tranche 2: design (draft for your decisions)

Status: **design only**. Nothing here is built or migrated. Facts below were read from the code and schema; anything not verified is marked [V].
Builds on `phase-2-ownership.md` (tranche 1: campaigns, leads, templates, agents) and the approved decisions (unified CRM, many orgs per user, Career Agent personal, org-level unsubscribes, org-selector briefs).

## 0. Rules that apply to everything below
1. **Ownership = organization; the person who did it is recorded separately** (`userId`/`createdBy` stays as the actor).
2. **Same four steps per table:** nullable `orgId` -> dual-write -> resumable backfill -> flagged read switch. Contract (NOT NULL + FK) only after zero NULLs and your approval.
3. **Org id always comes from the server** (`ownerScope`), never from the browser.
4. **Secrets and money are the exceptions:** each gets its own rule (sections D, E), not the generic one.
5. `ORG_SCOPED_READS` flips **once**, after every section marked "reads" below is converted. Until then it stays off.

## A. Team CRM (`CrmMember`, `LeadAssignment`, `CrmTask`, `CrmNote`) -> Membership
**Today:** a "workspace" is one user (`ownerId`). `resolveWorkspace` returns the user's own workspace if they own any campaign, otherwise the one they were invited to. So a person who owns campaigns and is also invited elsewhere can only ever reach their own. Roles: owner / admin / member.
**Target:** the workspace *is* the active organization. Roles come from `Membership` (owner/admin/manager/agent/viewer).
- `LeadAssignment.ownerId`, `CrmTask.ownerId`, `CrmNote.ownerId` -> add `orgId` (backfill = personal org of `ownerId`). `assigneeId`/`authorId`/`createdBy` stay user ids and must be **active members of that org** (checked server side on every assign).
- `CrmMember` rows -> `Membership` (active) and `Invitation` (invited). Role map: `admin`->`admin`, `member`->`agent`. The migration is idempotent and **keeps `CrmMember` read-only** until cutover; the invite-by-verified-email rule is preserved (already how `acceptInvitation` works).
- `resolveWorkspace` is replaced by `resolveOrgContext`; `requireCrm` keeps its signature so the ~11 call sites do not change, but `ownerId` becomes the org's owner id for legacy fields and `orgId` is added.
- Visibility: `agent` sees assigned + unassigned contacts (today's "member" rule); `manager`/`admin`/`owner` see all; `viewer` read-only. Location-restricted membership comes with Locations (Phase 4).
**Reads to convert:** `/api/crm/*`, lead list/search, inbox, replies, activity, overview (`acqData`), appointments. **Senders:** `outreachSender`, `waCampaign` and the cron gate campaigns by `userId`; they switch to `orgId` + "actor is an active member with send rights".
**Risk:** a user who today owns a workspace *and* is a teammate elsewhere changes behaviour (they gain access to both). Intended.
**Verification:** counts per ownerId before/after; every `LeadAssignment.assigneeId` is a member of the lead's org; orphan report.

## B. Contacts: do not build a second CRM
`OutreachLead` remains the contact record in this tranche, scoped by org. The unified `Contact` (identities, companies, merge, channel histories) is Phase 9 and will be filled **from** leads, prospects and chats, so nothing here is duplicated. Suppression stays per user in tranche 2 and becomes org-level (unsubscribes) + platform-level (confirmed spam complaints) when `Suppression` lands (decision 4).

## C. Classic CRM prospects (`Prospect`, `Conversation`, `OutreachDraft`, `OutreachSignal`, `DemoSite`)
`Prospect` is the "saved business" board of the classic app (30 files, 52 calls: the widest surface).
- **Owner = organization.** `Prospect`, `DemoSite`, `OutreachDraft`: add `orgId`. `Conversation` inherits via `Prospect`.
- `OutreachSignal` ("someone already contacted this business") is unique on `(businessId, userId)`: becomes `(businessId, orgId)` so two members of one org don't both cold-contact the same business. Add `orgId`, keep the old unique until contract.
- `DemoSite` has a public `slug`: public URLs must keep working; only ownership changes.
**Decision needed:** are classic-app prospects shared with the whole org (recommended, consistent with a unified CRM) or private to their saver? (D1 below.)

## D. Integrations (`IntegrationConnection`) — secrets
**Facts:** unique `(userId, provider)`; secrets sealed with AES-GCM using a key derived from `NEXTAUTH_SECRET` (**global, not per user**), so moving ownership needs **no re-encryption**. 6 call sites read them via `getConnection`.
**Problem:** providers are two different things: shared business assets (WhatsApp Business number, CRM webhook, Airtable, Calendar) vs personal sending identities (a person's Gmail/SMTP mailbox: replies come to *them*).
**Design:** add `orgId` and `scope` (`org` | `user`):
- `org`-scope: WhatsApp Business, CRM webhook/API, Airtable, Calendar, enrichment keys. One per `(orgId, provider)`. Created/replaced by `admin`+; `agent` may *use*, never read, the secret.
- `user`-scope: mailbox (SMTP/Gmail) stays one per `(orgId, userId, provider)`; campaigns send from the **campaign owner's** mailbox unless an org mailbox is configured (so replies reach a real person).
- New unique: `(orgId, scope, userId-or-null, provider)`; old unique kept until contract.
- Secrets are **never returned to the browser** (verify current routes do this [V]) and every read/write is audit-logged (`OrgAuditLog`).
- Backfill: existing rows become `user`-scope in the user's personal org (zero behaviour change); admins can promote to `org` scope explicitly.
- Webhook URLs/OAuth redirects keep resolving by `userId` for existing connections.
**Risk:** getting scope wrong sends from the wrong mailbox: tests assert the sender picks the owner's mailbox.

## E. Wallets and credits (`EmailWallet`, `EmailCreditLedger`) — money
**Facts:** wallet and allowance are per user; allowance depends on `User.plan` and billing is still `User`-level (Phase 0b), not org-level.
**Recommendation: do NOT move money in tranche 2.** Moving credits before org billing exists (Phase 5) would split a balance across two ownership models. Keep user-level; in Phase 5 create `CreditWallet(orgId)` per personal org, copy balances once inside a transaction with a ledger entry on both sides (idempotent by reference), then freeze the old wallet. Until then a business org simply uses its creator's wallet/plan (stated plainly in the UI).

## F. AtlasBrief / BillingBrief (decision 7: org selector, personal history kept)
- Add `orgId`; backfill = personal org of `userId` (so **all history appears under the personal org**, nothing lost).
- New unique `(orgId, userId, date)` (old `(userId, date)` kept until contract). Generation runs per org; the selector chooses which org's brief you read.
- Inputs (`coldLeadWhere`, stale prospects) switch to org scope with the rest of section A/C.

## G. Activity feeds (`AgentActivity`, `CampaignLog`, replies)
`AgentActivity` -> `orgId` (feed = org activity; `userId` = who triggered). `CampaignLog/Reply` inherit via campaign. This is what feeds Home's "team activity" and Agent Activity (UI-4).

## H. Suppression, limits, usage
Per-user counters (`UsageRecord`, `DailyLog`, sending caps) stay per user in this tranche; org allowances arrive with Phase 6 (metering). Unsubscribe/bounce checks in `addLeads` stay per user until the org-level `Suppression` table exists, then become org-wide.

## I. Order of work (each step independently shippable, flag stays off until the end)
1. **2a Team CRM + lead reads:** orgId on LeadAssignment/CrmTask/CrmNote; CrmMember -> Membership migration job; convert lead/CRM/inbox/overview reads; senders gate on org membership.
2. **2b Prospects:** Prospect/DemoSite/OutreachDraft/OutreachSignal.
3. **2c Integrations:** scope column, admin-only management, sender mailbox choice.
4. **2d Briefs + activity feed.**
5. **Flip `ORG_SCOPED_READS`** in staging, run the ownership report (zero NULLs), then production.
6. Money (E) waits for Phase 5.
Each step: migration (additive + down), backfill + dry run, tests on real MySQL, runbook entry, **your approval before anything touches production**.

## J. Decisions I need from you
| # | Question | My recommendation |
|---|---|---|
| D1 | Classic-app saved prospects: shared with the org or private to the saver? | Shared with the org |
| D2 | Mailbox integrations: stay personal (send as the person), or one shared org mailbox? | Personal by default; admins may add an org mailbox |
| D3 | Who can connect/replace org-level integrations (WhatsApp, CRM, Calendar)? | `admin` and `owner` only |
| D4 | Credits/wallet: confirm they stay per user until org billing (Phase 5)? | Yes |
| D5 | `agent` role: sees only assigned + unassigned contacts (today's "member"), or all org contacts? | Assigned + unassigned; managers see all |
| D6 | Users who own campaigns AND were invited as teammates elsewhere: give them both organizations? | Yes |
| D7 | Should the personal-org backfill skip accounts that only ever joined someone else's team (carried over from Phase 1)? | Skip them: no personal org until they use one |
