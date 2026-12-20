# RUNVAX CRM: gap analysis and build plan

Status: **Phase 1 built locally (2026-12-19), uncommitted, not on any shared database.** Phases 2-6 are design only. See section 6. Written 2026-12-19 against branch `feat/multitenant-phase-2a`.
The source spec was cut off mid-sentence at Part 8 ("Support…"), so Parts 8 onward need re-sending. Part 8's trigger list and configuration options are used below.

## 1. What exists today

| Spec area | What is in the repo | Verdict |
|---|---|---|
| Contacts / leads | `OutreachLead`: one row per (campaign, email), owned by `userId` (+ nullable `orgId`). It is an outreach-recipient record, not a contact. | **Wrong foundation for a CRM.** No contact identity, no phone, no company, no status model beyond outreach `stage`. |
| Notes / tasks / assignment | `CrmNote`, `CrmTask`, `LeadAssignment` (all keyed to `leadId`, with nullable `orgId`). Team via `CrmMember`; org roles via `Membership` (owner/admin/manager/agent/viewer). | Reusable *patterns*. They need re-pointing at a Contact. |
| Appointments | `LeadAppointment` (outcome + next action) and `OutreachLead.demoAt`. `src/lib/appointments.ts` only classifies "meeting time vs outcome". | **No appointment engine.** No services, staff, availability, slots, locking, or Google Calendar. |
| AI Receptionist conversations | `CustomAgentChat`: `visitor` JSON, a capped `messages` JSON, status open/lead/closed, unique on (agent, channel, externalId). Widget and Telegram. | Works, but the lead data is a JSON blob. It is not linked to any contact, and there are no assignment or human-takeover fields. |
| Follow-ups | Outreach follow-ups (`followUpsSent`, scheduled follow-ups, bounce detection). | Cold-outreach only. There is no Conversion Agent follow-up model with stop conditions. |
| Email automation | `LifecycleEmail`, `PlatformCampaign`: RUNVAX-to-its-own-users emails. | Different purpose. Template/send plumbing is reusable. |
| Multi-tenancy | `Organization`, `Membership` (with `locationIds`), `OrgIntegration`, `OrgAuditLog`, `src/lib/org/*` (scope, roles, context). | Keep. This is the tenancy boundary. **Every new table gets a required `orgId`.** |
| UI | `/client-acquisition/crm`, `/appointments`, `/leads`, `/inbox`, `/agents` | Outreach-centred. The CRM module becomes its own section. |

Not present anywhere: `Contact`, `Company`, `Service`, `Staff`, `AvailabilityRule`, `Appointment`, `Pipeline`, `Stage`, `Opportunity`, `CustomFieldDef`, `FollowUpSequence`, `CrmEmailAutomation`, visitor tracking (for "visitors online"), Google Calendar OAuth.

## 2. Architecture decisions

1. **New CRM core tables, not an extension of `OutreachLead`.** Outreach rows later link to a Contact through `contactId`. `OutreachLead` stays untouched, so V1/V2 behaviour is preserved.
2. **Contact is the identity, Lead is an enquiry.** A Contact is unique per org. A Lead is a Contact's interest in a service from one source, and one Contact can have many Leads over time. Converting a lead changes status only; history hangs off `contactId`, so nothing is lost.
3. **Identity matching** (`resolveContact(orgId, {email, phone, externalIds})`): normalise first (lowercase email, E.164 phone via the existing `src/lib/phone.ts`). Match on a verified email or phone, then on channel `externalId`. Name-only matches are never auto-merged; they are queued as duplicate candidates for a human. Unique indexes on (orgId, emailNorm) and (orgId, phoneNorm) make the safe case race-proof.
4. **One appointment service** (`src/lib/crm/scheduling/`). The receptionist, CRM UI, widget and API all call it. Its core is `getSlots()` and `book()`. `book()` runs in a transaction: it locks the staff/resource row (`SELECT … FOR UPDATE`), re-checks overlap, then inserts. A DB-level guard backs this up: a generated `slotKey` column on active appointments, with a unique index on (orgId, staffId, startsAt) for the status set that occupies a slot. The AI gets slots only from `getSlots()` and its booking tool calls `book()`. There is no AI-side appointment store.
5. **Booking states are separate rows/statuses**: `BookingAttempt` (incomplete, expires) → `Appointment{status: requested | pending_confirmation | confirmed | rescheduled | cancelled | completed | no_show}`. Attempts never occupy a slot, and requested/pending appointments do only if the org policy says so.
6. **Industry-neutral by configuration.** `CrmProfile` (per org) holds a business type, enabled capabilities, terminology map (Patient/Guest/Buyer vs Contact) and dashboard metric groups. Industry metrics live in a registry keyed by capability, and each metric is a function over org data. Orgs without the capability never see the metric. This reuses the idea in `src/lib/acquisition/config/industries/`.
7. **Dashboard numbers come from queries only.** `src/lib/crm/metrics/*` returns `{value, available: boolean, reason?}`. "Visitors online" and "visitors today" need a tracking beacon that does not exist yet, so they show "Tracking not enabled" until the widget reports presence. They never show a made-up zero.
8. **Follow-ups**: `FollowUpSequence` → `FollowUpStep` → `FollowUpRun`. A single `evaluateStop()` runs before every send and checks: customer replied, appointment booked, opted out, lead converted, completion reached. It reuses the existing cron plus the send-window enforcement from the scheduled follow-ups work.
9. **Additive migrations only** (new numbered migrations after 29), applied by the existing script path. **Never run Prisma against the `.env` DATABASE_URL (prod).** Everything is built and tested on the local DB first.

