import crypto from 'node:crypto';
import type { TelegramBot } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { open as openSealed, seal } from '@/lib/integrations/crypto';
import { recordAuditSafe } from '@/lib/audit/service';
import { deleteWebhookKeep, getMeFull, getWebhookInfo, setWebhookKeep, validToken } from '@/lib/agents/telegram';
import { getAppUrl } from '@/lib/url';

/** A failure with a status and a plain sentence the page can show as it is. */
export class TgError extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }

export interface BotConfig { description: string; welcomeMessage: string }
export const cleanText = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/<[^>]*>/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, n) : '');
export const sanitizeBotConfig = (raw: unknown): BotConfig => {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { description: cleanText(r.description, 300), welcomeMessage: cleanText(r.welcomeMessage, 600) };
};

/** A bot token must never reach a log, an error row or a response: anything shaped like one is replaced. */
export const redactTokens = (s: string) => s.replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,50}\b/g, '[token]');

export const LEGACY_PATH = '/api/agent-channel/telegram/';
export const webhookUrl = (botId: string) => `${(process.env.TELEGRAM_WEBHOOK_BASE || getAppUrl()).replace(/\/$/, '')}/api/integrations/telegram/webhook/${botId}`;
const publicHttps = (botId: string) => webhookUrl(botId).startsWith('https://');

export const sealToken = (t: string) => seal(t);
export const openToken = (b: Pick<TelegramBot, 'sealedToken'>): string | null => { const v = openSealed<string>(b.sealedToken); return typeof v === 'string' ? v : null; };
export const secretMatches = (b: Pick<TelegramBot, 'webhookSecret'>, given: string): boolean => {
  const want = openSealed<string>(b.webhookSecret); if (typeof want !== 'string' || !given) return false;
  const h = (s: string) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(h(want), h(given));
};

/** What the browser may see about a bot. Never the token or the webhook secret. */
export function publicBot(b: TelegramBot, agentName?: string | null) {
  return {
    id: b.id, name: b.name, username: b.username, firstName: b.firstName, status: b.status, webhookStatus: b.webhookStatus,
    assignedAgentId: b.assignedAgentId, assignedAgentName: agentName ?? null, config: sanitizeBotConfig(b.config),
    tokenHint: b.telegramBotId ? `${b.telegramBotId}:••••••••` : null, connectedAt: b.connectedAt, activatedAt: b.activatedAt,
    lastWebhookAt: b.lastWebhookAt, lastMessageAt: b.lastMessageAt, lastErrorAt: b.lastErrorAt, lastErrorCode: b.lastErrorCode,
  };
}

const live = (orgId: string) => ({ orgId, deletedAt: null });
async function mustGet(orgId: string, id: string): Promise<TelegramBot> {
  const b = await prisma.telegramBot.findFirst({ where: { id, ...live(orgId) } });
  if (!b) throw new TgError(404, 'Bot not found.');
  return b;
}
const audit = (orgId: string, userId: string, action: string, b: Pick<TelegramBot, 'id' | 'name'>, meta?: Record<string, unknown>) =>
  recordAuditSafe(prisma, { orgId, actorType: 'user', actorId: userId, action, targetType: 'telegram_bot', targetId: b.id, targetName: b.name, meta });

/** The organization's chat agents a bot can be assigned to. Personal agents and other organizations' agents are never listed. */
export async function listAssignableAgents(orgId: string) {
  return prisma.customAgent.findMany({ where: { orgId, kind: 'assistant' }, select: { id: true, name: true, status: true }, orderBy: { createdAt: 'desc' } });
}
async function assignable(orgId: string, agentId: string) {
  const a = await prisma.customAgent.findFirst({ where: { id: agentId, orgId, kind: 'assistant' }, select: { id: true, name: true, status: true } });
  if (!a) throw new TgError(400, 'Choose one of this organization’s chat agents.');
  return a;
}

