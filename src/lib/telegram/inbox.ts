import type { Prisma, TelegramBot, TelegramUpdate } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { handleChatMessage } from '@/lib/agents/chat';
import { disclosureText, sanitizeConfig, type AssistantConfig } from '@/lib/agents/kinds';
import { sendMessageFull } from '@/lib/agents/telegram';
import { recordAuditSafe } from '@/lib/audit/service';
import { rateLimit } from '@/lib/rateLimiter';
import { openToken, redactTokens, sanitizeBotConfig } from './bots';
import { recordAgentAudit } from '@/lib/audit/service';
import { linkContactToCrm, tgExternalId } from './crm';
import { asksToStart, asksToStop, setMessageOptOut } from '@/lib/crm/automation/messages';

export const MAX_ATTEMPTS = 5;
const LOCK_MS = 2 * 60_000;
const backoff = (attempts: number) => Math.min(30 * 60_000, 30_000 * 2 ** Math.max(0, attempts - 1));

/** What is kept from a Telegram update: just enough to answer. The rest of the payload is dropped. */
export interface Slim { kind: 'text' | 'unsupported'; chatId: string; userId: string; text?: string; messageId?: number; from: { username?: string; firstName?: string; lastName?: string; languageCode?: string } }
type Raw = { update_id?: unknown; message?: { message_id?: number; text?: unknown; chat?: { id?: unknown; type?: string }; from?: { id?: unknown; is_bot?: boolean; username?: string; first_name?: string; last_name?: string; language_code?: string } } };

const idStr = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : null);
const str = (v: unknown, n: number) => (typeof v === 'string' && v ? v.slice(0, n) : undefined);

/** Validates the shape of an update. Returns null for anything that is not a private-chat message from a person (those are acknowledged and ignored). */
export function parseUpdate(raw: unknown): { updateId: string; slim: Slim | null } | null {
  const u = raw as Raw; if (!u || typeof u !== 'object') return null;
  const updateId = idStr(u.update_id); if (!updateId) return null;
  const m = u.message; const chat = idStr(m?.chat?.id); const user = idStr(m?.from?.id);
  if (!m || !chat || !user || m.chat?.type !== 'private' || m.from?.is_bot) return { updateId, slim: null };
  const from = { username: str(m.from?.username, 64), firstName: str(m.from?.first_name, 120), lastName: str(m.from?.last_name, 120), languageCode: str(m.from?.language_code, 12) };
  return { updateId, slim: typeof m.text === 'string' && m.text.trim() ? { kind: 'text', chatId: chat, userId: user, text: m.text.slice(0, 4000), messageId: m.message_id, from } : { kind: 'unsupported', chatId: chat, userId: user, messageId: m.message_id, from } };
}

/** Stores a delivery before anything else happens. A repeat of the same update_id is reported as a duplicate and never stored twice. */
export async function ingest(bot: TelegramBot, p: { updateId: string; slim: Slim | null }): Promise<{ id: string; duplicate: boolean; chatId: string | null }> {
  try {
    const row = await prisma.telegramUpdate.create({ data: { botId: bot.id, updateId: p.updateId, chatId: p.slim?.chatId ?? null, status: p.slim ? 'new' : 'skipped', payload: (p.slim ?? { kind: 'ignored' }) as unknown as Prisma.InputJsonValue, processedAt: p.slim ? null : new Date() } });
    return { id: row.id, duplicate: false, chatId: row.chatId };
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') return { id: '', duplicate: true, chatId: null };
    throw e;
  }
}

const UNSUPPORTED_REPLY = 'I can only read text messages for now. Please type your message.';
const STOP_REPLY = 'Understood. I will not message you unless you write to me first. Send /start any time to talk again, or ask for a person on the team.';