## 3. Proposed schema (all rows carry `orgId`, indexed)

`Contact`, `Company`, `ContactCompany`, `Lead`, `LeadSource` (enum or table), `Tag`/`ContactTag`, `CustomFieldDef` + values (JSON on the record, validated against defs), `Pipeline`, `Stage`, `Opportunity`, `Interaction` (the unified timeline: type, contactId, refType/refId, actorId, at), `Conversation` (CRM-side, wraps `CustomAgentChat` by `chatId` and adds assignee/status/summary/takeover), `Service`, `Staff` (links to `Membership`), `Location`, `AvailabilityRule`, `BlockedDate`, `Appointment`, `BookingAttempt`, `CalendarConnection` (sealed tokens via `integrations/crypto`), `CalendarSyncJob`, `FollowUpSequence/Step/Run`, `EmailAutomation` (trigger, conditions, delay, approval, stop rules, sender), `EmailAutomationRun`, `CrmProfile`.

## 4. Phases

Each phase ships behind a flag, with tests, and is checked in a browser before the next starts.

- **P1 — Foundation + Customer Management.** Migration 30. `Contact`/`Company`/`Lead`/`Interaction`/`CrmProfile`/custom fields, identity resolution, duplicate detection and merge, import/export, CRM shell and navigation (Part 1), Leads/Contacts/Companies UIs with contact timeline. Backfill: org `OutreachLead` replies and `CustomAgentChat` leads into Contacts, idempotent and dry-run first.
- **P2 — Conversations + Receptionist integration.** CRM `Conversation` over `CustomAgentChat`, extraction → `resolveContact` + Lead, assignment, human takeover, staff reply, resolve/reopen. The widget protocol is unchanged.
- **P3 — Scheduling engine.** `Service/Staff/Location/Availability/Appointment/BookingAttempt`, transactional `book()`, calendar views (day/week/month/list), receptionist tools `findSlots`/`bookSlot`, and confirmation/reminder notifications. Native calendar first.
- **P4 — Google Calendar.** OAuth, calendar selection, free/busy conflict check, event create/update/cancel, retry queue with failure surfacing. Needs a Google Cloud OAuth client and consent screen, which are owner actions.
- **P5 — AI Follow-ups + Email automations.** Sequences, stop conditions, monitor UI (pause/resume/edit/cancel/manual), then the Part 8 trigger-based automations with approval gates.
- **P6 — Dashboard + Reports.** Metrics registry, date filters, industry metric groups, analytics charts, staff performance, pipeline value.

Dashboard (Part 2) is placed last because every metric depends on the tables above. A thin P1 dashboard (lead/contact counts only) ships first so the landing page is not empty.

## 5. Decisions needed from the owner

1. **Prod DB**: P1 needs migration 30 on a database other than prod. Is a staging DB available (see `docs/multitenant/staging-readiness.md`), or should the local MySQL be the only target until sign-off?
2. **Backfill**: should existing outreach leads appear in the CRM as Contacts, or does the CRM start empty and only fill from the receptionist, forms and manual entry? (Recommended: only leads that replied or booked, to avoid flooding it with cold recipients.)
3. **Auto-send**: Part 8 automations send email to customers. Please confirm they stay opt-in per automation with approval available. Otherwise they conflict with the existing never-auto-sends design.
4. **WhatsApp and SMS** channels for staff replies and follow-ups: in scope now, or email and widget only until P5?
5. **Legacy `/client-acquisition/crm`**: keep as the outreach CRM and add the new CRM at `/crm` (recommended), or replace it?
6. **Remaining spec**: the text after "Support" in Part 8, and any later parts (reports, permissions, settings, QA).

