# Find Prospects: audit and provider proposal (2026-12-22)

Status: proposal. No provider integration, migration or UI change has been made beyond the two provider-free modules listed at the end.

## 1. Audit: what exists

| Area | Finding |
|---|---|
| Business discovery | Live Google Places search by industry + place (`ProspectFinder`, `acqFinder.ts`, V1 search endpoint). Works. Results are not stored; they live in the browser until saved. |
| People discovery | Snov.io database search (`snov.ts` `searchProspects`, `/api/snov/discover`). Filters: industry (fixed list), place, size group, management level, job titles, specialties. Free to search; email reveal costs 1 credit. Names are masked until reveal. No department, revenue, technology or LinkedIn filter. |
| People at one business | `dmFinder.ts`, `acqPeople.ts`, email engine (`emailEngine/`): reads the business's own site, labels each email published / inferred / guess. Optional Apollo lookup (`apollo.ts`, `/api/apollo/decision-maker`, user-supplied key, no LinkedIn filtering). |
| LinkedIn URLs | Only incidental: Snov reveal and Apollo can return a `linkedin` field; `acqContact.ts` carries it. Nothing stores it durably, and nothing searches by it. No scraping exists, and none should be added. |
| Email discovery | Site extraction, engine patterns, Snov domain search/finder, Apollo. |
| Email verification | Engine statuses (`emailStatus.ts`: VERIFIED, LIKELY_VALID, ROLE_BASED, CATCH_ALL, UNVERIFIED, UNKNOWN, INVALID, DISPOSABLE) plus Snov mailbox check (`/api/decision-maker/verify`). Discovered vs verified is already kept separate (`acqContact.ts`). |
| Enrichment | Site intel, decision-maker finder, Snov. No bulk, queued enrichment job. |
| Storage | `Prospect` (one saved business per org, soft delete, `org/prospects.ts`). `OutreachLead` (email per campaign, org-scoped). `Crm*` tables (unified CRM). **There is no stored people/company prospect table, no provider record id, no per-field source, and no durable "lead list" entity.** The "Lead Lists" page is a view over campaign leads. |
| Dedup | Businesses: one per org. Leads: `@@unique([campaignId,email])`, and `addLeads` also skips unsubscribed and bounced addresses account-wide. CRM has `CrmDuplicate`. Nothing dedups people by LinkedIn URL or provider id. |
| Credits | `EmailCreditLedger`, unique `[userId, revealKey]`: a revealed email is never charged twice (idempotent). Allowances are placeholders (code says so). User-owned, not org-owned. |
| Isolation | `ownerScope`, `requireCampaignUser`, org-scoped prospects/leads. Provider keys can be per-user (`useUserKeys`). |
| Background jobs | Cron routes, `AcquisitionTask` queue (acquisition engine, flagged), `KnowledgeJob`, `ContentJob`. No generic enrichment job queue for Find Prospects. |
| Suppression | `OutreachLead` unsubscribe/bounce checks (used by `addLeads`); `AcquisitionSuppression` (HMAC-keyed, acquisition engine only). |

