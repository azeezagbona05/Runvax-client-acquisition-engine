import crypto from 'node:crypto';
import type { Prisma, WhatsAppConnection, WhatsAppEvent, WhatsAppPhoneNumber } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { handleChatMessage } from '@/lib/agents/chat';
import { recordAgentAudit, recordAuditSafe } from '@/lib/audit/service';
import { rateLimit } from '@/lib/rateLimiter';
import { flagConnection, openToken } from './connections';
import { redactMeta, sendText, WaGraphError } from './graph';
import { waExternalId } from './crm';

/**
 * WhatsApp webhook events, stored first and worked second (the same design as the Telegram inbox, with two differences Meta forces):
 *  - there is ONE webhook for the whole RUNVAX app, so the organization comes only from the phone number id in the event, checked against the account id;
 *  - a message goes through more states than "sent": Meta reports sent / delivered / read / failed later, and those reports can arrive out of order
 *    (even before our own send call has returned), so a status is applied by rank and never moves a message backwards.
 */
export const MAX_ATTEMPTS = 5;
const LOCK_MS = 2 * 60_000;
const backoff = (attempts: number) => Math.min(30 * 60_000, 30_000 * 2 ** Math.max(0, attempts - 1));
/** Meta allows free-form (non-template) messages for this long after the customer's last message. Kept in one place; confirm the figure against Meta's current pricing/messaging docs. */
export const SERVICE_WINDOW_MS = 24 * 60 * 60_000;
export const windowOpen = (lastInboundAt: Date | null | undefined, now = Date.now()) => !!lastInboundAt && now - lastInboundAt.getTime() < SERVICE_WINDOW_MS;

const UNSUPPORTED_REPLY = 'I can only read text messages for now. Please type your message.';
const STATUS_RANK: Record<string, number> = { received: 0, queued: 1, sent: 2, delivered: 3, read: 4 };

// ── Parsing ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Slim =
  | { kind: 'text'; wamid: string; waId: string; name?: string; text: string; ts: number; wabaId: string; mtype: string }
  | { kind: 'unsupported'; wamid: string; waId: string; name?: string; ts: number; wabaId: string; mtype: string }
  | { kind: 'status'; wamid: string; status: string; ts: number; recipientId: string; errorCode?: string; errorTitle?: string; wabaId: string }
  | { kind: 'account'; field: string; entryId: string }
  | { kind: 'ignored'; mtype: string };
export interface Item { phoneNumberId: string; eventKey: string; kind: 'message' | 'status' | 'account' | 'template' | 'other'; waId: string | null; skip?: string; slim: Slim }

const str = (v: unknown, n: number) => (typeof v === 'string' && v ? v.slice(0, n) : undefined);
const digits = (v: unknown) => (typeof v === 'string' && /^\d{5,20}$/.test(v) ? v : null);
const seconds = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n * 1000 : Date.now(); };

