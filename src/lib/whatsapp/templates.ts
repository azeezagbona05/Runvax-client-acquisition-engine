import type { WhatsAppTemplate } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { recordAuditSafe } from '@/lib/audit/service';
import { flagConnection, openToken, WaError } from './connections';
import { listTemplates, WaGraphError } from './graph';

/**
 * WhatsApp message templates: the account's pre-approved messages. RUNVAX reads them from Meta (never creates or edits them: Meta approves them) and keeps
 * their approval status current from Meta's webhook. A template can be sent by staff after the 24-hour window; only plain-text body variables are supported
 * in this version, and anything else is shown as "not sendable here" with the reason.
 */
type Component = { type?: string; format?: string; text?: string; buttons?: Array<{ type?: string; url?: string }> };
export interface Sendability { sendable: boolean; reason: string | null; body: string; variableCount: number }

export function analyse(category: string | null, componentsJson: unknown): Sendability {
  const comps = (Array.isArray(componentsJson) ? componentsJson : []) as Component[];
  const body = comps.find((c) => String(c.type).toUpperCase() === 'BODY')?.text ?? '';
  const no = (reason: string): Sendability => ({ sendable: false, reason, body, variableCount: 0 });
  if (!body) return no('It has no text body.');
  if ((category ?? '').toUpperCase() === 'AUTHENTICATION') return no('Authentication (one-time code) templates are not supported yet.');
  const header = comps.find((c) => String(c.type).toUpperCase() === 'HEADER');
  if (header) { if (String(header.format ?? 'TEXT').toUpperCase() !== 'TEXT') return no('It has an image, video or document header, which is not supported yet.'); if (/\{\{/.test(header.text ?? '')) return no('Its header has a variable, which is not supported yet.'); }
  for (const c of comps) if (String(c.type).toUpperCase() === 'BUTTONS') for (const b of c.buttons ?? []) {
    const t = String(b.type).toUpperCase();
    if (!['QUICK_REPLY', 'PHONE_NUMBER', 'URL'].includes(t)) return no('It has a button type that is not supported yet.');
    if (t === 'URL' && /\{\{/.test(b.url ?? '')) return no('It has a button link with a variable, which is not supported yet.');
  }
  if (/\{\{\s*[A-Za-z_]/.test(body)) return no('It uses named variables, which are not supported yet.');
  const idx = Array.from(body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)).map((m) => Number(m[1]));
  const n = idx.length ? Math.max(...idx) : 0;
  for (let i = 1; i <= n; i++) if (!idx.includes(i)) return no('Its variables are not numbered in order.');
  return { sendable: true, reason: null, body, variableCount: n };
}

/** Checks what staff typed for the variables against Meta's rules, and returns the cleaned values. */
export function checkParams(variableCount: number, raw: unknown): string[] {
  const a = Array.isArray(raw) ? raw : [];
  if (a.length !== variableCount) throw new WaError(400, variableCount ? `Fill in all ${variableCount} blanks of the template.` : 'This template has no blanks to fill in.', 'bad_params');
  return a.map((v, i) => {
    const t = typeof v === 'string' ? v.trim() : '';
    if (!t) throw new WaError(400, `Blank ${i + 1} is empty.`, 'bad_params');
    if (t.length > 1000) throw new WaError(400, `Blank ${i + 1} is too long.`, 'bad_params');
    if (/[\n\r\t]/.test(t) || /\s{4,}/.test(t)) throw new WaError(400, `Blank ${i + 1} cannot contain new lines, tabs or runs of spaces (WhatsApp does not accept them).`, 'bad_params');
    return t;
  });
}
export const render = (body: string, params: string[]) => body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, n) => params[Number(n) - 1] ?? '');

export const publicTemplate = (t: WhatsAppTemplate) => ({ id: t.id, connectionId: t.connectionId, name: t.name, language: t.language, category: t.category, status: t.status, rejectedReason: t.rejectedReason, syncedAt: t.syncedAt, ...(({ sendable, reason, body, variableCount }) => ({ sendable: sendable && t.status === 'APPROVED', notSendableReason: t.status !== 'APPROVED' ? 'Meta has not approved it.' : reason, body, variableCount }))(analyse(t.category, t.components)) });

export async function listOrgTemplates(orgId: string, connectionId?: string) {
  const rows = await prisma.whatsAppTemplate.findMany({ where: { orgId, ...(connectionId ? { connectionId } : {}), connection: { status: { not: 'disconnected' } } }, orderBy: [{ status: 'asc' }, { name: 'asc' }], take: 500 });
  return rows.map(publicTemplate);
}

/** Reads the account's templates from Meta and makes the stored list match: new ones added, changed ones updated, ones Meta no longer lists removed. */
export async function syncTemplates(orgId: string, userId: string | null, connectionId: string) {
  const conn = await prisma.whatsAppConnection.findFirst({ where: { id: connectionId, orgId } });
  if (!conn || conn.status === 'disconnected') throw new WaError(404, 'That WhatsApp account was not found.', 'not_found');
  const token = openToken(conn); if (!token) throw new WaError(409, 'This account needs to be connected again.', 'reauth_required');
  let found; try { found = await listTemplates(token, conn.wabaId); } catch (e) {
    if (e instanceof WaGraphError) { await flagConnection(conn, e).catch(() => {}); throw new WaError(e.kind === 'auth' ? 409 : 502, e.kind === 'auth' ? 'Meta rejected the saved authorization. Reconnect WhatsApp, then sync again.' : 'Meta did not return the templates. Try again in a minute.', e.kind === 'auth' ? 'reauth_required' : 'meta_error'); }
    throw e;
  }
  const now = new Date();
  await prisma.$transaction([
    ...found.map((t) => prisma.whatsAppTemplate.upsert({ where: { connectionId_name_language: { connectionId: conn.id, name: t.name, language: t.language } }, create: { orgId, connectionId: conn.id, metaTemplateId: t.id, name: t.name, language: t.language, category: t.category, status: t.status, components: t.components as never, rejectedReason: t.rejectedReason, syncedAt: now }, update: { metaTemplateId: t.id, category: t.category, status: t.status, components: t.components as never, rejectedReason: t.rejectedReason, syncedAt: now } })),
    prisma.whatsAppTemplate.deleteMany({ where: { connectionId: conn.id, syncedAt: { lt: now } } }),
  ]);
  await recordAuditSafe(prisma, { orgId, actorType: userId ? 'user' : 'system', actorId: userId ?? undefined, action: 'integration.whatsapp.templates_synced', targetType: 'whatsapp_connection', targetId: conn.id, targetName: conn.wabaName ?? conn.wabaId, meta: { count: found.length } });
  return { templates: await listOrgTemplates(orgId, conn.id), count: found.length };
}

const KNOWN = new Set(['APPROVED', 'PENDING', 'REJECTED', 'PAUSED', 'DISABLED', 'IN_APPEAL', 'FLAGGED', 'PENDING_DELETION', 'DELETED', 'LIMIT_EXCEEDED']);
/** Meta's "template status changed" notification. Applied only to a template this account already has (a sync brings new ones), and only for an account RUNVAX holds. */
export async function applyTemplateEvent(wabaId: string, e: { event: string; name: string | null; language: string | null; templateId: string | null; reason: string | null }): Promise<'done' | 'skipped'> {
  const conn = await prisma.whatsAppConnection.findUnique({ where: { liveKey: wabaId } }); if (!conn) return 'skipped';
  const status = e.event.toUpperCase().replace(/[\s-]/g, '_'); if (!KNOWN.has(status)) return 'skipped';
  const where = e.templateId ? { connectionId: conn.id, metaTemplateId: e.templateId } : e.name && e.language ? { connectionId: conn.id, name: e.name, language: e.language } : null;
  if (!where) return 'skipped';
  const r = await prisma.whatsAppTemplate.updateMany({ where, data: { status, rejectedReason: status === 'REJECTED' && e.reason && e.reason !== 'NONE' ? e.reason.slice(0, 300) : null } });
  if (r.count === 0) return 'skipped';
  await recordAuditSafe(prisma, { orgId: conn.orgId, actorType: 'system', action: 'whatsapp.template.status_changed', targetType: 'whatsapp_connection', targetId: conn.id, targetName: e.name ?? undefined, meta: { status } });
  return 'done';
}