## 6. Phase 1 status (built 2026-12-19)

Built: migration `30_crm_core` (8 additive tables, `down.sql`), `src/lib/crm/core/` (normalize, identity resolution, enquiries, merge, queries, import/export), 13 routes under `/api/crm-core/*`, and the `/crm` UI (dashboard, leads, contacts + timeline, companies, duplicates, custom fields).
Flag: `CRM_CORE=1` turns it on in production. Outside production it is on unless `CRM_CORE=0`. Until the flag is set, every route returns 404.
Decisions taken as defaults (nobody answered section 5): local DB only, no backfill of outreach leads, email/widget channels, new CRM at `/crm` beside the old one.
Verified: 18 integration tests (real MySQL: identity, race, isolation, roles, merge, import, export), 12 + 4 unit tests, migration applied on top of the pre-30 schema with zero drift and a working rollback, and a browser pass on every page against a throwaway DB.
Not in Phase 1: custom-field values are validated and stored but have no input UI on contact/lead pages yet; the receptionist does not call `recordEnquiry` yet (Phase 2); no dashboard figures beyond lead/contact counts; industry metric groups (`CrmProfile` exists, nothing reads it yet).

## 7. Phase 2 status (built 2026-12-19)

Built: migration `31_crm_conversations` (one table, `CrmConversation`, plus `down.sql`); `src/lib/crm/core/conversations.ts`; routes `/api/crm-core/conversations[/id[/reply]]` and `/api/crm-core/receptionist`; UI at `/crm/conversations`, `/crm/conversations/[id]` and `/crm/receptionist`.
How it works: `handleChatMessage` (src/lib/agents/chat.ts) now mirrors every chat into the CRM, behind the same `CRM_CORE` flag and with failures swallowed so the chat never breaks. An anonymous chat is tracked but creates no contact. Once the visitor gives an email or phone it is linked to one contact and one lead (idempotent by chat id, so repeat chats from one person share the lead).
Takeover: while a person has a conversation the AI is silent (no reply, no AI spend); the visitor sees a fixed acknowledgement that is not saved to the transcript. "Hand back to AI" resumes it. Replying takes over automatically.
Widget protocol: unchanged for existing behaviour. Additions: staff turns are stored as `r: 's'` in the transcript; the public chat GET accepts `?sid=&since=` and returns only that visitor's staff replies (no-store, rate limited); `public/runvax-chat.js` polls it every 6s while open. Telegram replies go out through the bot immediately, and a failed send saves nothing.
Not done: staff reply on any channel other than website chat and Telegram; appointment requests and follow-up status on the conversation page (Phases 3 and 5); the visitor name and company are only extracted when AI is available, otherwise the contact is identified by email or phone alone.
Verified: 16 new integration tests, a route-level regression test, and a real browser pass (visitor to public endpoint, staff takeover and reply, widget poll, activity page). Full suites pass: 1839 unit and 247 integration.
Bug found and fixed along the way: `num(null, d)` returned 0, so list routes called without a `limit` returned no rows; fixed in `src/lib/crm/core/route.ts` with a test.

## 8. Phase 3 status (built 2026-12-19): scheduling engine, native calendar

Built: migration `33_crm_scheduling` (9 additive tables with `down.sql`: settings, locations, services, staff, staff-services, availability rules, blocked time, appointments, booking attempts). `src/lib/crm/scheduling/` holds time-zone maths (`time.ts`), the pure slot engine (`slots.ts`), booking/confirm/cancel/reschedule/outcome (`service.ts`), email notices and reminders (`notify.ts`), configuration (`config.ts`) and the receptionist bridge (`receptionist.ts`). Routes: `/api/crm-core/scheduling/{slots,appointments,appointments/[id],config}` and the hourly cron `/api/cron/crm-reminders` (in `vercel.json`). UI: `/crm/appointments` (list, filters, new appointment with slot picker, confirm/reschedule/cancel/completed/no-show), `/crm/calendar` (day, week, month, list), `/crm/availability` (booking rules, team hours and breaks, blocked time), `/crm/config/services`.

Rules enforced on the server:
- Times are stored in UTC and shown in the organization's zone (DST-safe). Offered slots respect working hours, breaks, blocked time, buffers, minimum notice and the booking horizon.
- Double-booking is prevented in a transaction that locks the staff row first, with a unique `slotKey` as a database backstop. The loser gets a "just taken" 409.
- A request (no time), an unfinished attempt and a confirmed appointment are separate states. New bookings are confirmed automatically or wait for staff, per the org setting.
- The AI Receptionist is shown only real free slots as opaque tokens. The server re-validates the token, books through the same `book()`, and writes the confirmation text itself. The AI can never book a time that was not offered.
- Customer mail goes through `checkRecipient` like every other outbound path; the mail is best-effort and never affects the booking.