export async function listBots(orgId: string) {
  const bots = await prisma.telegramBot.findMany({ where: live(orgId), orderBy: { createdAt: 'desc' } });
  // What is waiting or stuck for each bot, so a problem is visible without opening the logs.
  const q = bots.length ? await prisma.telegramUpdate.groupBy({ by: ['botId', 'status'], where: { botId: { in: bots.map((b) => b.id) }, status: { in: ['new', 'processing', 'failed'] } }, _count: { _all: true } }) : [];
  const queue = (id: string) => ({ waiting: q.filter((r) => r.botId === id && r.status !== 'failed').reduce((s, r) => s + r._count._all, 0), failed: q.filter((r) => r.botId === id && r.status === 'failed').reduce((s, r) => s + r._count._all, 0) });
  const ids = bots.map((b) => b.assignedAgentId).filter((x): x is string => !!x);
  const agents = ids.length ? await prisma.customAgent.findMany({ where: { id: { in: ids }, orgId }, select: { id: true, name: true } }) : [];
  const name = new Map(agents.map((a) => [a.id, a.name]));
  return bots.map((b) => ({ ...publicBot(b, b.assignedAgentId ? name.get(b.assignedAgentId) : null), queue: queue(b.id) }));
}

/** Is this bot already live on the old per-agent connection (its webhook points at an agent), and which agent of this organization holds it? */
async function legacyOwner(orgId: string, username: string | null, webhook: string | undefined) {
  const onLegacy = !!webhook && webhook.includes(LEGACY_PATH);
  const agent = username ? await prisma.customAgent.findFirst({ where: { orgId, kind: 'assistant', config: { path: '$.channels.telegramBot', equals: username } }, select: { id: true, name: true } }) : null;
  return { onLegacy, agent };
}

/** Step 2 of the guide: check a token with Telegram and say who it belongs to. Nothing is saved. */
export async function verifyToken(orgId: string, token: unknown) {
  const t = typeof token === 'string' ? token.trim() : '';
  if (!validToken(t)) throw new TgError(400, 'That does not look like a bot token. It looks like 123456789:ABC… and BotFather gives it to you.');
  const me = await getMeFull(t);
  if (!me.ok || !me.result) throw new TgError(400, me.error_code === 401 ? 'Telegram did not accept that token. It may be wrong or revoked: check it with @BotFather.' : 'Could not check the token with Telegram. Try again in a moment.');
  if (!me.result.is_bot) throw new TgError(400, 'That token does not belong to a bot.');
  const tgId = String(me.result.id);
  const taken = await prisma.telegramBot.findFirst({ where: { telegramBotId: tgId, deletedAt: null }, select: { orgId: true } });
  if (taken) throw new TgError(409, taken.orgId === orgId ? 'This bot is already connected in your workspace.' : 'This bot is already connected to another workspace. A bot can belong to one workspace at a time.', 'ALREADY_CONNECTED');
  const info = await getWebhookInfo(t);
  const legacy = await legacyOwner(orgId, me.result.username ?? null, info.result?.url);
  return { telegramBotId: tgId, username: me.result.username ?? null, firstName: me.result.first_name, canJoinGroups: !!me.result.can_join_groups, legacy: { inUse: legacy.onLegacy, agentName: legacy.agent?.name ?? null } };
}

/** Saves a verified bot as "pending". The webhook is only registered on activation. */
export async function connectBot(orgId: string, userId: string, input: { token?: unknown; name?: unknown; assignedAgentId?: unknown; config?: unknown }) {
  const v = await verifyToken(orgId, input.token);
  const agentId = typeof input.assignedAgentId === 'string' && input.assignedAgentId ? (await assignable(orgId, input.assignedAgentId)).id : null;
  try {
    const b = await prisma.telegramBot.create({ data: {
      orgId, name: cleanText(input.name, 120) || v.firstName || v.username || 'Telegram bot', telegramBotId: v.telegramBotId, username: v.username, firstName: v.firstName.slice(0, 120),
      sealedToken: sealToken((input.token as string).trim()), assignedAgentId: agentId, config: sanitizeBotConfig(input.config) as object, connectedById: userId, status: 'pending',
    } });
    await audit(orgId, userId, 'integration.telegram.connected', b, { username: v.username, assignedAgentId: agentId });
    return { bot: publicBot(b), legacy: v.legacy };
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw new TgError(409, 'This bot is already connected.', 'ALREADY_CONNECTED');
    throw e;
  }
}

