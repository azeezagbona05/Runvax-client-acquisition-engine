# Organization Settings, Developer API and Infrastructure Centre: inspection and plan

Written 2026-12-22. Nothing here is committed, pushed, deployed or applied to production.

## 1. What already exists (so we do not rebuild it)

| Area | Where | State |
|---|---|---|
| Organizations, memberships, roles | `Organization`, `Membership`, `src/lib/org/roles.ts` | Done. Roles: viewer < agent < manager < admin < owner. Actions table is the single permission source. |
| Server-side org resolution | `resolveOrgContext`, `requireOrg`, `requireContentAccess` | Done. The browser may *say* which org; it is only honoured if the user holds an active membership. |
| Audit trail | `OrgAuditLog` + `auditOrg()` | Done, append-only, org-scoped. |
| API keys | `ContentApiKey` (+ `ContentApiRequestLog`), `src/lib/content/keys.ts` | Hash-only storage, shown once, revoke, rotate, request log, DB-backed rate limit. **Missing:** scopes, expiry. Migration 46 is *not on prod*. |
| Public API | `/api/v1/content/*` | Read-only content API (posts, post, featured, latest, categories, tags, settings). |
| Webhook signing | `deliver()` in `src/lib/integrations/providers.ts` | HMAC-SHA256, `X-Runvax-Signature: sha256=…`, SSRF-safe fetch. One CRM webhook per org via `OrgIntegration`. **Missing:** multiple endpoints, event selection, delivery log, retries. |
| Org integrations | `OrgIntegration` (mailbox, wa, webhooks, gcal) | Sealed secrets, admin-only. |
| Sender model | `senderKind` personal/org on campaigns, `checkSenderChoice` | Explicit, never silently falls back. Must be preserved. |
| Settings UI | `/settings` (personal, 8 tabs), `/client-acquisition/settings` | Personal agency settings. **No** org-level settings navigation, **no** API-key UI (only API routes), **no** domain model anywhere. |
| Billing | `src/lib/billing*`, `OrgIntegration` none | Plans are per user; no org billing and no separate-purchase (one-off) product. |

## 2. Gaps and decisions

1. **No duplicate key model.** `ContentApiKey` is generalized in place (additive columns `scopes`, `expiresAt`). Legacy rows with `scopes = NULL` behave as `content:read`, which is exactly what they could do before.
2. **Scopes are only offered for endpoints that exist.** Today that is `content:read`. `leads:*`, `contacts:*`, `companies:read`, `appointments:*`, `campaigns:read`, `agents:execute` are in the registry marked *planned* and **cannot be granted**. Each is switched on only with its reviewed endpoint.
3. **Dev vs production key environments: deferred.** The content API serves only published articles, so a "test" key would have nothing different to return. Revisit when a write endpoint exists.
4. **Webhook events:** only `content.published` and `content.updated` are real today (the content lifecycle exists). `lead.*` and `appointment.*` are listed as planned until those emit points are reviewed.
5. **Domains/DNS/registrar need owner decisions** (section 4) before any code that spends money or claims DNS control.

## 3. Phases and status