Verified: 12 slot unit tests, 16 scheduling and 9 receptionist integration tests (including concurrent-booking races), a SQL test for migration 33, migration applied/rolled back/re-applied with zero drift, and a browser pass (service and staff setup, booking through the slot picker, calendar views).

Not in Phase 3: Google Calendar sync (Phase 4); a public booking page for visitors (the receptionist and the staff UI cover booking); reminders need the hourly cron to run on the deployed plan; the calendar is shared by every org member; the AI can still say a time in words that is not on its list, but it can never book one; industry metric groups on the dashboard remain unused.

## 9. Phase 4 status (built 2026-12-19): Google Calendar sync

Built: migration `34_crm_gcal` (additive columns only: `gcalSync` and `gcalInvite` on the settings, `gcalCalendarId` on staff and on appointments, `gcalSyncState` and `gcalSyncedAt` on appointments, one index; `down.sql`). `src/lib/crm/scheduling/gcal.ts`; changes to `service.ts` (busy-time lookup, pre-booking check, push hooks), `config.ts` (settings, per-staff calendar), the config and slots routes, the hourly `crm-reminders` cron, and the Availability page (Google Calendar card, per-person calendar).

It reuses the organization's existing Google Calendar connection (`OrgIntegration` provider `gcal`, connected by an owner or admin in Integrations) and asks for no new permissions. Nothing is sent to Google until an owner or manager switches sync on, which requires a healthy connection.
- Out: confirmed appointments are written to Google, unconfirmed ones as tentative. They are moved on reschedule and removed on cancel. The event id is derived from the appointment id, so pushes are idempotent; pushes for one appointment run in order within a process.
- In: events on the connected calendars are busy time for the staff member whose calendar they are on (their own calendar id, else the account's main calendar). Ignored: free (transparent), cancelled and declined events, and events this CRM wrote. All-day events block whole days in the organization's time zone. Both slot lists (staff and AI Receptionist) use it, and `book`/`reschedule` re-read Google fresh just before opening the transaction.
- Customer invites from Google are off by default; when on they pass `checkRecipient` like any outbound mail.
- Google being down never blocks or fails a booking: bookings proceed (the slot list shows a warning), failed pushes are marked and retried hourly, and the hourly sweep also pushes upcoming appointments made before sync was on and removes events of cancelled ones.

Verified: 13 integration tests against an in-memory fake of the Google API (busy time per calendar, ignored event kinds, all-day, stale-slot refusal, outage, create/confirm/move/cancel, staff calendar move, retry sweep, backfill, invite on/off, org without a connection), a SQL test for migration 34, migration applied, rolled back and re-applied with zero drift, browser check of the new card. Full suites: 1988 unit, 358 integration.

Not done, honestly: never tested against real Google (no credentials here: the first real connection should be checked with "Test connection"); edits or deletions made directly in Google to a CRM event are not read back; turning sync off leaves existing events in place; one Google account per organization (each person's calendar must be shared with that account to use their own calendar id); in a multi-instance deployment two pushes for one appointment could race, which the hourly sweep repairs for cancelled ones and the next change repairs for others.

## 10. Phase 5 status (built 2026-12-19): AI follow-ups and email automations

**Source note.** The original spec text was not available when this phase was built (it was cut off at Part 8 and only the summary in section 4 survived), so this follows the design in sections 2 and 4. If Part 8 asks for triggers, conditions or channels beyond those below, send it and the gaps can be added.

Built: migration `35_crm_automation` (four tables: `CrmAutomation`, `CrmAutomationStep`, `CrmAutomationRun`, `CrmAutomationSend`, plus `CrmContact.emailOptOutAt`; `down.sql`). `src/lib/crm/automation/` (`engine.ts`, `service.ts`, `compose.ts`, `optout.ts`, `constants.ts`). Routes under `/api/crm-core/automations/*` (list/save, detail and switch on/pause/archive, manual enrol, runs monitor and controls, approvals, approve/reject), `/api/crm-core/contacts/[id]/optout`, and the public `/api/unsubscribe/crm`. UI: `/crm/follow-ups` (AI Follow-ups) and `/crm/automations` (Email Automations), one component, two presets; an unsubscribe control on the contact page. The hourly `crm-reminders` cron now also runs the engine.

One engine. A **follow-up** nurtures a lead until they reply or book; an **email automation** sends because something happened. Triggers: new lead, lead gone quiet (N days), appointment booked, confirmed, cancelled, completed, no-show, or started by hand. Conditions: lead source, appointment service. Steps: wait, then a template message or an AI-drafted one.

Safety rules, all enforced on the server:
- **Email only, from the organization's shared mailbox.** No mailbox, no switching on, no silent fallback to RUNVAX's own address. (Widget and WhatsApp follow-ups are not built: a website visitor cannot be messaged unprompted.)
- **Off until switched on** by a manager; **approval required by default**, and only an owner or admin can turn it off. **AI-written messages are always approved by a person first**, whatever the setting. The model is given only facts held in the CRM and told not to invent prices, times or offers; links are stripped from its output.
- **Stop rules** run before drafting and again at the moment of sending: reply (chat or a marked reply), booking, conversion, lost lead (each optional per automation), plus always: unsubscribed, no email, contact deleted/merged, appointment cancelled (for booking-style emails).
- **Send window** (default weekdays 9 to 17 in the scheduling time zone), **one automated email per person per 24 hours** across all automations, **100 a day per organization**, 3 send attempts then the run stops. Messages that cannot go out within 3 days are skipped; approvals nobody acts on expire after 7 days.
- A template that needs a value we do not have (for example an appointment time on a lead) is **skipped, never sent with a blank**; unknown `{{variables}}` are rejected when saving.
- Every email carries an unsubscribe link and `List-Unsubscribe` headers. The link is signed per contact and organization and only asks for confirmation on GET (mail scanners cannot unsubscribe people); the POST (button or one-click) records it, stops every open run and skips every unsent message. An unsubscribe survives a contact merge; only a manager can switch someone back on.
- Every recipient passes `checkRecipient`. Agents see only the contacts they may see everywhere else in the CRM.

Verified: 22 integration tests (setup/roles, enrolment, approval and edit, sequencing, window/weekday, mailbox missing and SMTP failure, 24-hour gap, missing variables, AI always-approved and fallbacks, every stop rule, re-check at send time, pause/resume/cancel/replied, manual enrol, quiet-lead scan, scheduling hooks, unsubscribe link), a SQL test for migration 35, migration applied/rolled back/re-applied with zero drift, and a browser pass. Full suites: 408 integration, and 2011 unit with 1 failure that belongs to another session's Campaign Studio page.

Not done: reply detection from email (replies to a follow-up land in the shared mailbox, which the CRM does not read yet; use "They replied", or chat replies are detected automatically); WhatsApp/SMS; Tasks & Reminders; a global pause-all switch per organization (pause each automation); the engine runs hourly, so delays are accurate to the hour. Never run against a real mailbox here: delivery was tested with a stand-in mail server.

## 11. Phase 6 status (built 2026-12-19): dashboard, reports and analytics

No schema change. Uses `CrmProfile.businessType / terminology / metricGroups`.

**Code.** `src/lib/crm/metrics/` (`range`, `terms`, `metrics`, `reports`); `GET /api/crm-core/metrics`, `POST /api/crm-core/metrics/settings` (manager+), `GET /api/crm-core/reports/export` (manager+); UI `src/components/crm/MetricsView.tsx` behind `/crm` and `/crm/reports`.

**Rules.**
- Every figure is a count or sum over the organization's own rows. A zero denominator gives "no data", not 0%. Anything not recorded is shown as unavailable with the reason.
- Date ranges are whole local days in the organization's scheduling timezone, compared with the previous period of equal length; at most 366 days.
- Agents and viewers see contact, lead and conversation figures limited by the visibility rules. Appointment and automation counts are organization-wide totals. Staff and owner tables are manager+.
- "Booked" counts appointments created in the period that have a time, including ones later cancelled. "Completed", show rate and charts go by start time.
- CSV exports cover the chosen range, are capped at 20,000 rows and neutralise spreadsheet formulas.

**Limits.**
- Pipeline value and revenue are unavailable: the CRM holds no deal values, prices or payments.
- Visitor counts are unavailable: the widget does not track visitors.
- Business type changes wording only; managers can hide sections.
- Utilisation does not subtract time off.
- The specification was cut off partway through Part 8, so anything after that is not covered.

**Checked.** 8 range unit tests, 11 metrics integration tests, full integration suite 433/433. Browser check on a throwaway database: dashboard, date filters, wording setting, reports, lead CSV, no page errors, no sideways overflow at 390px. The full unit run had 2 failures in concurrent Campaign Studio work (`studio/notify.ts` sender tripwire, `outreach-gate` mailto links).
