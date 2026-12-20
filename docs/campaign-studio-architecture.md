# Campaign Studio: Phase 0 architecture report

Date: 2026-12-19. Branch: feat/multitenant-phase-2a. Inspection only; no code or schema changed.

## 1. What exists today

| Area | What is there | Where |
|---|---|---|
| Campaign Builder UI | Chat-style planner ("describe your campaign") + guided setup, visual flow canvas, test run, review. It builds an **outbound email sequence** for prospects. | `src/components/acq/automation/*`, `src/app/client-acquisition/automation` |
| Chat generation | `POST /api/client-acquisition/automation/plan`: prompt, then OpenAI planner with a rule-based fallback (`ruleBasedPlan`), daily AI allowance gate, rate limit. | `src/lib/automationAi.ts`, `src/lib/campaignBuilder.ts`, `src/lib/automation.ts` |
| Workflow model | **No separate workflow tables.** The plan is a JSON `Automation` (up to 5 emails, waits, `sendIf` conditions, reply playbook, send window) stored on `OutreachCampaign.automation`. | `prisma OutreachCampaign` |
| Canvas | Read-only flow chart derived from the JSON (`buildFlow`). Not a general graph editor. | `src/lib/workflowGraph.ts`, `WorkflowCanvas.tsx` |
| Execution | Daily crons: `run-campaigns`, `run-outreach-campaigns` (guarded by `guardCron`). Sending goes through the gate and unsubscribe/bounce rules. Send mode defaults to "review". | `src/app/api/cron/*`, `outreachSender.ts`, `outreachGate.ts` |
| Templates | Official templates + strategy per template. | `templateLibrary`, `templateEngine`, `CampaignTemplate` |
| Leads | `OutreachLead` (per campaign, email-keyed, token for unsubscribe/open pixel). **Separate from the unified CRM.** | `prisma OutreachLead` |
| Unified CRM | `CrmContact` / `CrmLead` / `CrmInteraction` / `CrmDuplicate`, all org-scoped. `recordEnquiry(orgId, …)` is the intended public entry point: dedupes by normalised email/phone, reuses an open lead, idempotent via `(orgId, source, sourceRef)`. `LEAD_SOURCES` already includes `campaign` and `website_form`. Uncommitted (CRM core phase 1). | `src/lib/crm/core/service.ts`, `normalize.ts` |
| Analytics | `GrowthVisit` + `/api/growth/collect` is RUNVAX's **own** marketing analytics: admin-only, daily-rotating visitor hash, honours DNT/GPC, bot filter. No per-org / per-page analytics. | `src/lib/growth`, `src/app/api/growth` |
| Public pages | `/a/[key]` (agent article feed), `/chat/[key]` (assistant page + widget script), `/api/site-agent/[key]/chat`. Keyed by `CustomAgent.publicKey`, `status` gating, `notFound()` when inactive. | `src/app/a`, `src/app/chat` |
| AI runtime | `src/lib/ai.ts` + `checkAndIncrementAI`; agents (`src/lib/agents/*`); knowledge/RAG (`src/lib/knowledge/*`). | |
| Appointments | `OutreachLead.demoAt` + `LeadAppointment` (outcome, next action). Tied to OutreachLead, not CrmLead. | `src/lib/appointments.ts` |
| Multi-tenancy | `Organization`, `Membership` (viewer to owner), `requireOrg`, `crmRoute(minRole)`, `ownerScope` (dual-write `userId` + `orgId`; `orgId` is nullable/unbackfilled on legacy tables). Route-guard test classifies every API route and requires a `PUBLIC_ALLOWLIST` entry for public ones. | `src/lib/org/*`, `scripts/tenant/route-guards.mjs` |
| Integrations | `OrgIntegration` (provider ∈ mailbox/wa/webhooks/gcal, encrypted `secret`, `meta`). | |
| Middleware | Only matches `/`, `/admin`, `/growth`, `/acquisition`. A new `/c/*` route is unaffected. | `src/middleware.ts` |
| Consent UI | None found for visitors (no cookie banner component). | |

## 2. Reuse / missing / change

**Reuse unchanged**
- Planner pipeline (prompt, OpenAI, rule fallback, allowance gate, rate limit) as the template for the new strategy/ad-copy generator.
- `Automation` JSON, canvas, sequence engine and send gates for nurture emails.
- `recordEnquiry` for all lead capture (no new lead store). Add `campaign` as `source`, campaign id as `sourceRef`.
- `requireOrg` / `crmRoute`, role matrix, `OrgIntegration`, `guardCron`, `rateLimit`.
- The `/a/[key]` and `/chat/[key]` pattern for public routing; the `collect` beacon's anti-abuse approach (same-origin, rate limit, quiet 204).

**Missing**
1. Strategy + ad-content model (nothing generates audience, channels, headlines, creative prompts).
2. Landing page model, renderer, editor, publish/unpublish, preview tokens.
3. Public lead form endpoint with server validation, honeypot, rate limit, consent capture.
4. First-party event store for per-page events (the existing store is admin-only and global).
5. Tracking config (org default + campaign override), a controlled loader, and a consent gate.
6. Per-campaign analytics view.
7. Link between a CRM lead and the email sequence.

