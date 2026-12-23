# Telegram Bot Studio: how it works (reference for future channel integrations)

Audience: engineers adding another channel (WhatsApp, SMS, Instagram, Messenger…).
Scope: describes the code as it is on branch `feat/multitenant-phase-2a`. Where something is **not** built or **not** proven, it says so.
Companion document: `docs/telegram-bot-studio-report.md` (delivery report, test evidence, production checklist).

---

## 1. The idea in one paragraph

An organization connects one or more Telegram bots (created with BotFather) and assigns each to one of its existing **chat agents**
(`CustomAgent`, `kind: 'assistant'`). Telegram is only a **channel adapter**: it receives a message, hands the text to the *same* engine that
answers website chat (`handleChatMessage`), and sends the reply back. Conversations land in the *same* store (`CustomAgentChat`), the *same*
CRM mirror (`CrmConversation`), the *same* inbox, takeover/release and audit log. There is no second inbox, CRM, role system or message processor.

```
Telegram ──POST──▶ /api/integrations/telegram/webhook/[botId]
                      │ look up bot (server-side) · check secret · size/rate limits
                      ▼
                 TelegramUpdate  (inbox row, unique per botId+updateId)
                      │ processUpdate (claim → contact → agent → reply → send)
                      ▼
          handleChatMessage(agent, 'telegram', 'tg:<botId>:<chatId>', text)   ◀── existing engine, unchanged
                      ▼
          CustomAgentChat ──syncChatToCrm──▶ CrmConversation / lead / contact / appointments
                      ▼
          sendMessageFull(token, chatId, reply) ──▶ Telegram
```

## 2. Data model (migrations 55–57, additive)

| Model | Purpose | Key fields |
|---|---|---|
| `TelegramBot` | One connected bot, owned by one organization | `orgId`, `telegramBotId` (unique), `username`, `sealedToken`, `webhookSecret` (sealed), `assignedAgentId`, `status` (`pending` · `active` · `error` · `disconnected`), `webhookStatus` (`none` · `set` · `failed`), `config` (description, welcome message), `lastWebhookAt`, `lastMessageAt`, `lastErrorCode`, `deletedAt` |
| `TelegramUpdate` | The **webhook inbox**: one row per delivery | `botId`+`updateId` **unique**, `chatId`, `status` (`new` · `processing` · `done` · `failed` · `skipped`), `attempts`, `nextAttemptAt`, `lockedAt`, `payload` (slimmed), `reply`, `lastError` |
| `TelegramContact` | Who is talking to a bot | `botId`+`telegramUserId` unique, name/username/language, `isBlocked`, `crmContactId` |

Notes
- `telegramBotId` is `@unique`: a Telegram bot can belong to **one** workspace at a time. Disconnect nulls it, which frees the bot.
- `TelegramUpdate.payload` keeps only what is needed to answer (chat id, user id, text ≤ 4000 chars, name fields). The raw update is dropped.
- Rollback SQL is in a comment at the top of each migration. Applying them to a throwaway DB gives an empty `prisma migrate diff` (no drift).
- **Not applied to production.** Do not deploy the branch before 55, 56 and 57 are applied.

## 3. Bot connection

Code: `src/lib/telegram/bots.ts`, routes under `src/app/api/client-acquisition/telegram/bots/**`, UI `src/components/acq/channels/TelegramStudio.tsx`.

The lifecycle is deliberately split so that nothing goes live by accident:

1. **Verify** (`POST bots/verify`, `verifyToken`): token is shape-checked, then `getMe` is called. Rejects: malformed token, token Telegram refuses,
   not a bot, **already connected** (same workspace → "already connected here"; other workspace → "belongs to another workspace"). Also reports whether
   the bot's webhook currently points at the *legacy per-agent* route. **Nothing is saved.**
2. **Connect** (`POST bots`, `connectBot`): re-verifies, validates the agent (see §4), stores the bot as `pending` with the token **sealed**. No webhook yet.
   Concurrent duplicate connects are caught by the unique index (`P2002` → 409).