async function upsertContact(bot: TelegramBot, s: Slim) {
  const d = { username: s.from.username ?? null, firstName: s.from.firstName ?? null, lastName: s.from.lastName ?? null, languageCode: s.from.languageCode ?? null, lastSeenAt: new Date(), isBlocked: false };
  await prisma.telegramContact.upsert({ where: { botId_telegramUserId: { botId: bot.id, telegramUserId: s.userId } }, create: { orgId: bot.orgId, botId: bot.id, telegramUserId: s.userId, ...d }, update: d });
}

type Outcome = 'done' | 'retry' | 'skipped' | 'failed' | 'deferred' | 'busy';

/** Claims one delivery and works it. Safe to call from the webhook, the sweep, or both at once: only one caller can claim a row, and an earlier message in the same chat always goes first. */
export async function processUpdate(id: string): Promise<Outcome> {
  const now = new Date();
  const claim = await prisma.telegramUpdate.updateMany({
    where: { id, attempts: { lt: MAX_ATTEMPTS }, OR: [{ status: { in: ['new', 'failed'] }, nextAttemptAt: { lte: now } }, { status: 'processing', lockedAt: { lt: new Date(now.getTime() - LOCK_MS) } }] },
    data: { status: 'processing', lockedAt: now, attempts: { increment: 1 } },
  });
  if (claim.count === 0) return 'busy';
  const row = await prisma.telegramUpdate.findUnique({ where: { id }, include: { bot: true } }) as (TelegramUpdate & { bot: TelegramBot }) | null;
  if (!row) return 'busy';
  const release = (data: Prisma.TelegramUpdateUpdateInput) => prisma.telegramUpdate.update({ where: { id }, data: { lockedAt: null, ...data } });

  if (row.chatId) {
    const earlier = await prisma.telegramUpdate.count({ where: { botId: row.botId, chatId: row.chatId, id: { not: id }, status: { in: ['new', 'processing', 'failed'] }, attempts: { lt: MAX_ATTEMPTS }, OR: [{ receivedAt: { lt: row.receivedAt } }, { receivedAt: row.receivedAt, id: { lt: id } }] } });
    if (earlier > 0) { await release({ status: 'new', attempts: { decrement: 1 } }); return 'deferred'; }
  }
  const bot = row.bot; const slim = row.payload as unknown as Slim; const token = openToken(bot);
  if (bot.deletedAt || bot.status === 'disconnected' || !token) { await release({ status: 'skipped', lastError: 'bot not connected', processedAt: new Date() }); return 'skipped'; }
  // A suspended or closed workspace does not answer. (Usage limits are handled by the agent engine itself.)
  const org = await prisma.organization.findUnique({ where: { id: bot.orgId }, select: { status: true } });
  if (!org || org.status !== 'active') { await release({ status: 'skipped', lastError: 'workspace not active', processedAt: new Date() }); return 'skipped'; }

  try {
    let reply = row.reply;
    if (!reply) {
      await upsertContact(bot, slim);
      if (slim.kind === 'unsupported') reply = UNSUPPORTED_REPLY;
      else {
        // Asking for no automatic messages counts even when no agent is there to answer.
        const said = slim.text ?? '', stop = asksToStop(said);
        if (stop) await setMessageOptOut('telegram', bot.orgId, bot.id, slim.userId, true);
        else if (asksToStart(said)) await setMessageOptOut('telegram', bot.orgId, bot.id, slim.userId, false);
        const agent = bot.assignedAgentId ? await prisma.customAgent.findFirst({ where: { id: bot.assignedAgentId, orgId: bot.orgId, kind: 'assistant', status: 'active' } }) : null;
        if (!agent) {
          // The customer gets no answer, so the owner must be able to see why: the bot shows "no active agent" until one is chosen.
          await prisma.telegramBot.update({ where: { id: bot.id }, data: { lastErrorAt: new Date(), lastErrorCode: 'no_active_agent' } });
          await release({ status: 'skipped', lastError: 'no active agent assigned', processedAt: new Date() }); return 'skipped';
        }
        const cfg = sanitizeConfig('assistant', agent.config) as AssistantConfig; const text = slim.text ?? '';
        if (/^\/start\b/i.test(text)) { const w = sanitizeBotConfig(bot.config).welcomeMessage; reply = `${w || cfg.greeting}\n\n${disclosureText(cfg)}${cfg.privacyUrl ? ` Privacy: ${cfg.privacyUrl}` : ''}`; }
        else if (stop) reply = STOP_REPLY;
        else if (!rateLimit(`tgs:${bot.id}:${slim.chatId}`, { maxRequests: 20, windowMs: 60_000 }).ok) { await release({ status: 'skipped', lastError: 'rate limited', processedAt: new Date() }); return 'skipped'; }
        else {
          const ext = tgExternalId(bot.id, slim.chatId);
          const key = { agentId_channel_externalId: { agentId: agent.id, channel: 'telegram', externalId: ext } };
          const existed = !!(await prisma.customAgentChat.findUnique({ where: key, select: { id: true } }));
          reply = (await handleChatMessage(agent, 'telegram', ext, text)).reply;
          const chat = await prisma.customAgentChat.findUnique({ where: key, select: { id: true } });
          if (chat && !existed) await recordAgentAudit(prisma, agent, { action: 'telegram.conversation.started', targetType: 'telegram_bot', targetId: bot.id, targetName: bot.name, description: `New Telegram conversation on @${bot.username ?? bot.name}`, dedupeKey: `tgconv:${chat.id}` });
          if (chat) await linkContactToCrm(bot.id, slim.chatId, chat.id);
        }
      }
      // Kept before sending, so a retry after a failed send repeats only the send and never asks the agent again.
      await prisma.telegramUpdate.update({ where: { id }, data: { reply } });
    }
    const sent = await sendMessageFull(token, slim.chatId, reply);
    if (sent.ok) { await release({ status: 'done', lastError: null, processedAt: new Date() }); await prisma.telegramBot.update({ where: { id: bot.id }, data: { lastMessageAt: new Date(), ...(bot.status === 'error' ? { status: 'active', lastErrorAt: null, lastErrorCode: null } : bot.lastErrorCode === 'no_active_agent' ? { lastErrorAt: null, lastErrorCode: null } : {}) } }); return 'done'; }
    return await sendFailed(row, bot, sent.error_code ?? 0, sent.description ?? 'send failed', sent.parameters?.retry_after);
  } catch (e) {
    return fail(row, bot, redactTokens(e instanceof Error ? e.message : 'error'), 'exception');
  }
}

