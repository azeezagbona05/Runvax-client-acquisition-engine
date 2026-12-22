# Campaign Studio: hosted pages and embeddable forms (architecture assessment)

Date: 2026-12-20. Based on `32013ed` on `feat/multitenant-phase-2a`. Inspection only: no application code or schema changed.

## 1. Summary

Option B (RUNVAX landing pages) is largely built. Option A (form on the business's own website) does not exist. Most of the work is separating "a form" from "a landing page", then adding the embed. No new CRM, lead store, tracking engine or automation engine is needed.

## 2. What exists and will be reused

| Need | Existing piece |
|---|---|
| Lead intake | `captureLead` (`src/lib/studio/page/capture.ts`) calls `recordEnquiry` |
| Contact and lead de-duplication | `resolveContact` / `recordEnquiry` (`src/lib/crm/core/service.ts`) |
| Attribution and consent record | `CampaignSubmission` (referrer host, five UTMs, consent text and time) |
| Events and idempotency | `CampaignEvent`, unique `(pageId, eventId)`; fixed event list in `tracking/events.ts` |
| Pixel settings | `CampaignTracking`: organization default plus campaign override; validated IDs only |
| Pixel loading (hosted pages) | `tracking/vendors.ts` (Meta, GA4, Google Ads, TikTok, LinkedIn), consent banner, GPC/DNT |
| Workflows and notification | CRM automations on `lead_created`; owner email for each new lead |
| Hosted pages | `/c/[slug]`, three layouts, editor, preview token, publish and unpublish |
| Results | `studio/results` |
| Embed precedent | `public/runvax-chat.js` and `corsOrigin` (`src/lib/agents/publicFeed.ts`) |
| Tenancy | `requireOrg` via `studioRoute`; organization derived from the published row, never from the visitor |

## 3. Gaps

**Option A (all new):** destination choice, destination URL, standalone forms, form builder, embed script, cross-origin endpoints, host-page events, install instructions, iframe fallback.

**Both options**
- Form fields are fixed to name, email, phone and message. No product interest, custom questions or checkboxes. Capture passes no custom values to the CRM.
- Every submission and event requires a `pageId`.
- Results assume there is one landing page.

**Option B against the brief**
- Images are `https` URLs only. There is no upload storage.
- Page generation does not read the business knowledge base. Benefits start empty.

## 4. Data model (next free migration, currently 44)

**New `CampaignForm`:** `orgId`, `studioId`, `publicKey` (random `rvf_…`, unique), `name`, `kind` (`hosted` | `embed`), `status` (`draft` | `published` | `disabled`), `config`, `publishedConfig`, `destinationUrl`, `pageId?`, `lastSeenHost?`, `lastSeenAt?`. A campaign can have several.

**Changes to existing tables**
- `CampaignStudio.destination`: `own_site` | `hosted` | null.
- `CampaignSubmission` and `CampaignEvent`: add `formId`, make `pageId` nullable, add the page URL (query string removed).
- `CampaignSubmission.landingPath`: make nullable.
- Add unique `(formId, submissionId)` and `(formId, eventId)`. This is required: MySQL does not treat two NULL `pageId` values as duplicates, so the current keys would not de-duplicate embed traffic.

A hosted page keeps its form definition inside the page content, so page and form still publish together. Its `CampaignForm` row only supplies the Form ID. Both kinds share one field schema, one validator and one submit function.

**Reversal:** a `down.sql` drops the new table and columns. Restoring `NOT NULL` requires deleting embed rows first, which loses their attribution (CRM contacts and leads remain).

## 5. One submission path

```
/c/[slug] form ──► POST /api/c/[slug]/lead ──┐
                                             ├─► acceptSubmission(form context)
embed / iframe ──► POST /api/c/f/[key]/submit┘        │
                     validate → recordEnquiry → CampaignSubmission
                     → CampaignEvent → automations → notify
```

`captureLead` becomes a thin caller of `acceptSubmission`. Source stays `campaign`, so existing automations keep matching.

Custom questions may be mapped to a CRM lead custom field. Unmapped answers go on the contact timeline.

## 6. Embed

```html
<div data-runvax-form="rvf_xxxxxxxx"></div>
<script async src="https://runvax.com/embed/form.js"></script>
```

The `id="runvax-form"` plus `data-form-id` form from the brief will also work. The attribute on the `div` is the default because it allows two forms on one page.

- Plain JavaScript in `public/embed/`, rendering in a shadow root so host CSS and form CSS do not collide.
- All business text is set with `textContent`. No HTML or script from a business is accepted.
- Configuration is fetched at load (cached for 60 seconds at most), so edits need no reinstall. Disabled or unpublished forms return nothing.
- Loading, field error, send failure and success states. A failed send keeps what was typed.
- Re-mounts after client-side navigation (Next.js, Shopify themes); exposes `RunvaxForms.mount()`.
- Public key only. No database IDs or secrets.

**Iframe fallback** (`/embed/frame/[key]`): for site builders that strip scripts or block them by content security policy. `postMessage` uses an exact target origin, and the parent checks both origin and source window. The frame must not load RUNVAX navigation or analytics.

**Host requirements to document:** allow `runvax.com` in `script-src` and `connect-src`; WordPress needs a role or plan that permits script tags; Shopify uses a Custom Liquid block.

## 7. Security and abuse

- **Owner decision (2026-12-20): no domain restriction.** A form works on any website or page where its snippet is pasted. Anyone who copies the snippet can reuse it, so spam limits and the owner's off switch are the protection. `allowedDomains` was not built.
- Current limits are weak for a public form. The per-IP limiter is in memory and so per server instance. The cap of 300 per page per hour lets one abuser block real enquiries. Add a database-backed per-visitor limit and a signed load token with a minimum fill time. A CAPTCHA service can come later if needed.
- **Email abuse:** if an automation sends without approval, anyone can type another person's address into a public form and have them emailed. Recommendation: limit automated enrolments per address and keep approval on by default.
- Cross-organization access: every lookup starts from the form key and uses that row's `orgId`.

## 8. Tracking and consent

**Hosted pages:** unchanged. Configuration stays at organization default plus campaign override. A campaign has one page, so a page-level override would add nothing.

**External sites:** RUNVAX never loads pixels there, which also prevents double installation. The embed announces events and the site's own tags act on them:

```js
document.addEventListener('runvax:lead', (e) => {
  window.fbq?.('track', 'Lead', {}, { eventID: e.detail.eventId });
  window.gtag?.('event', 'generate_lead');
});
```

Event details carry the event ID and form key, never visitor details. The same events are pushed to `dataLayer` when it exists, for Tag Manager. The settings screen generates this snippet and tells the owner to use one method, not both.

| Brief | Internal event | Reported by |
|---|---|---|
| PageView | `page_viewed` | hosted pages only |
| FormView | `form_viewed` | both |
| Lead | `form_submitted` | server, after acceptance |
| Contact | phone, WhatsApp, email clicks | hosted; external only if links are tagged |
| Schedule | `appointment_requested` | server |
| Confirmation | from CRM appointments | never from a public form, and not sent to pixels |

The visitor's consent checkbox stays required, as today. GPC and DNT suppress RUNVAX events but the enquiry is still saved. The embed offers `data-measure="off"` for sites whose consent tool has not allowed measurement.

## 9. Attribution and analytics

- UTMs and referrer are read on the host page and kept for the browser tab. If a visitor lands on one page and the form is on another, they are kept only when the script is on both.
- External forms show **Form views**, not page views. Conversion rate is submitters ÷ form viewers, and is not blended with the hosted rate (submitters ÷ page visitors).
- Clicks that cannot be measured show "Not measured", not zero.
- RUNVAX counts are labelled first-party. No spend, impressions or ad clicks beyond the user-typed spend field.

## 10. Limits of current CRM behaviour

- Someone with an open lead who enquires again does not get a second lead. The new campaign is recorded on the submission and timeline, but `lead_created` automations do not fire again.
- Automations cannot be limited to one campaign or form. That is a small, separate change to the automation engine if wanted.

## 11. Delivery plan

1. Migration, `CampaignForm`, shared `acceptSubmission`. Hosted pages behave as before.
2. Embed script, public endpoints, abuse limits.
3. Destination choice, form builder, snippet and install instructions, "last seen on" check.
4. Host-page events, tracking instructions, iframe fallback.
5. Results for both destination types.
6. Landing page extras: knowledge-based drafting from verified facts only.

Each phase ships with unit and MySQL integration tests for CRM records, attribution, duplicates, organization isolation, publish and disable, consent and event de-duplication. Phases 2 and 4 add browser tests with a host page on a different origin (cross-origin, `postMessage`, mobile width). WordPress and Shopify need a manual check on real sites; vendor dashboards have never been verified.

The embed gets its own flag (`CAMPAIGN_EMBED`) so hosted pages can ship without it. The migration must reach a database before code that reads the new columns, or existing lead capture will fail.

## 12. Decisions needed

| # | Question | Recommendation |
|---|---|---|
| 1 | Separate `CampaignForm` and nullable `pageId`? | Yes |
| 2 | Require an allowed domain to publish? | Decided: no |
| 3 | Image upload for landing pages? | Not now; keep image URLs. Upload needs a storage service and its cost. |
| 4 | Iframe fallback in the first release? | Yes, in phase 4 |

## 13. Progress (2026-12-20)

**Phase 1 done locally** (migration `44_campaign_forms`, `src/lib/studio/forms/`): form records, one submission path for both destinations, fields carried over between page and website form. No public endpoint or screen for website forms yet.

**Owner addition, done locally: landing page SEO and sharing.** Business-only metadata, generated share image and tab icon, editor settings, indexing off by default, `/c/sitemap.xml`, RUNVAX footer and structured data removed from campaign pages. Not verified against Facebook, WhatsApp, LinkedIn or X themselves (needs a deployed URL). Images are `https` links; their content type and size are not checked.

**Destination choice:** the owner chooses website form or landing page when creating a campaign and can add the other later. The screen is phase 3.

**Rollout:** apply migration 44 before deploying this code. It is listed in `scripts/apply-v2-migration.js`. Applied to the local sample database and to production on 2026-12-20. Production still lacks CRM migrations 39–43.

## 14. Progress (2026-12-21): phases 2 and 3 built locally

**Built (uncommitted, no new migration):**
- Public endpoints `GET /api/forms/[key]/config` and `POST /api/forms/[key]/submit` (CORS `*`, no domain restriction as decided). Guards: `CAMPAIGN_EMBED` flag, 8 KB body, 6 sends/min per IP and 120/min per form, hidden bot field, signed load token that must be at least 2 s old and under 24 h (`src/lib/studio/forms/guard.ts`; skipped only if the server has no secret), existing 300/hour per-form cap. "Last seen on" host is recorded from the config request.
- `public/embed/form.js`: shadow-root form, text-only rendering, loading/error/success states, keeps typed values on failure, UTMs kept for the tab, re-mounts for pages that change without reloading, fires `runvax:lead` (event id `sub:<id>`, no visitor details) and pushes to `dataLayer`.
- Management API under `/api/studio/campaigns/[id]/forms` and `/api/studio/forms/[formId]` (publish and switch off need manager).
- Screen `/client-acquisition/campaign-studio/[id]/forms`: fields, wording, publish, switch off, copy snippet, optional ad-tag snippet, last-seen host. Campaign Studio list has "Only a form for my own website" (creates a campaign with a form and no page).
- Tests: unit (token), integration (endpoints, CORS, bot field, switch-off), and a real-browser run with the host page on a different origin: form drew, errors shown, enquiry saved to the CRM with page URL and UTMs, page event fired.

**Not built / known limits**
- Per-address limit in the database and per-visitor email limits: the per-IP limiter is in memory (per server instance). The token only stops simple scripts; a determined bot can still fetch the config first.
- `form_viewed` is announced on the host page only; no server-side view count, so results do not show form views yet (phase 5). Iframe fallback (phase 4) not built.
- Not tried on real WordPress or Shopify sites. Flag: `CAMPAIGN_EMBED=1` needed in production.

## 15. Progress (2026-12-21, later): phases 4 and 5 built locally

- **Form views:** `POST /api/forms/[key]/event` accepts only `form_viewed` (a browser cannot claim a submission), once per event id, nothing stored for bots or Do Not Track / GPC, quiet 204 always. The script reports a view unless `data-measure="off"`.
- **Results:** a "Form on your website" card (form views, people who saw it, enquiries, conversion = people who sent the form / people who saw it, and a per-page table). Kept apart from the landing-page figures. When enquiries exist but no view was counted it says "Not measured", not zero. The landing-page card is hidden for a campaign that only has a website form.
- **Iframe fallback:** `/embed/frame/[key]` (plain HTML, no navigation or analytics, `frame-ancestors *`). Two ways: a plain `<iframe>` (fixed height, no events) or `data-mode="iframe"` on the normal snippet (the frame resizes itself and ad-tag events reach the host page). Messages go only to the exact origin the host page declared; the host script accepts messages only from its own frame and RUNVAX's origin. Verified in a browser: resize, lead event, forged messages ignored.
- Limits: a plain frame does not know the host page address, so its enquiries have no page URL. Still not tried on real WordPress or Shopify sites.

## 16. Progress (2026-12-22): dynamic form fields and live preview

- **Field schema** (`src/lib/studio/page/content.ts`, shared by landing pages and website forms): up to 12 fields. Standard fields (name, email, phone, message) keep their fixed meaning because the CRM contact is built from them. Businesses can add their own questions: short answer, long answer, dropdown (2 to 12 choices), tick box, number, date. Each has a label, required flag and, for text and number, a hint. Custom keys look like `q_xxxxxx`. Forms saved before this change still work.
- **Server** (`forms/submit.ts`): a visitor can only answer what the form offers. Dropdown answers must be one of the listed choices, numbers and dates must parse, unknown keys are ignored. Answers go on the contact's CRM timeline ("Answers:" in the enquiry note) and in the owner's new-enquiry email. They are NOT separate CRM fields and are not in Results. Body cap raised 8 KB to 16 KB.
- **Builder** (`components/studio/FormBuilder.tsx`): add, remove and reorder fields, choose types and choices. Used on the landing page editor and the website form screen.
- **Preview:** the website form screen has a live preview (phone or wide) drawn from the draft; the landing page editor's existing phone preview now shows the custom fields too. The website preview is a React copy of the embed script's styling, so small visual differences are possible.
- Verified in a browser: built a form with a dropdown, number and tick box, published it, filled it from a page on another origin (required dropdown blocked the send until chosen), and sent from a hosted landing page.
- Not done: mapping answers to CRM custom fields, file upload, conditional fields, drag-and-drop ordering (up/down buttons instead).