3. **Activate** (`POST bots/[id]/activate`, `activateBot`), the only step that makes a bot live:
   - needs a stored token, an assigned agent, and the agent must be `active`;
   - the webhook URL must be public `https` (`TELEGRAM_WEBHOOK_BASE` overrides the app URL for tunnels in testing);
   - reads the bot's current webhook with `getWebhookInfo`:
     - already ours → fine (this is how **repair** works);
     - points at the legacy per-agent route → requires an explicit `takeOverLegacy` confirmation **and** that the owning agent is in the *same* organization;
     - points somewhere else → refused (`WEBHOOK_ELSEWHERE`), we never overwrite a foreign webhook;
   - generates a fresh random secret, calls `setWebhook` with `secret_token`, then **re-reads `getWebhookInfo` to confirm Telegram reports it back**;
   - only then switches off the legacy connection (if confirmed), seals the secret and sets `status: active`, `webhookStatus: set`.
   - Any failure sets `status: error` + a `lastErrorCode` and writes a `telegram.webhook_failed` audit event.
4. **Health** (`GET bots/[id]` with health): asks Telegram what it sees (webhook set?, pending count, last error). A 401 means the token was revoked.
5. **Replace token** (`POST bots/[id]/token`): new token must belong to the **same** Telegram bot id; re-activates if the bot was live or in error.
6. **Disconnect** (`DELETE bots/[id]`): deletes the webhook (only if it is ours), wipes `sealedToken`, `webhookSecret`, `telegramBotId`, soft-deletes the
   bot, and marks unfinished inbox rows `skipped`. **Conversations and history stay.**

Secrets: tokens and webhook secrets are sealed with AES-256-GCM (`@/lib/integrations/crypto`, key derived from `NEXTAUTH_SECRET`). `publicBot()` is the
only shape the browser ever receives: it exposes a `tokenHint` (`<botId>:••••••••`), never the token or secret. `redactTokens()` scrubs anything shaped
like a token from log lines and stored error text.

## 4. Agent assignment

- A bot has one `assignedAgentId`. `listAssignableAgents(orgId)` lists only agents with `orgId` = the caller's organization and `kind: 'assistant'`.
  Personal agents and other organizations' agents are never offered, and `assignable()` re-checks on every write (a forged `assignedAgentId` gets a 400).
- Changing the agent writes `integration.telegram.agent_assigned` (with from/to). An active bot cannot be left without an agent.
- The agent is resolved **at message time**, not cached: `processUpdate` loads `customAgent` where `id = bot.assignedAgentId AND orgId = bot.orgId AND kind='assistant' AND status='active'`.
  If there is none, the update is `skipped`, the bot gets `lastErrorCode: no_active_agent` (visible on the bot card) and clears itself on the next successful answer.
- Deleting an agent calls `detachBotsFromAgent` first: the bot keeps its webhook but its agent becomes null with `lastErrorCode: agent_deleted`.
  Messages wait unanswered until an agent is chosen.
- Agent behaviour (greeting, skills, knowledge, booking, handoff rules, AI-disclosure text) is **entirely the agent's**. Telegram adds only: a per-bot
  `welcomeMessage` for `/start`, and fixed replies for `/stop` and for non-text messages.
- Billing/limits are the agent engine's: `handleChatMessage` charges the **agent owner's user** (wallets and credits stay user-owned).

## 5. Webhook and the delivery pipeline

Code: `src/app/api/integrations/telegram/webhook/[botId]/route.ts`, `src/lib/telegram/inbox.ts`.
This route is **public** (Telegram has no session), so it is listed with a reason in `scripts/tenant/route-guards.mjs` and protected as follows:

