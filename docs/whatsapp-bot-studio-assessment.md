# WhatsApp Bot Studio: architecture assessment and implementation plan

Status: **assessment only. No code, schema, env or production change has been made.** Written 2026-12-23 against branch `feat/multitenant-phase-2a`.
Companion: `docs/telegram-integration-reference.md` (the pattern this plan follows).

---

## 1. What exists today (inspection findings)

### 1.1 WhatsApp already exists, but only as an outreach tool
| Piece | Where | What it does |
|---|---|---|
| Personal credentials | `User.waPhoneNumberId / waAccessToken / wabaId / waTemplateName …` (schema ~l.406), `src/app/api/whatsapp/{connect,send,test,create-template,template-status}` | A user pastes their **own** phone-number id and token (their own Meta app). Used to send campaign templates. |
| Organization credentials | `OrgIntegration` row, `provider = 'wa'`, `@@unique([orgId, provider])` (`src/lib/org/integrations.ts`) | Same idea, org-owned, token sealed in `secret`. **One WhatsApp number per organization.** |
| Webhooks | `/api/whatsapp/webhook/[userId]`, `/api/whatsapp/webhook/org/[orgId]` (`src/lib/waWebhook.ts`) | One URL per user/org; verified with the **customer's own app secret**. Inbound text is only matched to **campaign leads** (`LeadWhatsApp`) and filed through `ingestReply`. It never reaches an AI agent. |
| Sending | `src/lib/waCampaign.ts`, `outreachSender.ts` | Template messages for outreach campaigns. |
| Graph version | hard-coded `v20.0` in 6 places | Needs a single configurable constant. |

So: **there is no WhatsApp agent channel, no Embedded Signup, no platform-level Meta app, no inbox row type for WhatsApp, no signature check on a shared webhook.** Nothing here is built on the Telegram pattern.

### 1.2 Telegram Bot Studio (reference, must not change)
Connection, webhook inbox, idempotent processing, org isolation, CRM sync and takeover are documented in `docs/telegram-integration-reference.md`. Telegram calls `handleChatMessage(agent,'telegram','tg:<bot>:<chat>',text)` and sends the returned text. `src/lib/agents/chat.ts` and the legacy route `/api/agent-channel/telegram/[key]` are unchanged by it.

### 1.3 Agents and engine
- Table `CustomAgent` (`orgId`, `kind`, `status`, `config`). **Only two kinds exist: `visibility` and `assistant`** (`src/lib/agents/kinds.ts`). The assistant has templates (receptionist, sales, etc.) and skills (handoff, booking, CRM…). Telegram can already be assigned only to `assistant` agents.
- **"AI Receptionist" = an `assistant` agent with the receptionist template** → compatible.
- **"Conversion Agent" is not an agent kind in code** (it appears only in marketing copy, `productPages.ts`). There is no WhatsApp-capable follow-up engine to deploy. See decision D3.
- `handleChatMessage(agent, channel: 'web' | 'telegram', externalId, text)`: stores the conversation in `CustomAgentChat` (unique `(agentId, channel, externalId)`, `externalId` ≤120, `channel` ≤20), handles takeover, AI quota, knowledge, booking, handoff and CRM sync, and returns **one plain-text reply**. It takes **text only** and cannot be told who the visitor already is.

### 1.4 Conversations and CRM
- `CrmConversation` (unique `chatId` → `CustomAgentChat`), `channel` varchar(20), takeover/release/assign/resolve, summary, per-channel filters already URL-driven. `syncChatToCrm` builds lead/contact from what the visitor says.
- `staffReply` has branches for `web` and `telegram` only; other channels throw "Replying on X is not supported yet".
- Contact identity: `CrmContact` unique on `(orgId, phoneNorm)` and `(orgId, emailNorm)`; `resolveContact`/`recordEnquiry` match on email/phone only. **WhatsApp gives a verified phone number on every message**, so it can resolve to the unified contact immediately (Telegram cannot). This is how "WhatsApp + Telegram = one customer" works, and it only works when the person gives the same number/email on Telegram. We will never match on names.
- Lead sources are a closed list (`LEAD_SOURCES`); `whatsapp` must be added (additive, as `telegram` was).

