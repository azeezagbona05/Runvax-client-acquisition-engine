import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { TgError } from './bots';

/**
 * Telegram analytics. Every number is counted from rows this organization already has (webhook deliveries, Telegram contacts, conversations, leads,
 * appointments) and is scoped to the organization in the query itself. Nothing is estimated; a ratio with nothing to divide by is null, not 0.
 * Time is UTC. The range is at most one year.
 */
export const DEFINITIONS: Record<string, string> = {
  bots: 'Telegram bots connected to this workspace (not disconnected). Active ones have a working webhook.',
  users: 'People who have written to a bot. A person is counted once per bot, by their Telegram id. New = first message in the range; returning = first wrote before the range and wrote again inside it.',
  conversations: 'Conversations that started in the range. One person writing many messages is one conversation; the same person on two bots is two.',
  inbound: 'Messages people sent to your bots in the range (text, and other types the bot could only decline). Group chats and bots are ignored.',
  replies: 'Replies the bot delivered to Telegram (agent answers, /start and /stop replies, and notices). Staff replies are counted as “conversations with a staff reply”.',
  failed: 'Messages whose reply could not be delivered or produced after all retries.',
  latency: 'Seconds from receiving a message to delivering the reply. Includes any retry waits, so a slow Telegram outage shows up here.',
  humanHandled: 'Conversations that started in the range where a team member took over or replied.',
  handoffs: 'Conversations that started in the range where the customer asked for a person (or a rule asked for one).',
  needsPerson: 'Right now: open conversations where the customer asked for a person and nobody has taken over. Not limited to the date range.',
  awaitingStaff: 'Right now: open conversations a person has taken over where the customer wrote last. Not limited to the date range.',
  leads: 'Leads created in the range from Telegram conversations. A lead is one per person, however many messages they send. A lead is not a customer.',
  qualified: 'Of those leads, the ones now marked qualified or converted.',
  converted: 'Of those leads, the ones now marked converted. Only as accurate as your team keeps the lead status.',
  appointmentsRequested: 'Appointments created from Telegram conversations in the range that are waiting for confirmation. A request is not a booking.',
  appointmentsConfirmed: 'Appointments created from Telegram conversations in the range that are confirmed or completed.',
  messagesPerConversation: 'Inbound messages divided by conversations that started in the range (null when there are none).',
};

export interface Filters { from: Date; to: Date; botId?: string; agentId?: string; status?: 'open' | 'resolved' }
const DAY = 86_400_000;
const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const ratio = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) / 100 : null);

