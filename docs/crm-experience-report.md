# Product experience and CRM workspace: architecture and UX report

2026-12-19. Local only: nothing pushed or deployed. Migrations 39 to 43 have not been run on production.

## 1. What exists

**Two CRMs.** The *CRM core* (`/crm`, `Crm*` tables, organization-scoped, `CRM_CORE` switch) and the earlier *campaign CRM* (`/client-acquisition/crm`, over `OutreachLead`, with its own tasks, notes and team). Campaign email, replies, bookings and results belong to the second. The plan keeps both and moves towards the core; nothing is merged or deleted.

| Area | Core CRM today | Data | Gap |
|---|---|---|---|
| Overview | Built | counts over core tables | email replies from campaigns are not included in its figures |
| Leads | Status and follow-up views with counts, search, filters (source, owner, priority, tag), sort, bulk status/owner/priority/tag, make customer, add, import/export, next action | `CrmLead` | saved custom views; export of just the filtered list |
| Contacts | Views incl. active (dealt with in 90 days) and archived, tags, bulk status/owner/tag/archive/restore, editable profile with custom fields, merge, duplicates, opt-out, address, company links, follow-up runs, status and owner changes in the history | `CrmContact`, `CrmInteraction`, `CrmDuplicate` | saved segments |
| Companies | List and record: staff owner, custom fields, people (add and remove with a role), and their combined activity, conversations, appointments and tasks | `CrmCompany`, `CrmContactCompany` | notes are one text field; no tasks against a company itself |
| Conversations | All / Open / Waiting for staff / Resolved with counts, filters, takeover, reply, assign, AI summary, team notes, customer's appointments and tasks alongside | `CrmConversation` over `CustomAgentChat`, `CrmConversationNote` | email replies stay in the Inbox's own tab and show in the contact's history |
| Appointments | List with filters, day/week/month/list calendar, a screen per appointment (notes, history, source conversation), booking from calendar or customer record, giving a time to a request, availability, services, Google sync, reminders | `CrmAppointment` and config | campaign meetings are shown but do not block slots; no drag to move; no time-grid day view |
| Tasks | Due today, upcoming, overdue, completed; search, owner and priority filters; details, notes, priority, enquiry link, origin; edit and reschedule. Scheduled follow-ups view: automated sequences (pause, resume, stop, review) apart from staff next steps | `CrmContactTask`, `CrmAutomationRun`, `CrmLead.nextActionAt` | only two states (open, done); tasks always belong to a contact |
| Sales pipeline | Board (drag or stage menu) and list, several pipelines with their own stages and currency, search and filters, open/won/lost totals and win rate, a screen per opportunity (tasks, history), opportunities on customer and company records | `CrmPipeline`, `CrmStage`, `CrmOpportunity` | no products or line items; one currency per pipeline; campaign deal values are not imported; no conversion reporting by date (phase 9) |
| Email activity | One screen for campaign and automated emails: waiting, queued, sent, failed, bounced, not sent, opened, clicked, replied; filters, search, CSV | `OutreachLead`, `CrmAutomationSend` (read only) | no delivery receipts, so no "delivered"; opens and clicks for campaigns only; a campaign line is one person, not one message; hand-written replies are only on the record; 5,000 rows per source per period |
| Reports | Leads, sources, qualification, conversion, customer growth, appointments, follow-ups, team, pipeline, email and activity; date ranges; drill-down to the records; CSV; sections can be hidden | metrics library, `drill.ts` | industry metrics are wording and show/hide only; percentages and some totals do not drill down |
| Settings | Hub showing only what the role can change: business type and wording, phone country code, names for statuses and sources, assignment rule, tags, custom fields, pipelines, services, availability and booking rules, automations, import, export, duplicates, archive, suggested setup by industry | `CrmProfile`, `CrmCustomField`, `CrmPipeline` | statuses and sources can be renamed, not added; contact types are a custom field; no notification preferences; assignment has no per-source rules |

**Appointments.** Meetings booked from campaign replies are stored on the campaign contact, not in the diary. The CRM calendar shows them, but only the core engine prevents double booking. With Google Calendar sync on, the engine also treats their Google events as busy.

**Feeds into the core CRM:** AI Receptionist chats, website enquiries, manual entry, import, campaign landing-page submissions, campaign replies and outcomes, and saved prospects. Earlier replies and prospects come in through CRM Settings > Bring in earlier records.

- A campaign reply never starts a "new lead" automation, and it stops any running follow-up sequence.
- Someone who says no or unsubscribes is noted only if already in the CRM. Out-of-office messages are ignored.
- A saved prospect has not enquired, so it becomes a company, not a lead.
- Moving an opportunity to a "won" stage marks the person a customer and their enquiry converted.
- Lead Lists (uploaded campaign recipients) are not copied; a person enters when they reply or are marked.

## 2. Security and permissions

- Organization and role come from the server session (`requireOrg`); the browser's organization id is never trusted.
- Roles: viewer (read), agent (own and unassigned records), manager and above (everything, people reports, exports, settings).
- Appointment counts and the diary are organization-wide for all roles.
- Every new route uses the `crmRoute` guard.

## 3. Navigation

Main menu: Campaign Studio, Find Prospects, Lead Lists / CRM (expandable), Inbox / Visibility Agent / Integrations, Settings.

| Before | Now |
|---|---|
| Campaigns, Templates, Automation Builder, Email Activity, Campaign AI Agents, Results & Revenue | Tabs inside Campaign Studio |
| Appointments | CRM > Appointments & Calendar |
| Old CRM screen | CRM > Contacts > Campaign contacts & team |
| Prospecting / AI Agent Studio selector | Removed; Agent Studio pages are tabs under Visibility Agent |
| Organization data warning | Removed |

With `CRM_CORE` off, CRM shows only the old screen and Appointments.

**Open question.** Receptionist and Conversion Agent setup now sits under "Visibility Agent", which is not an obvious place to look for it.

## 4. Page layouts

Every CRM page: title and one sentence, one primary action, search and filters in one row, then a list. A record opens one profile: history tabs on the left, details and enquiries on the right. On a phone the submenu becomes a tab row.

## 5. Phases

| Phase | Scope | State |
|---|---|---|
| 1 | Navigation and CRM submenu | Done |
| 2 | Overview | Done |
| 3 | Leads and contacts | Done |
| 4 | Companies and profiles | Done |
| 5 | Conversations and inbox; feed campaign and prospect records into the CRM | Done |
| 6 | Appointments and calendar | Done |
| 7 | Tasks and Conversion Agent follow-ups | Done |
| 8 | Sales pipeline | Done |
| 9 | Email activity and reports | Done |
| 10 | Settings and cross-industry configuration | Done |

## 6. Schema changes

- Done: `39_crm_tasks` (new table).
- Done: `40_crm_profile_fields` (contact address, company owner).
- Done: `41_crm_conversation_notes` (new table).
- Done: `42_crm_task_details` (task description, notes, priority, lead link, origin).
- Done: `43_crm_pipeline` (three new tables, task opportunity link). Stage history is kept in the contact's activity.
- Phase 10 needed no schema change (settings live in `CrmProfile`).

All additive, each with a `down.sql`.

**Deploy order.** Run migrations 39 to 43 before deploying this code, whatever `CRM_CORE` is set to. Migration 40 adds columns to tables that already exist, and Prisma reads every column: campaign landing-page submissions write to the contact table without checking the switch, so they would fail without it.