### 1.5 Webhook, security and tenancy infrastructure we can reuse
`TelegramUpdate`-style inbox (store first, unique on provider id, claim/lock, backoff, sweep), `requireContentAccessRoute`, `ACTIONS` roles (`channel.read` manager, `channel.manage` admin), `seal/open` (AES-256-GCM), `redactTokens` approach, audit catalogue (`integration.*` security stream), route-guard tripwire and allowlist, `guardCron`, analytics-from-real-rows pattern, per-file test org prefixes.

### 1.6 Billing
AI use is metered through `checkAndIncrementAIForUser(agent.userId, plan)` inside `handleChatMessage` (user-owned wallets/credits). There is **no model for Meta's per-message/conversation charges**. Per the spec, nothing new is deducted until you approve a model.

### 1.7 Privacy and legal pages
`/privacy` and `/terms` exist. **No data-deletion callback/instructions page** was found; Meta requires a data deletion URL/callback for the app.

---

## 2. Meta platform: verified vs not verified

Searched 2026-12-23 (Meta developer docs and third-party providers).

**Confirmed from Meta's documentation**
- Embedded Signup is the onboarding flow for Tech Providers; it uses the two permissions `whatsapp_business_management` and `whatsapp_business_messaging`. [Embedded Signup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview)
- **Advanced access to those permissions (via App Review) is required before onboarding customers outside your own business**; in development mode only app admins/developers/testers can complete the flow. [App review](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review), [Become a Tech Provider](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)
- Embedded Signup has versions; Meta's pages state **v2 and v3 are being deprecated (date shown as 15 Oct 2026, which is already past, and the page date looks inconsistent)**, and v4 is the one to build on. We must read the live Versions page before coding the JS SDK config. [v4 preview](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-4-public-preview)
- Coexistence (existing WhatsApp Business **app** number + API) is onboarded through Embedded Signup "WhatsApp Business app login"; app-sent messages arrive via the `smb_message_echoes` webhook field. [Business app onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)