1. `botId` shape check, then `prisma.telegramBot.findUnique` → 404 for unknown / deleted / not `active|error`. **The organization comes from this row, never from the request.**
2. `X-Telegram-Bot-Api-Secret-Token` compared in constant time against the sealed per-bot secret (`secretMatches`, SHA-256 + `timingSafeEqual`) → 401.
3. 64 KB body limit (header and actual text) → 413; invalid JSON / unexpected shape → 400; per-bot rate limit of 600 req/min (excess returns 200 and is dropped).
4. `parseUpdate`: accepts only **private-chat text messages from people**. Groups, channels, bot senders and other update types are stored as `skipped`.
   Non-text private messages (photo, voice…) become `kind: 'unsupported'` and get a fixed "I can only read text messages" reply.
5. `ingest`: inserts the `TelegramUpdate` row **first**. A repeat of the same `update_id` hits the unique index and is reported as a duplicate,
   so a Telegram retry can never be answered twice.
6. `drainChat` works the chat's waiting messages **inline** (22 s budget), then the route returns **200 whatever happened**.

`processUpdate(id)` is safe to call from the webhook, the sweep, or both at once:
- **Claim**: a conditional `updateMany` (status/attempt/time/lock predicate) flips the row to `processing` and increments `attempts`. Only one caller can win; losers get `busy`.
- **Ordering**: if an earlier message in the same chat is still unfinished, the claim is released (`deferred`), so replies stay in order.
- **Guards**: bot disconnected / no token → `skipped`; organization not `active` (suspended/closed) → `skipped`.
- **Reply**: `/start` → welcome + AI disclosure; `/stop` → fixed acknowledgement; otherwise a per-chat rate limit (20/min) then `handleChatMessage`.
- **Reply is stored on the row before sending** (`reply` column). A retry after a failed *send* repeats only the send and never asks the agent again.
- **Send outcomes** (`sendFailed`): `403` = the person blocked the bot → contact `isBlocked`, row `skipped` (permanent, not a bot fault);
  `401` = token revoked → bot `status: error`, `lastErrorCode: token_revoked`, audited; `400/404` → permanent `failed`;
  anything else, including `429` (honours `retry_after`) → retry with exponential backoff (30 s doubling, cap 30 min), **max 5 attempts**, then bot gets a `lastErrorCode` and a `telegram.delivery_failed` audit event.
- **Locks expire after 2 minutes**, so a crashed worker's row is picked up again.
- **Retention**: after 30 days `scrubOld` keeps the row (analytics count rows) but replaces `payload` and `reply` with empty markers.

Because the route always answers 200, **Telegram never retries on its own**; recovery relies on the **sweep** (`GET /api/cron/telegram-sweep`, protected by `guardCron`,
idempotent). `vercel.json` schedules it **once a day** (`20 3 * * *`), which is all the current Vercel plan allows. For faster retries point an external
scheduler at the same URL. Until then a message that fails inline is retried at the next sweep.

## 6. Conversation storage

There is **no Telegram message table**. Messages are stored by the existing engine.

- **Identity**: `externalId = tg:<botId>:<chatId>` (`tgExternalId` / `parseTgExternalId` in `src/lib/telegram/crm.ts`). Including the bot id means one person
  talking to two bots is two conversations, and a staff reply always leaves through the bot the customer wrote to.
- **Row**: `CustomAgentChat` keyed `(agentId, channel='telegram', externalId)`, holding the message list (last 60), visitor details, status.
  The chat is created by `handleChatMessage` on the first message.
- **CRM mirror**: `syncChatToCrm` (`src/lib/crm/core/conversations.ts`) creates/updates the `CrmConversation`, lead and contact. For `tg:` chats the lead
  **source** is `telegram` and the display name/label comes from `TelegramContact`. Legacy per-agent Telegram chats (plain chat id) keep the old source.
- **Contact linking** (`linkContactToCrm`): when the person gives an email or phone, the CRM's own matching rules link a CRM contact; we then record
  `TelegramContact.crmContactId` and add one CRM timeline line. **Never matched on name or Telegram username.**