export async function parseFilters(orgId: string, q: URLSearchParams): Promise<Filters> {
  const day = (s: string | null) => { const d = s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00.000Z`) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  let to = day(q.get('to')); to = to ? new Date(to.getTime() + DAY) : new Date(today.getTime() + DAY); // the end day is included
  let from = day(q.get('from')) ?? new Date(to.getTime() - 30 * DAY);
  if (from >= to) throw new TgError(400, 'The start date must be before the end date.');
  if (to.getTime() - from.getTime() > 366 * DAY) throw new TgError(400, 'Choose a range of one year or less.');
  const f: Filters = { from, to };
  const botId = q.get('botId'); if (botId) { if (!(await prisma.telegramBot.findFirst({ where: { id: botId, orgId }, select: { id: true } }))) throw new TgError(404, 'Bot not found.'); f.botId = botId; }
  const agentId = q.get('agentId'); if (agentId) { if (!(await prisma.customAgent.findFirst({ where: { id: agentId, orgId, kind: 'assistant' }, select: { id: true } }))) throw new TgError(404, 'Agent not found.'); f.agentId = agentId; }
  const status = q.get('status'); if (status === 'open' || status === 'resolved') f.status = status; else if (status) throw new TgError(400, 'Status must be open or resolved.');
  return f;
}

export async function telegramAnalytics(orgId: string, f: Filters) {
  const like = f.botId ? `tg:${f.botId}:%` : 'tg:%';
  const convW = Prisma.sql`c.orgId = ${orgId} AND c.channel = 'telegram' AND ch.externalId LIKE ${like}${f.agentId ? Prisma.sql` AND c.agentId = ${f.agentId}` : Prisma.empty}${f.status ? Prisma.sql` AND c.status = ${f.status}` : Prisma.empty}`;
  const updW = Prisma.sql`b.orgId = ${orgId} AND u.chatId IS NOT NULL AND u.receivedAt >= ${f.from} AND u.receivedAt < ${f.to}${f.botId ? Prisma.sql` AND u.botId = ${f.botId}` : Prisma.empty}${f.agentId ? Prisma.sql` AND b.assignedAgentId = ${f.agentId}` : Prisma.empty}`;
  const conW = Prisma.sql`ct.orgId = ${orgId}${f.botId ? Prisma.sql` AND ct.botId = ${f.botId}` : Prisma.empty}${f.agentId ? Prisma.sql` AND ct.botId IN (SELECT id FROM TelegramBot WHERE orgId = ${orgId} AND assignedAgentId = ${f.agentId})` : Prisma.empty}`;
  const created = Prisma.sql`c.createdAt >= ${f.from} AND c.createdAt < ${f.to}`;

  const [bots, conv, snap, upd, lat, users, leads, appts, dailyConv, dailyIn, byBotUpd, byBotConv] = await Promise.all([
    prisma.telegramBot.findMany({ where: { orgId, deletedAt: null }, select: { id: true, name: true, username: true, status: true, assignedAgentId: true } }),
    prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT COUNT(*) total, COALESCE(SUM(c.takeoverBy IS NOT NULL OR c.staffTurns > 0),0) human, COALESCE(SUM(c.handoffAt IS NOT NULL),0) handoffs, COALESCE(SUM(c.status='resolved'),0) resolved, COALESCE(SUM(c.status='open'),0) open
      FROM CrmConversation c JOIN CustomAgentChat ch ON ch.id = c.chatId WHERE ${convW} AND ${created}`,
    prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT COALESCE(SUM(c.handoffAt IS NOT NULL AND c.takeoverBy IS NULL),0) needsPerson, COALESCE(SUM(c.takeoverBy IS NOT NULL AND c.lastVisitorAt IS NOT NULL AND (c.lastStaffAt IS NULL OR c.lastVisitorAt > c.lastStaffAt)),0) awaitingStaff
      FROM CrmConversation c JOIN CustomAgentChat ch ON ch.id = c.chatId WHERE c.orgId = ${orgId} AND c.channel = 'telegram' AND ch.externalId LIKE ${like} AND c.status = 'open'${f.agentId ? Prisma.sql` AND c.agentId = ${f.agentId}` : Prisma.empty}`,
    prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT COUNT(*) inbound, COALESCE(SUM(u.status='done' AND u.reply IS NOT NULL),0) replies, COALESCE(SUM(u.status='failed' AND u.attempts >= 5),0) failed, COALESCE(SUM(u.status='skipped' AND u.lastError='blocked by user'),0) blocked
      FROM TelegramUpdate u JOIN TelegramBot b ON b.id = u.botId WHERE ${updW}`,
    prisma.$queryRaw<Array<{ d: unknown }>>`SELECT TIMESTAMPDIFF(SECOND, u.receivedAt, u.processedAt) d FROM TelegramUpdate u JOIN TelegramBot b ON b.id = u.botId WHERE ${updW} AND u.status = 'done' AND u.processedAt IS NOT NULL ORDER BY u.receivedAt DESC LIMIT 5000`,
    prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT COUNT(*) total, COALESCE(SUM(ct.firstSeenAt >= ${f.from} AND ct.firstSeenAt < ${f.to}),0) fresh, COALESCE(SUM(ct.firstSeenAt < ${f.from} AND ct.lastSeenAt >= ${f.from} AND ct.lastSeenAt < ${f.to}),0) returning, COALESCE(SUM(ct.isBlocked),0) blocked FROM TelegramContact ct WHERE ${conW}`,
    prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT COUNT(*) leads, COALESCE(SUM(l.status IN ('qualified','converted')),0) qualified, COALESCE(SUM(l.status = 'converted'),0) converted FROM CrmLead l
      WHERE l.orgId = ${orgId} AND l.createdAt >= ${f.from} AND l.createdAt < ${f.to} AND l.id IN (SELECT c.leadId FROM CrmConversation c JOIN CustomAgentChat ch ON ch.id = c.chatId WHERE ${convW} AND c.leadId IS NOT NULL)`,
    prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT COALESCE(SUM(a.status = 'pending_confirmation'),0) requested, COALESCE(SUM(a.status IN ('confirmed','completed')),0) confirmed FROM CrmAppointment a
      WHERE a.orgId = ${orgId} AND a.createdAt >= ${f.from} AND a.createdAt < ${f.to} AND a.chatId IN (SELECT c.chatId FROM CrmConversation c JOIN CustomAgentChat ch ON ch.id = c.chatId WHERE ${convW})`,
    prisma.$queryRaw<Array<{ d: Date; n: unknown }>>`SELECT DATE(c.createdAt) d, COUNT(*) n FROM CrmConversation c JOIN CustomAgentChat ch ON ch.id = c.chatId WHERE ${convW} AND ${created} GROUP BY DATE(c.createdAt)`,
    prisma.$queryRaw<Array<{ d: Date; n: unknown }>>`SELECT DATE(u.receivedAt) d, COUNT(*) n FROM TelegramUpdate u JOIN TelegramBot b ON b.id = u.botId WHERE ${updW} GROUP BY DATE(u.receivedAt)`,
    prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT u.botId id, COUNT(*) inbound, COALESCE(SUM(u.status='done' AND u.reply IS NOT NULL),0) replies, COALESCE(SUM(u.status='failed' AND u.attempts >= 5),0) failed FROM TelegramUpdate u JOIN TelegramBot b ON b.id = u.botId WHERE ${updW} GROUP BY u.botId`,
    prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT SUBSTRING_INDEX(SUBSTRING_INDEX(ch.externalId, ':', 2), ':', -1) id, COUNT(*) conversations FROM CrmConversation c JOIN CustomAgentChat ch ON ch.id = c.chatId WHERE ${convW} AND ${created} GROUP BY 1`,
  ]);

  const cv = conv[0] ?? {}, sn = snap[0] ?? {}, up = upd[0] ?? {}, us = users[0] ?? {}, ld = leads[0] ?? {}, ap = appts[0] ?? {};
  const secs = lat.map((r) => n(r.d)).filter((x) => x >= 0).sort((a, b) => a - b);
  const pick = (p: number) => (secs.length ? secs[Math.min(secs.length - 1, Math.floor(p * secs.length))] : null);
  const conversations = n(cv.total), inbound = n(up.inbound);

  const days: string[] = []; for (let t = f.from.getTime(); t < f.to.getTime(); t += DAY) days.push(new Date(t).toISOString().slice(0, 10));
  const key = (d: Date | string) => (typeof d === 'string' ? d : d.toISOString()).slice(0, 10);
  const cm = new Map(dailyConv.map((r) => [key(r.d), n(r.n)])), im = new Map(dailyIn.map((r) => [key(r.d), n(r.n)]));
  const bu = new Map(byBotUpd.map((r) => [String(r.id), r])), bc = new Map(byBotConv.map((r) => [String(r.id), n(r.conversations)]));
  const shown = f.botId ? bots.filter((b) => b.id === f.botId) : bots;

  return {
    range: { from: f.from.toISOString().slice(0, 10), to: new Date(f.to.getTime() - DAY).toISOString().slice(0, 10), timezone: 'UTC' },
    filters: { botId: f.botId ?? null, agentId: f.agentId ?? null, status: f.status ?? null },
    overview: { botsConnected: bots.length, botsActive: bots.filter((b) => b.status === 'active').length, users: n(us.total), newUsers: n(us.fresh), returningUsers: n(us.returning), blockedUsers: n(us.blocked), conversations, inbound, replies: n(up.replies), leads: n(ld.leads), appointmentsRequested: n(ap.requested), appointmentsConfirmed: n(ap.confirmed) },
    engagement: { messagesPerConversation: ratio(inbound, conversations), openConversations: n(cv.open), resolvedConversations: n(cv.resolved), needsPerson: n(sn.needsPerson), awaitingStaff: n(sn.awaitingStaff) },
    ai: { handledWithoutPerson: Math.max(0, conversations - n(cv.human)), humanHandled: n(cv.human), handoffs: n(cv.handoffs), repliesDelivered: n(up.replies), failed: n(up.failed), blockedByUser: n(up.blocked), latencySeconds: { median: pick(0.5), p95: pick(0.95), samples: secs.length } },
    conversion: { conversations, leads: n(ld.leads), qualified: n(ld.qualified), converted: n(ld.converted), appointmentsRequested: n(ap.requested), appointmentsConfirmed: n(ap.confirmed), leadRate: ratio(n(ld.leads), conversations) },
    daily: days.map((d) => ({ date: d, conversations: cm.get(d) ?? 0, inbound: im.get(d) ?? 0 })),
    byBot: shown.map((b) => ({ id: b.id, name: b.name, username: b.username, status: b.status, conversations: bc.get(b.id) ?? 0, inbound: n(bu.get(b.id)?.inbound), replies: n(bu.get(b.id)?.replies), failed: n(bu.get(b.id)?.failed) })),
    links: { conversations: '/crm/conversations?channel=telegram', leads: '/crm/leads?source=telegram', appointments: '/crm/appointments' },
    definitions: DEFINITIONS,
  };
}