export async function updateBot(orgId: string, userId: string, id: string, patch: { name?: unknown; assignedAgentId?: unknown; config?: unknown }) {
  const b = await mustGet(orgId, id); const data: Record<string, unknown> = {}; let agentChanged = false;
  if (patch.name !== undefined) { const n = cleanText(patch.name, 120); if (!n) throw new TgError(400, 'Give the bot a name.'); data.name = n; }
  if (patch.config !== undefined) data.config = { ...sanitizeBotConfig(b.config), ...sanitizeBotConfig(patch.config) };
  if (patch.assignedAgentId !== undefined) {
    const next = patch.assignedAgentId ? (await assignable(orgId, String(patch.assignedAgentId))).id : null;
    if (next !== b.assignedAgentId) { agentChanged = true; data.assignedAgentId = next; if (next && (b.lastErrorCode === 'agent_deleted' || b.lastErrorCode === 'no_active_agent')) { data.lastErrorCode = null; data.lastErrorAt = null; } if (!next && b.status === 'active') throw new TgError(400, 'An active bot needs an agent. Disconnect it instead, or choose another agent.'); }
  }
  const u = await prisma.telegramBot.update({ where: { id: b.id }, data });
  await audit(orgId, userId, agentChanged ? 'integration.telegram.agent_assigned' : 'integration.telegram.updated', u, agentChanged ? { from: b.assignedAgentId, to: u.assignedAgentId } : undefined);
  return publicBot(u);
}

/** Registers the webhook and checks with Telegram that it took. The bot is "active" only when both worked. Also repairs a broken one. */
export async function activateBot(orgId: string, userId: string, id: string, opts: { takeOverLegacy?: boolean } = {}) {
  const b = await mustGet(orgId, id); const token = openToken(b);
  if (!token) throw new TgError(409, 'This bot has no token. Connect it again.');
  if (!b.assignedAgentId) throw new TgError(400, 'Choose which agent answers on this bot first.');
  const agent = await assignable(orgId, b.assignedAgentId);
  if (agent.status !== 'active') throw new TgError(400, `“${agent.name}” is not active yet. Activate the agent first, then the bot.`);
  if (!publicHttps(b.id)) throw new TgError(400, 'Telegram only talks to public https addresses. Activate from your live RUNVAX, or set TELEGRAM_WEBHOOK_BASE to a public https tunnel when testing.');
  const info = await getWebhookInfo(token);
  const ours = info.result?.url === webhookUrl(b.id);
  if (info.ok && info.result?.url?.includes(LEGACY_PATH)) {
    const owner = await legacyOwner(orgId, b.username, info.result.url);
    if (!opts.takeOverLegacy) throw new TgError(409, `This bot already answers through the agent connection${owner.agent ? ` of “${owner.agent.name}”` : ''}. Moving it here switches that connection off. Confirm to move it.`, 'LEGACY_IN_USE');
    if (!owner.agent) throw new TgError(409, 'This bot’s webhook belongs to an agent connection that is not in this workspace, so it will not be moved. Disconnect it from that agent first.', 'LEGACY_UNVERIFIED');
  } else if (info.ok && info.result?.url && !ours) {
    throw new TgError(409, 'This bot already has a webhook set somewhere else. Remove it (or disconnect the other tool) before activating here.', 'WEBHOOK_ELSEWHERE');
  }
  const secret = crypto.randomBytes(24).toString('base64url');
  const set = await setWebhookKeep(token, webhookUrl(b.id), secret);
  const fail = async (code: string, msg: string) => { await prisma.telegramBot.update({ where: { id: b.id }, data: { status: 'error', webhookStatus: 'failed', lastErrorAt: new Date(), lastErrorCode: code } }); await recordAuditSafe(prisma, { orgId, actorType: 'system', action: 'telegram.webhook_failed', targetType: 'telegram_bot', targetId: b.id, targetName: b.name, outcome: 'failure', meta: { code } }); throw new TgError(502, msg, code); };
  if (!set.ok) return fail(`tg_${set.error_code ?? 0}`, set.description || 'Telegram refused to set the webhook.');
  const check = await getWebhookInfo(token);
  if (!check.ok || check.result?.url !== webhookUrl(b.id)) return fail('verify_failed', 'Telegram accepted the webhook but did not report it back. Try again.');
  // Only now is the old connection switched off (same organization, verified above): two connections to one bot cannot both receive messages.
  if (opts.takeOverLegacy && info.result?.url?.includes(LEGACY_PATH)) {
    const owner = await legacyOwner(orgId, b.username, info.result.url);
    if (owner.agent) { const a = await prisma.customAgent.findUnique({ where: { id: owner.agent.id } }); const cfg = (a?.config ?? {}) as { channels?: Record<string, unknown> };
      if (a) await prisma.customAgent.update({ where: { id: a.id }, data: { config: { ...cfg, channels: { ...(cfg.channels ?? {}), telegram: false } } as object } }); }
  }
  const u = await prisma.telegramBot.update({ where: { id: b.id }, data: { webhookSecret: seal(secret), status: 'active', webhookStatus: 'set', activatedAt: b.activatedAt ?? new Date(), lastErrorAt: null, lastErrorCode: null } });
  await audit(orgId, userId, 'integration.telegram.activated', u, { movedFromAgentConnection: !!opts.takeOverLegacy });
  return publicBot(u);
}