/** Turns a Meta webhook body into the events to store. Returns null for anything that is not a WhatsApp Business Account notification. */
export function parsePayload(raw: unknown): { items: Item[]; wabaIds: string[] } | null {
  const body = raw as { object?: unknown; entry?: unknown } | null;
  if (!body || body.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) return null;
  const items: Item[] = []; const wabaIds = new Set<string>();
  for (const e of body.entry as Array<{ id?: unknown; changes?: unknown }>) {
    const entryId = String(e?.id ?? ''); if (/^\d{5,30}$/.test(entryId)) wabaIds.add(entryId);
    for (const ch of (Array.isArray(e?.changes) ? e.changes : []) as Array<{ field?: unknown; value?: Record<string, unknown> }>) {
      const field = String(ch?.field ?? ''); const v = ch?.value ?? {};
      const meta = v.metadata as { phone_number_id?: unknown } | undefined; const phoneNumberId = typeof meta?.phone_number_id === 'string' && /^\d{5,30}$/.test(meta.phone_number_id) ? meta.phone_number_id : null;
      if (field === 'messages' && phoneNumberId) {
        const names = new Map<string, string>(); for (const c of (Array.isArray(v.contacts) ? v.contacts : []) as Array<{ wa_id?: unknown; profile?: { name?: unknown } }>) { const w = digits(c?.wa_id); const n = str(c?.profile?.name, 160); if (w && n) names.set(w, n); }
        for (const m of (Array.isArray(v.messages) ? v.messages : []) as Array<Record<string, any>>) { // eslint-disable-line @typescript-eslint/no-explicit-any
          const wamid = str(m?.id, 120); const from = digits(m?.from); if (!wamid || !from) continue;
          const base = { wamid, waId: from, name: names.get(from), ts: seconds(m.timestamp), wabaId: entryId, mtype: String(m.type ?? 'unknown').slice(0, 16) };
          const eventKey = `m:${wamid}`.slice(0, 160); const t = String(m.type ?? '');
          const text = t === 'text' ? str(m.text?.body, 4000) : t === 'button' ? str(m.button?.text, 4000) : t === 'interactive' ? str(m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title, 4000) : undefined;
          if (t === 'reaction' || t === 'system' || t === 'request_welcome') items.push({ phoneNumberId, eventKey, kind: 'message', waId: from, skip: `${t} is not answered`, slim: { kind: 'ignored', mtype: t } });
          else if (text && text.trim()) items.push({ phoneNumberId, eventKey, kind: 'message', waId: from, slim: { kind: 'text', ...base, text } });
          else items.push({ phoneNumberId, eventKey, kind: 'message', waId: from, slim: { kind: 'unsupported', wamid, waId: from, name: base.name, ts: base.ts, wabaId: entryId, mtype: base.mtype } });
        }
        for (const s of (Array.isArray(v.statuses) ? v.statuses : []) as Array<Record<string, any>>) { // eslint-disable-line @typescript-eslint/no-explicit-any
          const wamid = str(s?.id, 120); const status = str(s?.status, 12); const rcpt = digits(s?.recipient_id); if (!wamid || !status || !rcpt) continue;
          const err = Array.isArray(s.errors) ? s.errors[0] : null;
          items.push({ phoneNumberId, eventKey: `s:${wamid}:${status}`.slice(0, 160), kind: 'status', waId: null, slim: { kind: 'status', wamid, status, ts: seconds(s.timestamp), recipientId: rcpt, wabaId: entryId, errorCode: err?.code != null ? String(err.code).slice(0, 20) : undefined, errorTitle: str(err?.title ?? err?.message, 200) } });
        }
      } else if (field) {
        // Account, number-quality and template notifications are kept (never dropped silently) but acted on in a later phase.
        const key = `a:${field}:${crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32)}`;
        items.push({ phoneNumberId: phoneNumberId ?? `waba:${entryId}`.slice(0, 40), eventKey: key, kind: /template/i.test(field) ? 'template' : 'account', waId: null, skip: 'not handled in this version', slim: { kind: 'account', field: field.slice(0, 60), entryId } });
      }
    }
  }
  return { items, wabaIds: Array.from(wabaIds) };
}

// ── Storing ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Stored { id: string; duplicate: boolean; item: Item }
/** Writes every event before anything is worked. A repeat of the same event is reported as a duplicate and never stored twice. A database error is thrown, so the webhook answers 5xx and Meta retries. */
export async function ingest(items: Item[]): Promise<Stored[]> {
  const out: Stored[] = [];
  for (const item of items) {
    try {
      const row = await prisma.whatsAppEvent.create({ data: { phoneNumberId: item.phoneNumberId, eventKey: item.eventKey, kind: item.kind, waId: item.waId, status: item.skip ? 'skipped' : 'new', lastError: item.skip ?? null, payload: item.slim as unknown as Prisma.InputJsonValue, processedAt: item.skip ? new Date() : null } });
      out.push({ id: row.id, duplicate: false, item });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') out.push({ id: '', duplicate: true, item }); else throw e;
    }
  }
  return out;
}

// ── Working an event ─────────────────────────────────────────────────────────────────────────────────────────────────

type Outcome = 'done' | 'retry' | 'skipped' | 'failed' | 'deferred' | 'busy';
type Phone = WhatsAppPhoneNumber & { connection: WhatsAppConnection };

const phoneFor = (phoneNumberId: string) => prisma.whatsAppPhoneNumber.findUnique({ where: { liveKey: phoneNumberId }, include: { connection: true } }) as Promise<Phone | null>;
const audit = (phone: Phone, action: string, meta: Record<string, unknown>, dedupeKey?: string) =>
  recordAuditSafe(prisma, { orgId: phone.orgId, actorType: 'system', action, targetType: 'whatsapp_number', targetId: phone.id, targetName: phone.displayPhone ?? phone.phoneNumberId, outcome: 'failure', meta, ...(dedupeKey ? { dedupeKey } : {}) });