- **Human takeover / release**: uses the CRM's existing `takeOver` / `releaseToAi`. While a person has the conversation, `handleChatMessage` saves the
  visitor's message and returns `TAKEOVER_ACK` instead of calling the AI (so the customer still gets an acknowledgement). Both actions write
  `telegram.takeover` / `telegram.released` audit events for Telegram channels.
- **Staff reply** (`staffReply` → `sendStaffReply`): sent to Telegram **first**; if Telegram refuses (e.g. `403` blocked) nothing is saved and the
  staff member sees a plain-language error. Replying also takes the conversation over.
- **Failures are visible**: `telegramInfo` feeds the conversation screen with the bot, the person, whether they blocked the bot, and any undelivered messages.

## 7. Organization isolation

Isolation is enforced in layers; a new channel should copy all of them.

| Layer | How |
|---|---|
| Staff API | Every route uses `requireContentAccessRoute(req, action, …)` (wraps `requireContentAccess`): workspace and role are resolved **server-side from the session**. No route accepts an `orgId` from the browser. |
| Roles | `channel.read` = manager+, `channel.manage` = admin+ (`src/lib/org/roles.ts`). Viewers/agents cannot even list bots. |
| Queries | Every bot read/write is `where: { id, orgId, deletedAt: null }` (`mustGet`, `live(orgId)`); a bot id from another org is a plain 404. |
| Agent assignment | Only the same org's `assistant` agents (§4), rechecked on write and again at message time. |
| Webhook | Organization comes from the `TelegramBot` row found by the address; secret must match. The body is never trusted for organization or bot. |
| Bot ownership | `telegramBotId` unique across all workspaces; a bot cannot be connected twice or in two workspaces. Legacy take-over only within the same org. |
| Analytics | Raw SQL carries `orgId` in the query itself (`src/lib/telegram/analytics.ts`); bot/agent filters are validated against the org. |
| CRM link | `linkContactToCrm` refuses when the bot's org ≠ the conversation's org. |
| Secrets | Sealed at rest, never returned, never logged (`redactTokens`). |
| Tripwire | `tests/security/route-guards.test.ts` fails the build if a new API route has neither a recognised guard nor an allowlist entry with a reason. |

Tested in `tests/integration/telegram-hardening.test.ts` (role matrix, cross-org access, agent from another org, concurrency, crash recovery, redaction).

## 8. Audit and analytics

- Security stream (`integration.*`): `connected`, `activated`, `disconnected`, `token_replaced`, `agent_assigned`, `updated`.
- Operational stream (`telegram.*`): `conversation.started`, `lead.captured`, `takeover`, `released`, `webhook_failed`, `delivery_failed`.
  Deduplicated with `dedupeKey` where an event could repeat (conversation, lead, 401 per hour, failure per row). Catalogue: `src/lib/audit/catalog.ts`.
- Analytics (`GET analytics`): counted from existing rows only, scoped by org, UTC, range ≤ 366 days, filters bot/agent/status. Each KPI has a written
  definition in `DEFINITIONS`; a ratio with nothing to divide by is `null`, not 0. Nothing is estimated.

## 9. Coexistence with the legacy per-agent Telegram route

`/api/agent-channel/telegram/[key]` and `src/lib/agents/chat.ts` are **unchanged** and still work. The new helpers were *appended* to
`src/lib/agents/telegram.ts` (`getMeFull`, `getWebhookInfo`, `setWebhookKeep`, `deleteWebhookKeep`, `sendMessageFull`); the original functions are untouched.
Studio chats are told apart by the `tg:` prefix on `externalId`. A bot can only have one webhook, so moving a bot from legacy to Studio is an
explicit confirmed step that switches the legacy connection off.

## 10. What is not built or not proven