| Phase | Scope | Status |
|---|---|---|
| 1 | Settings navigation + organization scoping | Built: `/settings/[section]` shell (`src/lib/settingsNav.ts`). Profile/Security/Team/Billing open existing screens; Appearance, Notifications, AI, Outreach, Webhooks, Domains, Email Infrastructure are honest "Soon" pages |
| 2 | API keys: scopes, expiry, UI, usage log | Built, migration 51 (49 and 50 were taken by parallel work). Key routes now need admin for list too (was viewer). |
| 3 | Developer docs + content API scope enforcement | Built (this change) |
| 4 | Webhook management | **Being built in a parallel session** (`ContentWebhook`, `ContentWebhookDelivery`, migration 50, `src/lib/content/webhooks.ts`: signed, retried, SSRF-pinned; events `post.published/updated/unpublished`). Not duplicated here. `/settings/webhooks` is built on that API (`WebhooksPanel`). Note the event names differ from the brief's `content.*`; decide whether to alias. |
| 5 | Domains & DNS architecture | **Built for externally registered domains:** `OrgDomain`/`OrgDnsRecord` (migration 52), TXT ownership verification, real DNS lookups, record editor with critical-record confirmation, audit, `/settings/domains`. RUNVAX-hosted (authoritative) DNS is NOT built: it needs a DNS provider (registrar decision). Earlier note: pure DNS validators + records generator first, then `OrgDomain`/`DnsRecord` |
| 6 | Registrar integration, domain purchase | **Blocked on owner decisions** (section 4) |
| 7 | Email infrastructure | Built: generator + checker + `/settings/email-infrastructure`; applies records to a domain's wanted list only, never touches campaign sender authorization. Earlier note: depends on Phase 5 validators; must not alter sender authorization |
| 8b | Appearance + Notifications | Built: `/settings/appearance` (light/dark/system, this browser only via `ThemeContext.setMode`) and `/settings/notifications` (one real switch: tips and offers = the `optout` marker the unsubscribe link writes; `/api/account/notifications`). No alert-type switches: nothing reads them |
| 8 | AI and outreach settings | Built as read-only summaries (`/settings/ai`, `/settings/outreach`, `src/lib/settings/overview.ts`). `OrganizationSettings.senderProfile/sendWindow` have no readers in the code, so no editable org-wide setting was added. Agent tone/approval/autopilot stay on each agent; sender choice, windows and follow-ups stay per campaign; shared mailbox/WhatsApp stay in Integrations. Org-wide limits, signatures and a shared suppression list need the sending code to read them first |

Permissions (all additions to `ACTIONS`, nothing loosened): `apikey.read` admin, `apikey.manage` admin, `webhook.manage` admin, `domain.read` admin, `domain.manage` owner (it can spend money and change where a site points).

## 4. Registrar / reseller comparison (for the owner to decide)

> **Not verified live.** This is from general knowledge of these providers, written without checking their current terms, prices or TLD lists. Treat every row as a lead to confirm in the provider's reseller documentation and contract before building. No fake availability or prices are used anywhere in the product.

| Provider | Availability + registration API | Transfers / EPP | DNS API | Reseller model | Notes to verify |
|---|---|---|---|---|---|
| OpenSRS (Tucows) | Yes, purpose-built for resellers | Yes | Yes (managed DNS) | True reseller, white-label, prepaid deposit | Registrant can be the customer; closest fit to "customer keeps ownership". Wide TLD list. Confirm minimums, ICANN registrar-of-record terms. |
| Namecheap API | Yes | Yes | Yes | API access gated by account balance/spend; IP allow-list | Check whether reselling to third parties is allowed on the standard API and who is registrant of record. |
| GoDaddy | Yes (Domains API) | Yes | Yes | Reseller program | Production API has had account-size requirements; verify. |
| Cloudflare Registrar | No public registration API as of my knowledge | Transfer-in at cost | Excellent (also usable as DNS for externally registered domains with the customer's own token) | Not a reseller product | Good as the DNS layer, not as the sale channel. |
| Porkbun / Dynadot / Gandi | Varies; availability yes, registration API varies | Yes | Yes | Mostly retail accounts, not reseller | Likely not suitable to resell. |

**Recommendation (to confirm):** register through a true reseller platform (OpenSRS first candidate), with the **customer as registrant** so ownership and transfer rights are theirs, and keep DNS on the registrar's DNS or Cloudflare. Questions only the owner can answer: which provider and contract, retail pricing/margin and currency, who is registrant of record, refund policy, and a payments route for one-off purchases that does not require a RUNVAX plan (current billing is plan-based, so this is new).

## 5. Security model (applies to every phase)

- Organization comes from the server-resolved membership, never from a body/query value.
- Sensitive configuration needs admin (keys, webhooks, DNS) or owner (domain purchase).
- Secrets: hashed (API keys) or sealed with the existing AES-GCM key (webhook secrets, registrar tokens); returned once at creation, never in lists, logs or client state.
- Every create/rotate/revoke/delete writes `OrgAuditLog` with no secret in `meta`.
- Public API: key → org from the key row every request, scope check, expiry/revocation check, per-key rate limit, request log, no CORS.
- Rollout: migration 51 is additive; migrations 46-48 must reach prod first. Nothing is applied without approval.