/** Claims one event and works it. Safe to call from the webhook, the sweep, or both at once: only one caller can claim a row, and an earlier message from the same customer always goes first. */
export async function processEvent(id: string): Promise<Outcome> {
  const now = new Date();
  const claim = await prisma.whatsAppEvent.updateMany({
    where: { id, attempts: { lt: MAX_ATTEMPTS }, OR: [{ status: { in: ['new', 'failed'] }, nextAttemptAt: { lte: now } }, { status: 'processing', lockedAt: { lt: new Date(now.getTime() - LOCK_MS) } }] },
    data: { status: 'processing', lockedAt: now, attempts: { increment: 1 } },
  });
  if (claim.count === 0) return 'busy';
  const row = await prisma.whatsAppEvent.findUnique({ where: { id } }); if (!row) return 'busy';
  const release = (data: Prisma.WhatsAppEventUpdateInput) => prisma.whatsAppEvent.update({ where: { id }, data: { lockedAt: null, ...data } });
  const skip = async (why: string): Promise<Outcome> => { await release({ status: 'skipped', lastError: why, processedAt: new Date() }); return 'skipped'; };

  if (row.waId) {
    const earlier = await prisma.whatsAppEvent.count({ where: { phoneNumberId: row.phoneNumberId, waId: row.waId, id: { not: id }, status: { in: ['new', 'processing', 'failed'] }, attempts: { lt: MAX_ATTEMPTS }, OR: [{ receivedAt: { lt: row.receivedAt } }, { receivedAt: row.receivedAt, id: { lt: id } }] } });
    if (earlier > 0) { await release({ status: 'new', attempts: { decrement: 1 } }); return 'deferred'; }
  }
  const slim = row.payload as unknown as Slim;
  const phone = await phoneFor(row.phoneNumberId);
  if (!phone) return skip('unknown number');
  const wabaId = 'wabaId' in slim ? slim.wabaId : null;
  if (wabaId && wabaId !== phone.connection.wabaId) return skip('account does not match the number'); // a payload can't borrow another account's number
  try {
    if (slim.kind === 'status') return await applyStatus(row, phone, slim, release);
    if (slim.kind === 'text' || slim.kind === 'unsupported') return await answerMessage(row, phone, slim, release, skip);
    return await skip('nothing to do');
  } catch (e) {
    return fail(row, phone, redactMeta(e instanceof Error ? e.message : 'error'), 'exception');
  }
}

/** A delivery report. Applied by rank so an out-of-order report can never move a message backwards; a report for a message we have not stored yet creates it. */
async function applyStatus(row: WhatsAppEvent, phone: Phone, s: Extract<Slim, { kind: 'status' }>, release: (d: Prisma.WhatsAppEventUpdateInput) => Promise<unknown>): Promise<Outcome> {
  const at = new Date(s.ts); const failed = s.status === 'failed';
  const known = ['sent', 'delivered', 'read', 'failed'].includes(s.status);
  if (!known) { await release({ status: 'skipped', lastError: `status ${s.status.slice(0, 20)} is not tracked`, processedAt: new Date() }); return 'skipped'; }
  const ts = failed ? { failedAt: at } : s.status === 'sent' ? { sentAt: at } : s.status === 'delivered' ? { deliveredAt: at } : { readAt: at };
  const err = failed ? { errorCode: s.errorCode ?? null, errorTitle: s.errorTitle ?? null } : {};
  const cur = await prisma.whatsAppMessage.findUnique({ where: { phoneRowId_providerMessageId: { phoneRowId: phone.id, providerMessageId: s.wamid } } });
  if (!cur) {
    try { await prisma.whatsAppMessage.create({ data: { orgId: phone.orgId, phoneRowId: phone.id, waId: s.recipientId, direction: 'out', providerMessageId: s.wamid, type: 'unknown', status: s.status, ...ts, ...err } }); }
    catch (e) { if ((e as { code?: string }).code !== 'P2002') throw e; return applyStatus(row, phone, s, release); } // our own send recorded it a moment ago: apply to that row
  } else {
    const hadPassed = (STATUS_RANK[cur.status] ?? 0) >= STATUS_RANK.delivered;
    if (failed) { if (!hadPassed && cur.status !== 'failed') await prisma.whatsAppMessage.update({ where: { id: cur.id }, data: { status: 'failed', ...ts, ...err } }); }
    else if ((STATUS_RANK[s.status] ?? 0) > (STATUS_RANK[cur.status] ?? -1)) await prisma.whatsAppMessage.update({ where: { id: cur.id }, data: { status: s.status, ...ts } });
    else await prisma.whatsAppMessage.update({ where: { id: cur.id }, data: ts }); // an older report: keep the newer status, remember when this step happened
  }
  await release({ status: 'done', lastError: null, processedAt: new Date() });
  return 'done';
}