- Text only. No media, voice, location, contacts or inline keyboards (unsupported messages get a polite fixed reply). Groups/channels are ignored.
- Replies are plain text, one message per reply. No outbound messages that the customer did not trigger (no broadcasts or scheduled follow-ups).
- Retry speed on Vercel is one sweep a day (see §5). Inline processing covers the normal case.
- Verified with fake Telegram + fake agent in tests (64 integration tests) and a **real bot through a tunnel against the local sample database**.
  Not verified: production deployment, real load, and AI-model replies (AI keys were blanked locally, so replies came from the rules engine).
- The wider integration test suite has unrelated flaky tests (each passes alone); the Telegram files are stable.

## 11. Checklist: adding the next channel

1. **Adapter, not agent.** Parse the provider's payload into a slim `{ chatId, userId, text }`; call `handleChatMessage(agent, '<channel>', '<prefix>:<connectionId>:<chatId>', text)`.
   (`channel` is currently typed `'web' | 'telegram'`; widening it touches `chat.ts`, `conversations.ts` and the CRM channel filters.)
2. **Own tables, minimal:** connection (org-owned, sealed credentials, status, health fields), delivery inbox (unique on connection + provider message id), contact.
3. **Connect in three steps** (verify → save pending → activate), never going live without a verified, read-back webhook. Refuse to overwrite foreign webhooks.
4. **Public webhook:** resolve the connection from the address, verify the provider's signature/secret in constant time, cap body size, rate limit,
   store before processing, dedupe on the provider's id, return 2xx always, add an allowlist entry with a reason in `scripts/tenant/route-guards.mjs`.
5. **Process idempotently:** conditional claim, per-chat ordering, store the reply before sending, bounded retries with backoff, permanent vs transient errors, lock expiry, a sweep route.
6. **Agent resolved at message time**, same org only; surface "no active agent" on the connection.
7. **Never trust a browser-supplied org id;** use `requireContentAccessRoute`-style wrapper, add roles to `ACTIONS`, filter every query by `orgId`.
8. **Never expose or log credentials:** `seal`/`open`, a `publicX()` view, a `redact` function for every log/error path.
9. **Reuse the CRM:** lead source label, `staffReply` branch, `takeOver`/`release` audit, contact linking by email/phone only.
10. **Audit and analytics** with written definitions; no estimated numbers.
11. **Tests:** copy the shape of `tests/integration/telegram-*.test.ts` (role matrix, cross-org, duplicate delivery, crash recovery, redaction), use a unique org prefix per file, mock `@/lib/rateLimiter`.
12. **Migrations additive with rollback comments;** verify with `prisma migrate diff` on a throwaway DB; never run Prisma against the production `DATABASE_URL`.

## 12. File map

| Area | Files |
|---|---|
| Schema | `prisma/schema.prisma` (3 models), `prisma/migrations/55_…`, `56_…`, `57_…` |
| Library | `src/lib/telegram/{bots,inbox,crm,analytics,http}.ts`, `src/lib/agents/telegram.ts` (appended exports) |
| Staff API | `src/app/api/client-acquisition/telegram/{bots,bots/verify,bots/[id],bots/[id]/activate,bots/[id]/token,analytics}/route.ts` |
| Public API | `src/app/api/integrations/telegram/webhook/[botId]/route.ts`, `src/app/api/cron/telegram-sweep/route.ts` |
| CRM touchpoints | `src/lib/crm/core/conversations.ts` (`syncChatToCrm`, `staffReply`, `takeOver`, `releaseToAi`, `getConversation`), `src/lib/crm/core/normalize.ts` (`telegram` lead source) |
| Roles / audit / nav | `src/lib/org/roles.ts`, `src/lib/audit/catalog.ts`, `src/lib/appNav.ts` |
| UI | `src/app/client-acquisition/channels/telegram/page.tsx`, `src/components/acq/channels/{TelegramStudio,TelegramAnalytics}.tsx` |
| Tests | `tests/integration/telegram-{studio,crm,analytics,hardening}.test.ts` |
| Local real-bot test | `scripts/local/telegram-test.sh <https tunnel url>` |
