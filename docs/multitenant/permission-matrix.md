# RUNVAX permission matrix (organization roles)

Roles, highest to lowest: **Owner > Admin > Manager > Agent > Viewer.** Every cell below is enforced on the **server**; the screens only hide controls that would be refused.
Rules apply when `ORG_SCOPED_READS=1`. While the flag is off the product behaves exactly as before (account-level data, legacy team roles owner / admin / member).

Legend: ✅ allowed · 🔒 allowed only for rows the role can see · ⛔ refused · ➖ not built yet (see "Not implemented")

| Area | Owner | Admin | Manager | Agent | Viewer | Notes |
|---|---|---|---|---|---|---|
| **Contacts** (leads) read | ✅ all | ✅ all | ✅ all | 🔒 unassigned + own | 🔒 unassigned only | Contacts assigned only to another person are hidden from agents and viewers (404, also on writes). Viewer visibility is the conservative initial policy. |
| Contacts edit (stage, deal value) | ✅ | ✅ | ✅ | 🔒 | ⛔ | |
| **Assignments** assign to anyone | ✅ | ✅ | ✅ | ⛔ | ⛔ | Assignee must be an active member of the organization. |
| Assignments claim unassigned / hand back own | ✅ | ✅ | ✅ | ✅ | ⛔ | |
| **Tasks** read | ✅ all | ✅ all | ✅ all | 🔒 own, unassigned, or on a visible contact | 🔒 same | |
| Tasks create / complete | ✅ | ✅ | ✅ | 🔒 | ⛔ | |
| Tasks edit / reassign / delete | ✅ | ✅ | ✅ | creator or assignee (delete: creator) | ⛔ | |
| **Notes** read / add | ✅ | ✅ | ✅ | 🔒 | read only | Notes inherit the contact's visibility. |
| **Opportunities** (stage and deal value on a contact) | ✅ | ✅ | ✅ | 🔒 | ⛔ | There is no separate opportunity record: it is the contact's stage and deal value. |
| **Appointments** read / update outcome | ✅ | ✅ | ✅ | 🔒 | ⛔ | Booking: see Integrations. |
| **Saved prospects** read | ✅ all | ✅ all | ✅ all | ✅ all | ✅ all | Shared org-wide (decision D1). |
| Saved prospects save / edit | ✅ | ✅ | ✅ | ✅ | ⛔ | One record per business per organization. |
| Saved prospects delete (soft) | ✅ | ✅ | ✅ | ⛔ | ⛔ | **Approved.** Soft delete; records who and when; audited; only that organization's record. |
| **Campaigns** list / read | ✅ | ✅ | ✅ | ✅ | ✅ | Organization scope (tranche 1). |
| Campaigns create / edit | ✅ | ✅ | ✅ | ✅ | ⛔ for the shared sender | Plan gating (Email Blast) still applies to sending. |
| Campaign sender = shared mailbox | ✅ | ✅ | ✅ | ✅ | ⛔ | Explicit per campaign; never a silent fallback. |
| Campaign WhatsApp number = organization's | ✅ | ✅ | ✅ | ✅ | ⛔ | Explicit per campaign (`waSenderKind`); blocked, never redirected, when the org number is unavailable. A personal-number campaign can only be sent by its creator. |
| Run / send a campaign | creator only | creator only | creator only | creator only | ⛔ | Sending still runs as the campaign creator (see limitations). |
| Reply from the shared mailbox | ✅ | ✅ | ✅ | ✅ | ⛔ | Only for campaigns that send from the shared mailbox. |
| **Team** invite / change role / remove | ✅ | ✅ (not owners, not admins) | ⛔ | ⛔ | ⛔ | Owners can grant owner; admins grant manager, agent, viewer. Last owner protected. |
| Team list (who is on the team) | ✅ | ✅ | ✅ | ✅ | ✅ | Pending invitations are listed to owners and admins only. |
| **Integrations (organization)** see status | ✅ | ✅ | ✅ | ✅ | ⛔ | Never the secrets. |
| Integrations connect / replace / test / remove | ✅ | ✅ | ⛔ | ⛔ | ⛔ | Audited. Calendar sign-in re-checks the role when Google returns. |
| Integrations use (shared mailbox, org calendar, org webhook receives events) | ✅ | ✅ | ✅ | ✅ | ⛔ | |
| Integrations (personal: own mailbox, calendar, keys) | each person manages their own | | | | | Personal integrations never become shared. |
| **Briefs** (Atlas / Billing) | own | own | own | own | own | One per person per organization; never visible to other members. |
| **Billing** plans, payments, wallets, credits | ✅ (plan manager) | ⛔ | ⛔ | ⛔ | ⛔ | Still **user-owned** until Phase 5; `billing.manage` is owner-only in the role table. |
| **Organization settings** (name, logo) | ✅ | ✅ | ⛔ | ⛔ | ⛔ | `org.update` = admin. |
| Close / delete organization | ✅ | ⛔ | ⛔ | ⛔ | ⛔ | `org.close` = owner. |
| Audit log | ✅ | ✅ | ⛔ | ⛔ | ⛔ | `audit.read` = admin. |

## Not implemented yet
- **Role-based campaign sending.** Starting a campaign and the daily cron still act as the campaign's creator; a teammate cannot send someone else's campaign (only reply through the shared mailbox).
- **Per-location access** (`Membership.locationIds` exists, unused) and custom roles: out of the approved architecture for now.
- **Organization billing / seats / shared wallets** (Phase 5). Billing stays with the person.
- **A separate Opportunity entity** (Phase 9): today it is the lead's stage and deal value.
- **Business-organization data behind the old pages** that are not yet converted: classic CRM pages other than saved prospects, agent chats outside tranche 1, MCP tools, the Career Agent (personal by design).
- **Org WhatsApp replies need the Meta app secret.** Sending from the organization number works once it is connected with an approved template; inbound replies are filed only when an owner/admin also registers the organization callback URL in Meta and supplies the app secret.

## Decisions
**Resolved (approved):** saved-prospect deletion: owner, admin and manager may delete; agent and viewer may not; soft delete; audited.

**Still awaiting a decision (current behaviour is the proposed default, not a decision):**
1. Viewers see unassigned contacts only (kept from tranche 2a). Alternatives: no contacts, or every org contact read-only. Change point: `leadWhere` / `seesEveryContact` in `src/lib/org/scope.ts` and `src/lib/crm/access.ts`.
2. Any member except viewers may use the shared mailbox, the organization WhatsApp number and the organization calendar; only owners/admins manage them. Alternative: managers and above only. Change point: `integration.use` in `src/lib/org/roles.ts` (one line; the routes and the sender checks all read it).
3. Teammates cannot send someone else's campaign (sending runs as the creator); organization WhatsApp batches may be sent by any non-viewer on an org-number campaign. Alternative: creator or manager+ only for every send.