async function upsertContact(phone: Phone, s: { waId: string; name?: string; ts: number }) {
  const at = new Date(s.ts);
  await prisma.whatsAppContact.upsert({
    where: { phoneRowId_waId: { phoneRowId: phone.id, waId: s.waId } },
    create: { orgId: phone.orgId, phoneRowId: phone.id, waId: s.waId, profileName: s.name ?? null, lastInboundAt: at },
    update: { lastSeenAt: new Date(), ...(s.name ? { profileName: s.name } : {}) },
  });
  await prisma.whatsAppContact.updateMany({ where: { phoneRowId: phone.id, waId: s.waId, OR: [{ lastInboundAt: null }, { lastInboundAt: { lt: at } }] }, data: { lastInboundAt: at } });
}

async function answerMessage(row: WhatsAppEvent, phone: Phone, s: Extract<Slim, { kind: 'text' | 'unsupported' }>, release: (d: Prisma.WhatsAppEventUpdateInput) => Promise<unknown>, skip: (why: string) => Promise<Outcome>): Promise<Outcome> {
  const conn = phone.connection; const token = openToken(conn);
  if (conn.status === 'disconnected' || !token) return skip('connection not active');
  if (conn.status !== 'connected') return skip('connection needs attention');
  const org = await prisma.organization.findUnique({ where: { id: phone.orgId }, select: { status: true } });
  if (!org || org.status !== 'active') return skip('workspace not active'); // a suspended or closed workspace does not answer
  const dep = await prisma.whatsAppDeployment.findFirst({ where: { phoneRowId: phone.id, orgId: phone.orgId, status: 'active', deletedAt: null } });
  if (!dep) return skip('no active deployment');

  let reply = row.reply;
  if (!reply) {
    const agent = dep.agentId ? await prisma.customAgent.findFirst({ where: { id: dep.agentId, orgId: phone.orgId, kind: 'assistant', status: 'active' } }) : null;
    if (!agent) { await prisma.whatsAppDeployment.update({ where: { id: dep.id }, data: { lastErrorAt: new Date(), lastErrorCode: 'no_active_agent' } }); return skip('no active agent assigned'); }
    await upsertContact(phone, s);
    let chatId: string | null = null;
    if (s.kind === 'unsupported') reply = UNSUPPORTED_REPLY;
    else if (!rateLimit(`was:${phone.id}:${s.waId}`, { maxRequests: 20, windowMs: 60_000 }).ok) return skip('rate limited');
    else {
      const ext = waExternalId(phone.id, s.waId);
      const key = { agentId_channel_externalId: { agentId: agent.id, channel: 'whatsapp', externalId: ext } };
      const existed = !!(await prisma.customAgentChat.findUnique({ where: key, select: { id: true } }));
      reply = (await handleChatMessage(agent, 'whatsapp', ext, s.text)).reply;
      const chat = await prisma.customAgentChat.findUnique({ where: key, select: { id: true } }); chatId = chat?.id ?? null;
      if (chat && !existed) await recordAgentAudit(prisma, agent, { action: 'whatsapp.conversation.started', targetType: 'whatsapp_number', targetId: phone.id, targetName: phone.displayPhone ?? undefined, description: `New WhatsApp conversation on ${phone.displayPhone ?? 'a WhatsApp number'}`, dedupeKey: `waconv:${chat.id}` });
      if (chat) await linkContact(phone, s.waId, chat.id);
    }
    // The customer's own message is recorded with the chat it belongs to (the text itself lives in the chat).
    await prisma.whatsAppMessage.upsert({ where: { phoneRowId_providerMessageId: { phoneRowId: phone.id, providerMessageId: s.wamid } }, create: { orgId: phone.orgId, phoneRowId: phone.id, waId: s.waId, chatId, direction: 'in', providerMessageId: s.wamid, type: s.mtype, status: 'received' }, update: { chatId: chatId ?? undefined } });
    // Kept before sending, so a retry after a failed send repeats only the send and never asks the agent again.
    await prisma.whatsAppEvent.update({ where: { id: row.id }, data: { reply } });
  }
  const contact = await prisma.whatsAppContact.findUnique({ where: { phoneRowId_waId: { phoneRowId: phone.id, waId: s.waId } }, select: { lastInboundAt: true } });
  if (!windowOpen(contact?.lastInboundAt)) return permanent(row, phone, 'window_closed', 'The 24-hour window since the customer’s last message has closed, so a free-form reply cannot be sent.');
  try {
    const sent = await sendText(token, phone.phoneNumberId, s.waId, reply);
    await prisma.whatsAppMessage.upsert({ where: { phoneRowId_providerMessageId: { phoneRowId: phone.id, providerMessageId: sent.messageId } }, create: { orgId: phone.orgId, phoneRowId: phone.id, waId: s.waId, direction: 'out', providerMessageId: sent.messageId, type: 'text', status: 'queued' }, update: { type: 'text' } });
    await release({ status: 'done', lastError: null, processedAt: new Date() });
    await prisma.whatsAppDeployment.update({ where: { id: dep.id }, data: { lastMessageAt: new Date(), ...(dep.lastErrorCode === 'no_active_agent' ? { lastErrorAt: null, lastErrorCode: null } : {}) } });
    return 'done';
  } catch (e) {
    if (!(e instanceof WaGraphError)) throw e;
    return sendFailed(row, phone, e);
  }
}

