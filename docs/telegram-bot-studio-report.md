# Telegram Bot Studio: delivery report (local build, 2026-12-23)

Status key: **Implemented** (code exists) · **Tested locally** (automated tests on a disposable MySQL with Telegram and the AI faked) · **Needs Telegram** (cannot be proven without a real bot and a public https address) · **Needs approval** (production step) · **Not implemented**.

Nothing here is committed, pushed, deployed or applied to production.

## 1. Architecture findings
- Before this work, Telegram was one bot token per `assistant` agent (sealed in `CustomAgent.secret`), webhook `/api/agent-channel/telegram/[key]`, chats in `CustomAgentChat`, mirrored to `CrmConversation`. Processing was synchronous with no update-id dedupe. **That route and connect flow are unchanged.**
- Studio adds an organization-level bot registry in front of the same agent engine (`handleChatMessage`), the same transcript store and the same CRM inbox. No second engine, inbox, CRM, appointment engine or role system.

## 2. Database (migrations 55, 56, 57 — additive, none applied to production)
| Migration | Change | Rollback |
|---|---|---|
| 55_telegram_bot_studio | tables `TelegramBot`, `TelegramUpdate` (webhook inbox), `TelegramContact` | drop the three tables (reverse order) |
| 56_telegram_contact_crm_link | `TelegramContact.crmContactId` + index | drop index, drop column |
| 57_telegram_update_range_index | index `TelegramUpdate(botId, receivedAt)` | drop index |

Verified: applying 55–57 to a database built from the schema without those tables gives **no drift** against `schema.prisma` (`prisma migrate diff` empty), and the rollback statements run cleanly leaving every other table untouched. Tokens and webhook secrets are AES-256-GCM sealed (existing `lib/integrations/crypto`, key from `NEXTAUTH_SECRET`).

## 3. Routes
- `GET/POST /api/client-acquisition/telegram/bots`, `POST …/bots/verify`, `GET/PATCH/DELETE …/bots/[id]`, `POST …/bots/[id]/activate` (also repair), `POST …/bots/[id]/token`, `GET …/telegram/analytics`.
- `POST /api/integrations/telegram/webhook/[botId]` (public by design; secret-token checked).
- `GET /api/cron/telegram-sweep` (daily 03:20; retries unfinished deliveries and scrubs old message text).
- Changed existing: `agents/[id]` DELETE detaches the agent's bots first; CRM conversations code (Telegram reply routing, lead source, label, details); conversations page and leads page read `?channel/status/source`.

## 4. Pages
`/client-acquisition/channels/telegram` (Bots, Analytics tabs); sidebar group "Channels & Integrations"; Telegram details on the CRM conversation page. **Not built:** Overview, Conversations (links to the CRM inbox instead) and Settings tabs.

## 5. Webhook
Looks the bot up on the server from the address, checks `X-Telegram-Bot-Api-Secret-Token` in constant time, enforces a 64 KB limit, rate limit and shape check, stores the delivery (unique per bot + `update_id`), then answers it inline within the request and always returns 200 once stored. Unfinished work stays in the inbox for the sweep. **Deviation from the spec:** not a background queue, because the app is on Next 14 (no `after()`) and every cron is daily. A slow AI reply therefore holds the request up to the 30 s limit.
Retries: bounded (5 attempts), exponential backoff, Telegram `retry_after` honoured, 403 (blocked) and 400/404 permanent, 401 marks the bot "needs attention". A retry after a failed send resends the saved reply and never asks the agent again. A crashed worker's lock expires after 2 minutes.

## 6. Agent, inbox, CRM
Only active `assistant` agents of the same organization can be assigned (server-checked). Chats are keyed `tg:<botId>:<chatId>` (one conversation per person per bot; staff replies always leave through that bot). Lead source `telegram`; one contact and lead per person; the CRM's own email/phone matching decides identity, never names or usernames. Takeover, release, assignment and resolve are the existing CRM mechanisms.

## 7. Analytics and activity
All metrics are counted from real rows and defined on screen (`lib/telegram/analytics.ts`). Events: bot connected/activated/disconnected/token replaced/agent assigned/updated (security stream), new conversation, lead captured, takeover, release, webhook failure, delivery failure (activity stream). No tokens or secrets in any event.

## 8. Security and permissions
`channel.read` = manager and up; `channel.manage` = admin and up (existing role system). Every route is tested against every role, signed-out, and another workspace. Tokens never leave the server; token-shaped text is redacted from stored errors and logs. Message text and names are scrubbed from the inbox after 30 days (rows stay so counts stay correct). Suspended/closed workspaces do not answer. Deleting an agent detaches its bots and flags them.

## 9. Tests run (all local)
Unit 2,215 pass. Telegram integration: studio 17, CRM 13, analytics 11, hardening 23 = 64 pass. Load check: 120 deliveries from 40 chats answered exactly once in about 0.6 s (fake Telegram and agent, so it measures our code only). The full integration suite is flaky and this is **not caused by the Telegram tests**: with all four Telegram files excluded, repeated runs still fail one or two unrelated tests at random (`crm-gcal`, `content-lifecycle`; earlier also `agents` queue tests and `studio-embed-endpoints`), and each passes when run alone. (One real mistake of mine was found and fixed on the way: my CRM test used the organization prefix `tc-`, which another suite also uses; all Telegram tests now use unique prefixes `tgs-`, `tgc-`, `tga-`, `tgh-`.)

## 10. Existing functionality
Legacy per-agent Telegram route, website chat and WhatsApp code untouched (diff-checked) and their tests pass. An older Telegram chat keeps its own lead source and token (tested). Moving a bot from the old connection to Studio asks for confirmation, only works when the old agent is in the same workspace, and starts **new** conversations (history stays on the old agent).

## 11. Outstanding
- Not implemented: Overview/Conversations/Settings tabs; per-message delivery status in the transcript; which-agent-wrote-each-message history; media, voice, location, inline keyboards (Phase 2 message types: unsupported messages get a polite "text only" reply); follow-up sending over Telegram and Telegram-specific consent; weekly/monthly analytics rollups.
- Timing: the webhook answers inline (see 5).
- The in-memory rate limiter is per server instance (best effort).
- Billing/usage: Telegram replies use the same per-owner AI allowance as website chat. No new billing was added.

## 12. Manual steps with Telegram (Needs Telegram)
1. Create a bot with @BotFather (`/newbot`), copy the token.
2. A public https address is required. For local testing, run a tunnel and set `TELEGRAM_WEBHOOK_BASE=https://<tunnel>`.
3. Connect the token, assign an **active** chat agent, Activate, then message the bot.

## 13. Testing locally
`sh scripts/local/dev.sh` is hard-wired to port 3000. To run beside another dev server: set `DATABASE_URL=mysql://root@127.0.0.1:3399/runvax_local`, `NEXT_DIST_DIR=.next-local` and `npx next dev -p 3001` (never run it against `.env`'s DATABASE_URL, which is production). Automated: `TEST_DATABASE_URL=mysql://root@127.0.0.1:3399/<disposable> npx vitest run -c vitest.integration.config.mts tests/integration/telegram-*.test.ts`.

## 14. Production approval checklist (Needs approval)
1. Review and commit. 2. Back up, then apply migrations 55, 56, 57 (in order). 3. Deploy; add the new cron to Vercel (it is in `vercel.json`). 4. Optional read-only check of existing Telegram users before moving anyone: `SELECT id, orgId, name FROM CustomAgent WHERE kind='assistant' AND JSON_EXTRACT(config,'$.channels.telegram') = true;` 5. Connect one real bot and exercise it before announcing.