async function sendFailed(row: TelegramUpdate, bot: TelegramBot, code: number, desc: string, retryAfter?: number): Promise<Outcome> {
  if (code === 403) { // the person blocked the bot: permanent, not a bot fault
    await prisma.telegramContact.updateMany({ where: { botId: bot.id, telegramUserId: (row.payload as unknown as Slim).userId }, data: { isBlocked: true } });
    await prisma.telegramUpdate.update({ where: { id: row.id }, data: { status: 'skipped', lockedAt: null, lastError: 'blocked by user', processedAt: new Date() } }); return 'skipped';
  }
  if (code === 401) { // the token was revoked
    await prisma.telegramBot.update({ where: { id: bot.id }, data: { status: 'error', lastErrorAt: new Date(), lastErrorCode: 'token_revoked' } });
    await recordAuditSafe(prisma, { orgId: bot.orgId, actorType: 'system', action: 'telegram.delivery_failed', targetType: 'telegram_bot', targetId: bot.id, targetName: bot.name, outcome: 'failure', meta: { code: 401 }, dedupeKey: `tg401:${bot.id}:${new Date().toISOString().slice(0, 13)}` });
    await prisma.telegramUpdate.update({ where: { id: row.id }, data: { status: 'failed', lockedAt: null, attempts: MAX_ATTEMPTS, lastError: 'token revoked' } }); return 'failed';
  }
  if (code === 400 || code === 404) { await prisma.telegramUpdate.update({ where: { id: row.id }, data: { status: 'failed', lockedAt: null, attempts: MAX_ATTEMPTS, lastError: redactTokens(`Telegram: ${desc}`).slice(0, 300) } }); return 'failed'; }
  return fail(row, bot, `Telegram ${code}: ${desc}`, `tg_${code}`, code === 429 && retryAfter ? retryAfter * 1000 : undefined);
}