async function linkContact(phone: Phone, waId: string, chatId: string) {
  try {
    const conv = await prisma.crmConversation.findUnique({ where: { chatId }, select: { orgId: true, contactId: true } });
    if (!conv?.contactId || conv.orgId !== phone.orgId) return;
    await prisma.whatsAppContact.updateMany({ where: { phoneRowId: phone.id, waId, OR: [{ crmContactId: null }, { crmContactId: { not: conv.contactId } }] }, data: { crmContactId: conv.contactId } });
  } catch (e) { console.error('[whatsapp-crm] link failed:', redactMeta(e instanceof Error ? e.message : 'error').slice(0, 160)); }
}

/** Meta's error codes that are not worth retrying: the message can never be delivered as it stands. */
const PERMANENT: Record<number, string> = { 131047: 'window_closed', 131026: 'undeliverable', 131030: 'number_not_allowed', 131021: 'sender_is_recipient', 131009: 'bad_parameter', 131008: 'missing_parameter' };

async function sendFailed(row: WhatsAppEvent, phone: Phone, e: WaGraphError): Promise<Outcome> {
  if (e.kind === 'auth') { await flagConnection(phone.connection, e); return permanent(row, phone, 'token_invalid', 'Meta rejected the stored authorization. The account owner must connect again.'); }
  if (e.kind === 'permission') {
    await prisma.whatsAppConnection.updateMany({ where: { id: phone.connection.id, status: 'connected' }, data: { status: 'requires_action', lastErrorAt: new Date(), lastErrorCode: `meta_${e.code ?? 'permission'}`.slice(0, 40) } });
    return permanent(row, phone, `meta_${e.code ?? 'permission'}`, 'Meta did not allow this message. Check the account in Meta Business Manager.');
  }
  if (e.code !== undefined && PERMANENT[e.code]) return permanent(row, phone, PERMANENT[e.code], e.message);
  if (e.kind === 'invalid') return permanent(row, phone, `meta_${e.code ?? e.status}`, e.message);
  return fail(row, phone, `Meta ${e.code ?? e.status}: ${e.message}`, `meta_${e.code ?? e.status}`); // rate limits and outages: try again later
}

/** A failure that will never succeed on retry: recorded as failed with every attempt used, visible in the activity log and on the conversation. */
async function permanent(row: WhatsAppEvent, phone: Phone, code: string, message: string): Promise<Outcome> {
  await prisma.whatsAppEvent.update({ where: { id: row.id }, data: { status: 'failed', lockedAt: null, attempts: MAX_ATTEMPTS, lastError: redactMeta(`${code}: ${message}`).slice(0, 300), processedAt: new Date() } });
  await prisma.whatsAppDeployment.updateMany({ where: { phoneRowId: phone.id, status: 'active', deletedAt: null }, data: { lastErrorAt: new Date(), lastErrorCode: code.slice(0, 40) } });
  await audit(phone, 'whatsapp.delivery_failed', { code }, `wafail:${row.id}`);
  return 'failed';
}