**Needs a decision or change**
- **Sequence engine is outbound-prospecting shaped.** It enrols `OutreachLead` rows (email-only, per campaign). An inbound page lead is a `CrmLead`. Proposed bridge: on submission, `recordEnquiry` first, then (only if the visitor gave an email, ticked the consent box, and the campaign has a sequence) add an `OutreachLead` to the campaign's linked `OutreachCampaign` via the same gates, with `sourceRef` linking both. No new engine. Limitation: engine runs daily on cron and caps at 5 emails; there is no instant "welcome" send unless we add one send path through the existing sender.
- **Appointments are tied to `OutreachLead`.** "Appointment requested" can be recorded as a `CrmInteraction(kind=appointment)` + event. "Confirmed" must come from an existing confirmation (`demoAt` set by a team member), never from the form.
- **Org scoping:** new tables use a required `orgId` (new tables have no legacy rows, so no nullable backfill is needed). They sit beside the legacy `userId` columns, so I propose `orgId` required and `createdById` for the user.
- **Receptionist / Conversion Agent**: the Conversion Agent has no code today. Phase 6 should be scoped to what exists (receptionist = `CustomAgent` assistant + CRM source `ai_receptionist`; notify via existing `acqNotify`), and state clearly that Conversion Agent follow-up uses the sequence engine.

## 3. Proposed database changes (additive, migration 32+, nothing destructive)

- `CampaignStudio` (id, orgId, createdById, name, status draft/active/archived, `brief` Json, `strategy` Json, `adContent` Json, `outreachCampaignId?` link to an existing sequence, timestamps). Keeps the existing `OutreachCampaign` untouched; it is linked, not replaced.
- `CampaignPage` (id, orgId, studioId, slug unique globally, `layout` enum of 3 to 4 fixed layouts, `content` Json: headline/description/benefits/images/CTA/contact/form fields/section visibility/brand colour, `status` draft/published/unpublished, `previewTokenHash`, `publishedAt`, `customDomain?` nullable and unused for now, `version`).
- `TrackingConfig` (id, orgId, studioId nullable for org default, provider IDs: metaPixelId, ga4Id, gadsId, gadsLabels, tiktokPixelId, linkedinPartnerId, `consentMode` ; unique `(orgId, studioId)`). IDs only, validated by regex; **no secrets, no free script**.
- `CampaignEvent` (id, orgId, studioId, pageId, `eventId` unique per `(pageId, eventId)` for idempotency, `kind` from a fixed list, day-rotating visitor hash, utm_* columns, referrerHost, `createdAt`; lead/contact id nullable). Retention job optional.
- `CrmLead.custom`/`CrmInteraction` carry attribution (UTMs, page URL, referrer, consent) so no CRM schema change is needed. Unique `(orgId, source, sourceRef)` already gives idempotency.
- Optional: `adSpendReported` Json on `CampaignStudio` for user-reported spend, labelled as such.

Rollback: all four tables are new; dropping them restores the previous state.

## 4. Key design decisions to confirm

1. **URL:** `runvax.com/c/[slug]` (slug globally unique, reserved-word list). `CampaignPage.customDomain` reserved; resolution function takes `(host, slug)` so a domain map can be added without a rewrite.
2. **Rendering:** server-rendered Next route from structured JSON and a fixed layout component set; **no HTML stored or injected**; text escaped; images from URL allow-list or uploaded assets. Draft = 404 unless a valid preview token (hashed, expiring).
3. **Tracking:** first-party beacon records events; the controlled loader injects only vendor-known snippets built from validated IDs, only after consent (default: opt-in required for EU/UK-style visitors, configurable per org); `eventId` shared by the browser pixel and our record to prevent double firing. Page works with trackers blocked. Meta CAPI explicitly out of scope.
4. **Honesty rules** coded into the generator: no invented testimonials/prices/stats/awards; empty section means omitted; ads are "copy and use elsewhere", never "published".
5. **Metrics:** only first-party counts. Unique visitors are per-day only (hash rotates daily, as in the existing beacon), so I'd label them "daily unique" rather than claim lifetime uniques. No spend/CPC/impressions unless user-reported and labelled.
6. **Feature flag:** `CAMPAIGN_STUDIO` (off by default in production) and a route-guard allowlist entry only for `/c/*`, `/api/c/*` capture/events endpoints.
7. **UI placement:** new "Campaign Studio" page under Client Acquisition; the existing builder stays reachable as the "Email sequence" step, not replaced.

## 5. Risks

- Working tree has ~80 modified/uncommitted files from other work (CRM core, growth, knowledge). `recordEnquiry` is in an uncommitted file; Studio depends on it. I will not touch those files except additively.
- `.env` `DATABASE_URL` has historically been PROD. Before any migration I will confirm it points to the local DB and use the local recipe from memory; nothing runs against prod.
- Public form endpoint is an abuse target: needs rate limit, honeypot, body size cap, same-origin check, and no cross-org leakage (org derived from the page row, never from the request body).
- Consent defaults and legal wording (privacy notice text) need your sign-off; I will not present them as legal advice.

## 6. Phases (each ends with a report: files, DB, done, tests, limits, remaining)

0. This report (done).
1. Studio foundation: `CampaignStudio` table, conversational strategy + ad content generator (AI + rule fallback), Studio list/detail UI, link to existing sequence builder. Existing builder untouched.
2. Landing pages: `CampaignPage`, 3 layouts, editor for the listed fields, preview token, publish/unpublish, `/c/[slug]`.
3. Lead capture: `/api/c/[slug]/lead` to `recordEnquiry` + attribution + dedupe + optional sequence enrolment + staff notification.
4. Tracking: `TrackingConfig`, validated IDs, loader, consent, event endpoint with idempotency.
5. Analytics: per-campaign view from `CampaignEvent` + CRM.
6. Agents: receptionist/lead hand-off using existing paths.

Tests per phase: unit (validators, slug, layout content sanitising, tracking ID regex, idempotency), API (auth, role, org isolation, rate limit, draft 404), migration SQL test (pattern of `tests/crm/migration30-sql.test.ts`), route-guard inventory, and a Playwright mobile pass on the public page.
