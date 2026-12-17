# Multi-tenant UI: audit and Phase UI-1

## 1. Audit of the existing UI

**Two shells exist.** The classic app (`src/components/Nav.tsx`, `Sidebar.tsx`, `TopBar.tsx`, `/dashboard`, `/command-centre`, `/pipeline`, `/settings`) and the **Client Acquisition portal** (`src/app/client-acquisition/*`, shell `src/components/acq/AcqShell.tsx`, styles `acq.css`). The portal is the V2 product and the design baseline for this work. Both authenticate with NextAuth (JWT) and neither knows about organizations.

**The portal shell** (`AcqShell`): desktop sidebar (collapsible rail), mobile drawer + bottom tab bar, top bar (global search, status, bell, account menu). It already has a *workspace* switcher ("Prospecting" / "AI Agent Studio") that chooses between two menus. That is a **module** switcher, not an organization switcher, and is now labelled "Module".

**Organization context: none of the existing screens support it.** Every table and API behind them is scoped by `userId` / `ownerId` (campaigns, leads, CRM, agents, conversations, appointments, integrations, usage). The org tables (`Organization`, `Membership`...) exist only from migration 25 (Phase 1), and no data is attached to an org until Phase 2. So switching organization today changes the *identity and role shown*, and the server-side active org, but not the data on any page. The UI does not claim that any data is organization-scoped.

### Route and component mapping
| Target nav item | Existing route / component | State |
|---|---|---|
| Home | `/client-acquisition` (`page.tsx`) | exists; shows org + role pill (UI-1) |
| Find Prospects | `/client-acquisition/find` | exists, user-scoped |
| CRM | `/client-acquisition/crm` (+ team CRM, `CrmMember`) | exists, user-scoped; unified contacts = Phase 9 |
| Lead Lists | `/client-acquisition/leads` | exists |
| Campaigns | `/client-acquisition/campaigns` | exists |
| Automation Builder | `/client-acquisition/automation` | exists |
| Unified Inbox | `/client-acquisition/inbox` ("Inbox & Opportunities") | **single page covers inbox and opportunities; separate Unified Inbox / Opportunities pages need Phase 10/11** |
| Opportunities | part of the inbox page | **not implemented as its own page** |
| Appointments | `/client-acquisition/appointments` | exists |
| Agent Studio | `/client-acquisition/studio`, `/agents`, `/agents/new` | exists |
| Agent Activity | `/client-acquisition/studio/conversations` + `/studio/analytics` | partial; org-level activity = UI-4 |
| Team Members | none (`/api/orgs/members` + `/api/orgs/invitations` exist from Phase 1; classic CRM team in `/crm`) | **needs UI-2** |
| Integrations | `/client-acquisition/integrations` | exists, user-scoped |
| Usage & Billing | `/pricing`, admin-only usage | **no org billing page; needs backend Phase 5/6 and UI-5** |
| Settings | `/client-acquisition/settings` | exists, user-scoped; org settings need UI-2 |
| Career Agent | `/client-acquisition/career` | exists; stays personal |

## 2. Incremental plan
- **UI-1 (done here):** org selector + client context, module-vs-org distinction, regrouped sidebar, org pill on Home.
- **UI-2 (needs Phase 1 APIs, ready):** org settings page, Team Members, invitations (incl. an email to the invitee; today the join link is only returned to the inviter), roles, Locations (needs the Location table), a `/join` page to accept an invitation.
- **UI-3 (blocked on Phases 2, 9, 10):** unified CRM/inbox. Do not build before contacts are org-owned.
- **UI-4 (blocked on Phase 8 and org-owned agents):** agent overview and team activity.
- **UI-5 (blocked on Phases 5, 6):** usage and billing per organization.

## 3. UI-1 implementation
**Created:** `src/context/OrgContext.tsx` (provider + `useOrg`), `src/components/org/OrgSwitcher.tsx` (selector, avatar, create-organization modal), `src/app/api/orgs/{route,switch,members,invitations,invitations/accept}` (Phase 1).
**Updated:** `src/components/acq/AcqShell.tsx` (selector above the module selector; compact selector on the phone top bar; "Workspace" -> "Module"; menus regrouped as Overview / Acquire customers / Convert customers / Organization; Career Agent moved to a "Personal (just you)" group; shared data reloads on org change), `src/app/client-acquisition/layout.tsx` (provider), `src/app/client-acquisition/page.tsx` (org + role pill; Career Agent card says it is personal), `e2e/home.spec.ts` (new headings).
**Preserved:** every existing URL; module switcher behaviour and remembered choice; Career Agent routes and ownership; the public widget and all `/api` contracts.
**Degrades safely:** if `/api/orgs` fails (for example migration 25 is not applied), the selector is simply not rendered and the shell behaves exactly as before.

## 4. API dependencies and authorization
- `GET /api/orgs` (signed-in, verified): memberships + active org (resolved on the server: cookie `rvx_org` is only honoured if the user holds an active membership in an active org, otherwise the personal org; a personal org is created on first call).
- `POST /api/orgs/switch`: membership re-checked server side before the cookie is set. A foreign org id returns 403 (tested).
- `POST /api/orgs`: verified user; max 10 owned organizations.
- Role in the UI is display only. Every org API re-derives the role from the database (`requireOrg`); hiding a control is never relied on.

## 5. Not done / needs implementing
Logo upload (avatar reads `OrganizationSettings.branding.logoUrl` if present, https/relative only; falls back to the initial); Team Members, Roles & Permissions, Locations, Org Security pages; Unified Inbox and Opportunities as separate pages; org-level Usage & Billing; AI Agents overview and team activity widgets (no org-owned data to show yet). No placeholder screens were added for any of these.