async function fail(row: WhatsAppEvent, phone: Phone, message: string, code: string): Promise<Outcome> {
  const last = row.attempts >= MAX_ATTEMPTS;
  await prisma.whatsAppEvent.update({ where: { id: row.id }, data: { status: 'failed', lockedAt: null, lastError: redactMeta(message).slice(0, 300), nextAttemptAt: new Date(Date.now() + backoff(row.attempts)) } });
  if (!last) return 'retry';
  await prisma.whatsAppDeployment.updateMany({ where: { phoneRowId: phone.id, status: 'active', deletedAt: null }, data: { lastErrorAt: new Date(), lastErrorCode: code.slice(0, 40) } });
  await audit(phone, 'whatsapp.delivery_failed', { code }, `wafail:${row.id}`);
  return 'failed';
}

// ── Draining and sweeping ────────────────────────────────────────────────────────────────────────────────────────────

/** Works one customer's waiting messages, oldest first, within a time budget. Used right after a webhook delivery. */
export async function drainChat(phoneNumberId: string, waId: string, budgetMs = 22_000): Promise<number> {
  const end = Date.now() + budgetMs; let done = 0;
  while (Date.now() < end) {
    const next = await prisma.whatsAppEvent.findFirst({ where: { phoneNumberId, waId, status: { in: ['new', 'failed'] }, attempts: { lt: MAX_ATTEMPTS }, nextAttemptAt: { lte: new Date() } }, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }], select: { id: true } });
    if (!next) break;
    const r = await processEvent(next.id); if (r === 'done' || r === 'skipped') done++; else break;
  }
  return done;
}

/** Works what the webhook just stored: delivery reports first (cheap), then each customer's messages in order. */
export async function workStored(stored: Stored[], budgetMs = 22_000): Promise<void> {
  const end = Date.now() + budgetMs;
  for (const s of stored) if (!s.duplicate && s.item.kind === 'status' && Date.now() < end) await processEvent(s.id).catch((e) => console.error('[whatsapp-webhook]', redactMeta(e instanceof Error ? e.message : 'error').slice(0, 160)));
  const chats = new Map<string, { phoneNumberId: string; waId: string }>();
  for (const s of stored) if (!s.duplicate && s.item.kind === 'message' && s.item.waId && !s.item.skip) chats.set(`${s.item.phoneNumberId}:${s.item.waId}`, { phoneNumberId: s.item.phoneNumberId, waId: s.item.waId });
  for (const c of Array.from(chats.values())) { const left = end - Date.now(); if (left <= 0) break; await drainChat(c.phoneNumberId, c.waId, left).catch((e) => console.error('[whatsapp-webhook]', redactMeta(e instanceof Error ? e.message : 'error').slice(0, 160))); }
}

/** The sweep: picks up anything a webhook could not finish (a crash, a Meta outage, a rate limit) and retries it on its backoff. */
export async function sweep(budgetMs = 45_000): Promise<{ processed: number; waiting: number }> {
  const end = Date.now() + budgetMs; let processed = 0;
  const due = await prisma.whatsAppEvent.findMany({ where: { OR: [{ status: { in: ['new', 'failed'] }, attempts: { lt: MAX_ATTEMPTS }, nextAttemptAt: { lte: new Date() } }, { status: 'processing', lockedAt: { lt: new Date(Date.now() - LOCK_MS) } }] }, orderBy: [{ receivedAt: 'asc' }], take: 100, select: { id: true } });
  for (const d of due) { if (Date.now() > end) break; const r = await processEvent(d.id); if (r === 'done' || r === 'skipped') processed++; }
  await scrubOld().catch(() => 0);
  return { processed, waiting: await prisma.whatsAppEvent.count({ where: { status: { in: ['new', 'failed', 'processing'] }, attempts: { lt: MAX_ATTEMPTS } } }) };
}

/** Customer text does not need to sit in the inbox forever. After 30 days a finished event keeps its row (counts) but loses the message, the name and the reply text. */
export const RETAIN_DAYS = 30;
export async function scrubOld(now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - RETAIN_DAYS * 86_400_000);
  const r = await prisma.whatsAppEvent.updateMany({ where: { receivedAt: { lt: before }, OR: [{ status: { in: ['done', 'skipped'] } }, { status: 'failed', attempts: { gte: MAX_ATTEMPTS } }], AND: [{ OR: [{ reply: null }, { reply: { not: '' } }] }] }, data: { payload: { kind: 'scrubbed', scrubbed: true }, reply: '', lockedAt: null } });
  return r.count;
}