/** What Telegram says about the webhook right now. Never exposes the secret or the full address. */
export async function botHealth(orgId: string, id: string) {
  const b = await mustGet(orgId, id); const token = openToken(b);
  if (!token) return { reachable: false, message: 'No token stored.' };
  const r = await getWebhookInfo(token);
  if (!r.ok || !r.result) return { reachable: false, message: r.error_code === 401 ? 'Telegram rejected the token. It was probably revoked: replace it.' : 'Could not reach Telegram.', tokenRevoked: r.error_code === 401 };
  const i = r.result;
  return { reachable: true, webhookSet: i.url === webhookUrl(b.id), pending: i.pending_update_count, lastErrorAt: i.last_error_date ? new Date(i.last_error_date * 1000).toISOString() : null, lastErrorMessage: i.last_error_message?.slice(0, 200) ?? null };
}

export async function replaceToken(orgId: string, userId: string, id: string, token: unknown) {
  const b = await mustGet(orgId, id); const t = typeof token === 'string' ? token.trim() : '';
  if (!validToken(t)) throw new TgError(400, 'That does not look like a bot token.');
  const me = await getMeFull(t);
  if (!me.ok || !me.result) throw new TgError(400, 'Telegram did not accept that token.');
  if (String(me.result.id) !== b.telegramBotId) throw new TgError(400, 'That token belongs to a different bot. To use another bot, connect it separately.');
  const u = await prisma.telegramBot.update({ where: { id: b.id }, data: { sealedToken: sealToken(t), ...(b.status === 'error' ? { status: 'pending' } : {}) } });
  await audit(orgId, userId, 'integration.telegram.token_replaced', u);
  return b.status === 'active' || b.status === 'error' ? activateBot(orgId, userId, id) : publicBot(u);
}

/** Removes the webhook, wipes the token and secret, and frees the bot for another connection. Conversations and history stay. */
export async function disconnectBot(orgId: string, userId: string, id: string) {
  const b = await mustGet(orgId, id); const token = openToken(b);
  if (token && b.webhookStatus === 'set') { const info = await getWebhookInfo(token); if (!info.ok || info.result?.url === webhookUrl(b.id)) await deleteWebhookKeep(token); }
  const u = await prisma.telegramBot.update({ where: { id: b.id }, data: { sealedToken: null, webhookSecret: null, telegramBotId: null, status: 'disconnected', webhookStatus: 'none', deletedAt: new Date() } });
  await prisma.telegramUpdate.updateMany({ where: { botId: b.id, status: { in: ['new', 'failed', 'processing'] } }, data: { status: 'skipped', lastError: 'bot disconnected' } });
  await audit(orgId, userId, 'integration.telegram.disconnected', u);
  return { ok: true };
}

/** When an agent is deleted, the bots that answered through it stop pointing at it and say so. Their webhook stays, so nothing is lost: messages wait unanswered until an agent is chosen. */
export async function detachBotsFromAgent(orgId: string | null, agentId: string): Promise<number> {
  if (!orgId) return 0;
  const r = await prisma.telegramBot.updateMany({ where: { orgId, assignedAgentId: agentId, deletedAt: null }, data: { assignedAgentId: null, lastErrorAt: new Date(), lastErrorCode: 'agent_deleted' } });
  return r.count;
}