async function fail(row: TelegramUpdate, bot: TelegramBot, message: string, code: string, waitMs?: number): Promise<Outcome> {
  const last = row.attempts >= MAX_ATTEMPTS;
  await prisma.telegramUpdate.update({ where: { id: row.id }, data: { status: 'failed', lockedAt: null, lastError: redactTokens(message).slice(0, 300), nextAttemptAt: new Date(Date.now() + (waitMs ?? backoff(row.attempts))) } });
  if (last) {
    await prisma.telegramBot.update({ where: { id: bot.id }, data: { lastErrorAt: new Date(), lastErrorCode: code.slice(0, 40) } });
    await recordAuditSafe(prisma, { orgId: bot.orgId, actorType: 'system', action: 'telegram.delivery_failed', targetType: 'telegram_bot', targetId: bot.id, targetName: bot.name, outcome: 'failure', meta: { code }, dedupeKey: `tgfail:${row.id}` });
    return 'failed';
  }
  return 'retry';
}

/** Works through one chat's waiting messages, oldest first, within a time budget. Used right after a webhook delivery. */
export async function drainChat(botId: string, chatId: string, budgetMs = 22_000): Promise<number> {
  const end = Date.now() + budgetMs; let done = 0;
  while (Date.now() < end) {
    const next = await prisma.telegramUpdate.findFirst({ where: { botId, chatId, status: { in: ['new', 'failed'] }, attempts: { lt: MAX_ATTEMPTS }, nextAttemptAt: { lte: new Date() } }, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }], select: { id: true } });
    if (!next) break;
    const r = await processUpdate(next.id); if (r === 'done' || r === 'skipped') done++; else break;
  }
  return done;
}

/** The sweep: picks up anything a webhook could not finish (a crash, a Telegram outage, a rate limit) and retries it on its backoff. */
export async function sweep(budgetMs = 45_000): Promise<{ processed: number; waiting: number }> {
  const end = Date.now() + budgetMs; let processed = 0;
  const due = await prisma.telegramUpdate.findMany({ where: { OR: [{ status: { in: ['new', 'failed'] }, attempts: { lt: MAX_ATTEMPTS }, nextAttemptAt: { lte: new Date() } }, { status: 'processing', lockedAt: { lt: new Date(Date.now() - LOCK_MS) } }] }, orderBy: [{ receivedAt: 'asc' }], take: 100, select: { id: true } });
  for (const d of due) { if (Date.now() > end) break; const r = await processUpdate(d.id); if (r === 'done' || r === 'skipped') processed++; }
  await scrubOld().catch(() => 0);
  return { processed, waiting: await prisma.telegramUpdate.count({ where: { status: { in: ['new', 'failed', 'processing'] }, attempts: { lt: MAX_ATTEMPTS } } }) };
}

/** Customer text does not need to sit in the inbox forever. After 30 days a finished delivery keeps its row (analytics count rows) but loses the message, the name and the reply text. */
export const RETAIN_DAYS = 30;
export async function scrubOld(now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - RETAIN_DAYS * 86_400_000);
  const r = await prisma.telegramUpdate.updateMany({ where: { receivedAt: { lt: before }, OR: [{ status: { in: ['done', 'skipped'] } }, { status: 'failed', attempts: { gte: MAX_ATTEMPTS } }], AND: [{ OR: [{ reply: null }, { reply: { not: '' } }] }] }, data: { payload: { kind: 'scrubbed', scrubbed: true }, reply: '', lockedAt: null } });
  return r.count;
}