Working: business search, Snov people search/reveal, verification statuses, idempotent reveal credits, org-scoped saves, campaign add with dedup and suppression.
Incomplete: LinkedIn handling, department/revenue/tech filters, durable people records, field-level source tracking, bulk jobs, saved lists as a real entity, server-side pagination over stored data (today pagination is the provider's).
Gap to know about: "never load millions into the browser" is already true, but only because nothing is stored. A stored prospect table must be designed before server-side sorting/filtering of saved results is possible.

## 2. Provider comparison (researched 2026-12-22)

Secondary sources only (vendor-neutral reviews and search snippets). **Primary terms, current pricing and African coverage were not verified.** Treat every "unverified" as a blocker for integration, not a detail.

| Provider | People + LinkedIn URL | Email find / verify | Licensing for a multi-tenant SaaS | Pricing signals | Africa / Nigeria | Verdict |
|---|---|---|---|---|---|---|
| Snov.io (integrated) | People search; LinkedIn on reveal (partial) | Yes / yes | Prospect data handled under a joint-controllership agreement; stored for the account's life + 3 months. No clause found on redistribution. Already used with user-supplied keys. | 1 credit per revealed email | Unverified | Keep. Ask Snov in writing about multi-tenant display. |
| Apollo | Search free; enrichment ~1 credit/email (+8 mobile); LinkedIn available | Yes / partial | API terms bar integrating the API into your own product without Apollo's authorisation; secondary sources say internal-use licence, custom contract for resale. | Shared credit pool, plans ~US$49-119/seat/month | Unverified, generally US-centric | Do not embed on RUNVAX's own key. Safe only as **bring-your-own-key** (each tenant's own account, as `apollo.ts` already does). |
| People Data Labs | Strong person/company enrichment, LinkedIn URLs | Email yes, no verifier | Conflicting reports: display to your own customers may be allowed; resale/programmatic redistribution is not. Needs a consultation and an explicit agreement. | Per record, reported far above Apollo | Unverified | Candidate only after a written licence covering display in a multi-tenant product. |
| Proxycurl | n/a | n/a | **Shut down July 2025 after LinkedIn's lawsuit.** Do not use. Its successor and scraping-based "alternatives" carry the same legal risk. | n/a | n/a | Rejected. |
| Hunter | Domain/email finder; LinkedIn handle can be an input; not a people-search database | Yes / yes (verifier 0.5 credit) | Not assessed | 1 credit per email found, no charge when none found, duplicates in a period free | Not found in research | Good for email find/verify by name + domain. Not a discovery source. |
| Licensed Africa-specific data | unknown | unknown | unknown | unknown | The real gap | Needs a sourcing step: ask each shortlisted vendor for a **sample on 50 Nigerian companies** before paying. |

Not recommended under any provider: LinkedIn scraping, session cookies, or logged-in automation. That path is what ended Proxycurl.

## 3. Recommended architecture

1. **Provider adapter interface** (`src/lib/prospecting/providers/`): `capabilities` object (searchPeople, searchCompanies, enrichPerson, enrichCompany, findEmail, verifyEmail each true/false), a normalised `ProviderPerson` / `ProviderCompany` shape, typed errors (`rate_limited`, `auth`, `no_credits`, `not_found`), and a cost estimate per operation. Existing code becomes adapters without rewrite: `snov` (people search, find, verify), `places` (companies), `engine` (site email find, verify), `apollo` (BYO-key enrich).
2. **Stored records** (new migration, org-scoped): `ProspectPerson`, `ProspectCompany`, `ProspectFieldSource(field, value, provider, providerRecordId, confidence, seenAt)`, `LeadList` + `LeadListItem`. Dedup keys in priority order: provider id, normalised LinkedIn URL, normalised email, domain + normalised name. Same name alone never merges. A lower-confidence value never overwrites a higher one.
3. **Enrichment jobs**: a `ProspectJob` table (idempotency key per job+record, status, attempts) run by a cron worker; credit charge uses the existing `revealKey` ledger so a retry cannot charge twice; estimate shown before start.
4. **Licensing controls**: per-provider `storage: 'permanent' | 'session'` flag, retention and deletion on org delete, suppression check before any export or campaign add.
5. **Credentials**: stay server-side; BYO-key per org remains the default for providers whose terms forbid shared use.

## 4. Decisions needed before any integration

1. Approve **no LinkedIn scraping** as a standing rule (recommended).
2. Which providers may I contact or trial? Needed: a Snov written answer on display/storage in a multi-tenant product, PDL licence terms, and a 50-company Nigeria sample from at least two vendors. I cannot do these myself.
3. Approve the new tables (migration is local only until you approve production).
4. Credit model: org-owned wallet instead of user-owned (affects "team" use).

## 4b. Decisions (2026-12-22)

- **Snov.io is left out for now.** It stays in the codebase untouched, but no new work depends on it. Consequence: there is currently **no people-search provider** for Find Prospects. People discovery will need a provider connected (the realistic near-term option is bring-your-own-key Apollo; its endpoints in `apollo.ts` are "as last known" and must be checked against Apollo's current docs first). Until then the people mode stays visible but cannot run, and the screen must say why.
- **Credits belong to the organization, with per-user attribution.** Interpretation used: one shared pool per organization (allowance + wallet), every charge records which member caused it, and the idempotent reveal key becomes `[orgId, revealKey]`. Needs a migration (add `orgId` to `EmailWallet` and `EmailCreditLedger`, backfill from each user's active org, keep personal-account behaviour when there is no org). Local only until approved. If you meant something different, such as a per-member cap inside the org pool, say so before this is built.

## 5. Done so far (provider-free, uncommitted)

- `src/lib/prospecting/capabilities.ts`: the exact filters each mode supports and the ones that are not available.
- `src/lib/prospecting/interpret.ts`: AI sentence → filters, with validation. Unknown industries, people-only filters used in company mode, and unsupported asks (revenue, technologies, verified-email-as-filter) are reported, never invented.
- Snov changes were reverted; nothing here depends on Snov.
- `tests/prospecting/interpret.test.ts` (4 passing).

Not built yet: the interpret API route, the AI search box UI, the filter sidebar, lists, queued enrichment, eligibility preflight. These follow once the decisions above are made.