**Not verified (do not rely on them, check the dashboard/docs when we get there)**
- The current Graph API version number (we found none; will be an env var `META_GRAPH_VERSION`, not a literal).
- Coexistence eligibility thresholds, supported countries and history-sync limits (third parties disagree: "7 days of activity", "open the app every 13 days", app version 2.24.17+; no authoritative country list).
- Who pays Meta's messaging charges under Embedded Signup and how (customer's payment method on their WABA vs a credit line). This decides the billing design.
- Exact token model for v4 (a third-party source says a Business Integration System User token that does not expire; the OAuth code exchange still has to be confirmed against Meta's page).
- Current customer-service-window and template pricing rules (24-hour window is the long-standing rule; confirm before enforcing).

**What only you can do in Meta's dashboards (cannot be coded):** create/confirm the RUNVAX Meta app, complete business verification, become a Tech Provider, request advanced access, record the Embedded Signup configuration id, set the webhook callback, add the privacy/data-deletion URLs, and pass App Review (needs a screencast and a test account).

---

## 3. Proposed architecture

Principle (same as Telegram): **WhatsApp is a channel adapter, not an agent.** Same engine, same conversation tables, same CRM, same inbox.

```
Customer's browser ──Embedded Signup (Meta JS SDK popup, RUNVAX app id + config id)
        │ code + waba_id + phone_number_id  (browser values are CLAIMS only)
        ▼
POST /api/client-acquisition/whatsapp/connect/exchange   (session, channel.manage, state checked)
   server: exchange code → token (server-side) · verify WABA/phone with Graph · must be owned by that token
   · subscribe app to WABA webhooks · register phone if required · store sealed token · status connected
        ▼
WhatsAppConnection (org) ── WhatsAppDeployment (connection + number → assistant agent)

Meta ──POST──▶ /api/integrations/whatsapp/webhook         (ONE url for the whole RUNVAX app)
   verify X-Hub-Signature-256 with the RUNVAX app secret on the raw body
   → for each change: store WhatsAppEvent (unique on message/status id) → 200
   → process: phone_number_id → deployment → org → agent
       inbound text → handleChatMessage(agent,'whatsapp','wa:<deploymentId>:<waId>',text) → send → store ids
       status events → update message delivery state (out-of-order safe)
```

Key differences from Telegram, forced by Meta:
1. **One shared webhook** for all customers (an app has one callback), so the organization is resolved from `metadata.phone_number_id` → our connection row, never from the URL or body claims; signature is under the one platform app secret.
2. **Credentials come from OAuth**, not a pasted token. Token stored sealed, never returned. Reauthorization state when Meta rejects it.
3. **Messages have lifecycle states** (sent/delivered/read/failed) from webhooks, so we need a message-state record, not just the chat transcript.
4. **24-hour customer service window and templates**: free-form replies only inside the window; outside it only approved templates.
5. **Media**: inbound/outbound media is a separate adapter capability; the engine is text-only today.

### 3.1 Data model (additive migrations, numbers to follow 57; all org-scoped, rollback notes)
| Model | Notes |
|---|---|
| `WhatsAppConnection` | `orgId`, `wabaId`, `wabaName`, `sealedToken`, `tokenExpiresAt?`, `status` (pending · connected · requires_action · reauth_required · disconnected · failed), `businessVerification?`, `connectedById`, `lastSyncAt`, `lastWebhookAt`, `lastErrorCode`. Unique `wabaId` (a WABA belongs to one workspace). |
| `WhatsAppPhoneNumber` | `connectionId`, `orgId`, `phoneNumberId` **unique**, display number, verified name, quality rating, messaging tier, status, coexistence flag. |
| `WhatsAppDeployment` | `orgId`, `phoneNumberRowId`, `agentId`, name, status, settings. One active deployment per number. |
| `WhatsAppEvent` | Webhook inbox, same shape as `TelegramUpdate`: unique `(phoneNumberId, eventKey)`, status/attempts/lock/backoff, slim payload, 30-day scrub. |
| `WhatsAppMessage` | provider message id (unique), direction, chat id, type, status + timestamps (sent/delivered/read/failed), error code, template name. Message **text** stays in `CustomAgentChat` (as with Telegram). |
| `WhatsAppTemplate` | `connectionId`, name, language, category, status, components, rejection reason, `syncedAt`. Shown approved only when Meta says so. |
| `WhatsAppOAuthState` (or signed cookie) | Single-use, expiring, bound to user + org (CSRF). |

Activity/audit reuses the existing audit tables (new `integration.whatsapp.*` and `whatsapp.*` actions); no new activity table needed. Conversations: **no new table**, they use `CustomAgentChat` + `CrmConversation`.

### 3.2 Changes to existing files (small, additive, listed up front)
- `src/lib/agents/chat.ts`: widen `channel` type to include `'whatsapp'`; add an **optional** `seed` argument (e.g. verified phone, profile name) so a WhatsApp visitor is known from the first message. Default behaviour for web/Telegram must stay byte-identical (tests will prove it). *This is the only touch of the engine; you asked me not to replace it, and this does not.*
- `src/lib/crm/core/conversations.ts`: `staffReply` WhatsApp branch (window-aware: reject free-form outside the window with a clear message, offer template); `takeOver/release` audit events for `whatsapp`; `syncChatToCrm` lead source `whatsapp`.
- `src/lib/crm/core/normalize.ts`, `src/components/crm/api.ts`: `whatsapp` lead source label.
- `src/lib/org/roles.ts`: reuse `channel.read` / `channel.manage`.
- `src/lib/audit/catalog.ts`, `src/lib/appNav.ts` (WhatsApp entry), `scripts/tenant/route-guards.mjs` (allowlist for the public webhook).
- `src/lib/agents/kinds.ts`: the "where" list for the assistant mentions WhatsApp only once it is live.
- `.env.example`: `META_APP_ID`, `META_APP_SECRET`, `META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_WEBHOOK_VERIFY_TOKEN`, `META_GRAPH_VERSION` (names only).
- **Untouched:** Telegram Studio, the legacy per-agent Telegram route, the website widget, the existing outreach WhatsApp (personal/org credentials, its webhooks, campaigns).

### 3.3 Coexistence with the existing outreach WhatsApp
A number connected by the old manual method (`OrgIntegration 'wa'`) and the same number connected through Embedded Signup would be two owners of one number. The connect step will detect a matching `phoneNumberId` in `OrgIntegration` and refuse with an explanation. Outreach keeps using its own credentials in this project; unifying them is a later decision (D6).

### 3.4 Security (all required by the spec, same layers as Telegram)
Session + `requireContentAccessRoute`, org from the server only; OAuth `state` single-use/expiring and bound to user+org; redirect URI exact-match; WABA and phone **verified with Graph using the exchanged token** before saving (browser-supplied ids are never proof); sealed tokens, `publicX()` views, redaction in logs; constant-time signature check on the raw body; per-number rate limit and body cap; idempotent events; org suspended → skip; disconnect revokes/deletes the token and unsubscribes the app; cross-org tests for every route.

---

## 4. Phased plan (each phase ends with tests and a checkpoint, nothing deployed)

| Phase | Scope | Needs Meta credentials? |
|---|---|---|
| 0 | This assessment; your decisions D1–D7 | no |
| 1 | Schema + migrations (local only), Graph client with a **mockable transport**, sealed token storage, connection/deployment services, roles, audit | no |
| 2 | Webhook (GET verify, POST signature, event inbox, sweep) and inbound pipeline into `handleChatMessage` with a fake Meta; outbound text; delivery-status handling; window enforcement | no (fake), live test needs a Meta test number |
| 3 | Embedded Signup: JS SDK launcher, state, code exchange, verification, webhook subscription, reconnect/disconnect | **yes, for a live run**; code and tests with a fake Graph can be done without |
| 4 | UI: WhatsApp area (Overview, Connections, Deployments, Templates, Activity, Settings), CRM conversation integration (channel badge, delivery status, window-aware staff reply) | no |
| 5 | Templates: list/sync/status, create via API where permitted; parameter validation | live needs credentials |
| 6 | Media types, interactive buttons/lists, location (outbound), inbound media handling | partly |
| 7 | Coexistence (only after Meta docs + an eligible test account) | **yes** |
| 8 | Docs: exact Meta dashboard steps, App Review checklist, data-deletion page, production checklist | no |

Honest limits up front: without a RUNVAX Meta app and a test number, everything is tested against a fake Meta (signed fixture payloads and a stubbed Graph). Embedded Signup cannot be exercised for real, and advanced access cannot be assumed.

## 5. Risks
- **Window rules and templates** are the main way a reply silently fails; enforce in one place (the sender), surface failures in the CRM.
- **Engine is text-only**: media in/out and interactive messages need an adapter layer around `handleChatMessage` (replies stay text; richer sends are adapter features, not engine changes).
- **One shared webhook** means a bug there affects all tenants: isolation tests are mandatory, and the org is derived only from `phone_number_id`.
- **Ordering and duplicates**: Meta retries and delivers statuses out of order; the inbox + state machine handle it.
- **Vercel crons are daily** → retry sweep once a day unless an external scheduler is used (same limit as Telegram).
- **Apply-to-prod risk**: migrations must be applied by you after review; the repo's `.env` `DATABASE_URL` is production, so all work runs on the local sample database.

## 6. Decisions needed (recommended default in bold)
- **D1. Meta app status.** Do you already have the RUNVAX Meta app, business verification and Tech Provider status? **Default: assume no; build and test against a fake Meta, document the dashboard steps.**
- **D2. Billing.** **Default: record Meta usage per message for reporting only; no wallet deductions** until you approve a model (needs the Meta pricing/payer answer above).
- **D3. "Conversion Agent".** It is not an agent kind today. **Default: Phase 1-7 deploy the assistant (AI Receptionist) only; WhatsApp follow-ups need templates + opt-in + a new follow-up engine and become a separate approved project.**
- **D4. Engine touch.** **Default: allow the minimal additive change to `chat.ts` (channel type + optional seed).**
- **D5. Scope of first release.** **Default: text in/out, delivery status, templates view/sync, takeover/staff reply; media and interactive messages in Phase 6.**
- **D6. Existing outreach WhatsApp.** **Default: leave it as it is; block double-connecting one number.**
- **D7. Local DB.** **Default: all schema work only on the local sample/test databases on port 3399; production migrations only after your explicit approval.**
