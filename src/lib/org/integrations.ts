import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { prisma } from '@/lib/prisma';
import { auditOrg } from './audit';
import { can, type Role } from './roles';
import { isPublicMailHost } from '@/lib/integrations/crypto';
import { checkMailbox, deliver, freeSlots, type Result, type WebhookEvent } from '@/lib/integrations/providers';
import { deleteOrgIntegration, getOrgIntegration, isOrgProvider, markOrgStatus, putOrgIntegration, type OrgProvider } from './integrationStore';
import type { UserMailbox } from '@/lib/outreachSender';
import { orgVerifyToken, orgWebhookUrl } from '@/lib/waWebhook';

/**
 * Organization-owned integrations (shared mailbox, WhatsApp Business, CRM webhook, calendar).
 *  - Only owners and admins connect, replace, test or remove them (`integration.manage`); every change is written to the organization audit log
 *    (provider + non-secret facts only, never a credential).
 *  - Other members may see WHICH are connected and USE them (`integration.use`); a viewer sees nothing here.
 *  - Credentials are sealed at rest and are never returned by anything in this file except `loadOrgMailbox` / `emitOrgWebhook` / calendar helpers,
 *    which are server-side only. Views carry status and non-secret facts (host, email, display number).
 */
const fail = (message: string): Result => ({ ok: false, message });
const FORBIDDEN: Result = { ok: false, message: 'Only an owner or admin can manage organization integrations.' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface OrgIntegrationView { provider: OrgProvider; state: 'connected' | 'not_connected' | 'error'; summary: string; detail?: string; connectedBy?: string; updatedAt?: string; lastCheckedAt?: string | null; extra?: Record<string, string> }
export interface OrgIntegrationDeps {
  verifyMailbox?: typeof checkMailbox;
  deliver?: typeof deliver;
  fetchJson?: (url: string, headers: Record<string, string>) => Promise<{ ok: boolean; body: Record<string, unknown> }>;
}
type FetchJson = NonNullable<OrgIntegrationDeps['fetchJson']>;
const defaultFetchJson: FetchJson = async (url, headers) => { const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) }); return { ok: res.ok, body: (await res.json().catch(() => ({}))) as Record<string, unknown> }; };
/** Meta's review status for the organization's WhatsApp template ('APPROVED', 'PENDING', 'REJECTED', or 'UNKNOWN' when it cannot be read). */
async function templateStatusOf(get: FetchJson, wabaId: string | null, token: string, name: string): Promise<string> {
  if (!wabaId || !name) return 'UNKNOWN';
  const r = await get(`https://graph.facebook.com/v20.0/${wabaId}/message_templates?name=${encodeURIComponent(name)}&fields=name,status`, { Authorization: `Bearer ${token}` }).catch(() => null);
  const row = ((r?.body?.data ?? []) as Array<{ name?: string; status?: string }>).find((t) => t.name === name);
  return r?.ok && row?.status ? row.status : 'UNKNOWN';
}
const hostOf = (u: string) => { try { return new URL(u).host; } catch { return 'your endpoint'; } };

function summarize(provider: OrgProvider, meta: Record<string, unknown>): string {
  switch (provider) {
    case 'mailbox': return `Shared mailbox ${String(meta.email ?? '')} (${String(meta.host ?? '')})`;
    case 'wa': return `${meta.displayPhone ? `WhatsApp Business ${String(meta.displayPhone)}` : 'WhatsApp Business connected'}. ${meta.templateStatus === 'APPROVED' ? 'Message template approved.' : meta.templateName ? `Message template ${String(meta.templateStatus ?? 'UNKNOWN').toLowerCase()}.` : 'No message template set yet.'}`;
    case 'webhooks': return `CRM webhook posting to ${hostOf(String(meta.url ?? ''))}`;
    case 'gcal': return `Organization calendar of ${String(meta.email ?? 'a Google account')}`;
  }
}

/** What a member may see. Never includes secrets. */
export async function listOrgIntegrations(orgId: string, role: Role): Promise<OrgIntegrationView[] | null> {
  if (!can(role, 'integration.read')) return null;
  const rows = await prisma.orgIntegration.findMany({ where: { orgId }, select: { provider: true, status: true, statusDetail: true, meta: true, connectedById: true, updatedAt: true, lastCheckedAt: true } });
  const by = new Map(rows.map((r) => [r.provider, r]));
  const manage = can(role, 'integration.manage');
  return (['mailbox', 'wa', 'webhooks', 'gcal'] as const).map((p): OrgIntegrationView => {
    const r = by.get(p);
    if (!r) return { provider: p, state: 'not_connected', summary: 'Not connected' };
    const ok = r.status === 'connected';
    return { provider: p, state: ok ? 'connected' : 'error', summary: ok ? summarize(p, (r.meta ?? {}) as Record<string, unknown>) : 'Needs attention', ...(manage && !ok && r.statusDetail ? { detail: r.statusDetail } : {}), ...(manage ? { connectedBy: r.connectedById } : {}), ...(manage && p === 'wa' ? { extra: { webhookUrl: orgWebhookUrl(orgId), verifyToken: orgVerifyToken(orgId) } } : {}), updatedAt: r.updatedAt.toISOString(), lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null };
  });
}

type Actor = { orgId: string; actorId: string; actorRole: Role };
async function audit(a: Actor, action: string, provider: OrgProvider, meta: Record<string, string | number | boolean | null> = {}) {
  await auditOrg(prisma, { orgId: a.orgId, actorType: 'user', actorId: a.actorId, action, targetType: 'integration', targetId: provider, meta });
}

/** Connect (or replace) one organization integration. `input` is validated per provider; secrets are sealed and never echoed. */
export async function connectOrgIntegration(a: Actor & { provider: OrgProvider; input: Record<string, unknown> }, deps: OrgIntegrationDeps = {}): Promise<Result> {
  if (!can(a.actorRole, 'integration.manage')) return FORBIDDEN;
  const s = (k: string) => (typeof a.input[k] === 'string' ? (a.input[k] as string).trim() : '');
  let secrets: Record<string, string> = {}; let meta: Record<string, unknown> = {}; let out: Result = { ok: true, message: 'Connected.' }; let auditMeta: Record<string, string | number | boolean | null> = {};

  if (a.provider === 'mailbox') {
    const email = s('email'), password = s('password').replace(/\s+/g, ''), host = s('host'), port = Number(a.input.port) || 587;
    if (!EMAIL.test(email) || !password || !host) return fail('Enter the mailbox address, its password and the SMTP server.');
    if (!isPublicMailHost(host)) return fail("That mail server address is not allowed. Use your provider's public SMTP address.");
    const check = await (deps.verifyMailbox ?? checkMailbox)(host, port, email, password);
    if (!check.ok) return check;
    secrets = { pass: password };
    meta = { email, host, port, senderName: s('senderName').slice(0, 80), businessName: s('businessName').slice(0, 120), replyEmail: EMAIL.test(s('replyEmail')) ? s('replyEmail') : null };
    if (!meta.senderName && !meta.businessName) return fail('Add a sender name or business name: every email is signed with it.');
    auditMeta = { host, email };
    out = { ok: true, message: `Connected. ${check.message}` };
  } else if (a.provider === 'webhooks') {
    const url = s('url');
    if (!/^https:\/\//i.test(url)) return fail('The endpoint must be a public https:// address.');
    const secret = crypto.randomBytes(24).toString('hex');
    const r = await (deps.deliver ?? deliver)(url, secret, 'test.ping', { message: 'RUNVAX is connected for your organization.' });
    if (!r.ok) return fail(r.error ?? `Your endpoint answered ${r.status}. It must reply with a 2xx status.`);
    secrets = { secret }; meta = { url }; auditMeta = { host: hostOf(url) };
    // The signing secret is generated here and must be copied into the receiving system once; it is the only credential ever returned.
    out = { ok: true, message: 'Connected. Your endpoint received a test ping. Copy the signing secret now; it is not shown again.', data: { secret } };
  } else if (a.provider === 'wa') {
    const phoneNumberId = s('phoneNumberId'), token = s('accessToken');
    if (!/^\d{6,}$/.test(phoneNumberId) || token.length < 20) return fail('Enter the WhatsApp phone number ID and a permanent access token.');
    const get = deps.fetchJson ?? defaultFetchJson;
    const r = await get(`https://graph.facebook.com/v20.0/${phoneNumberId}?fields=display_phone_number,verified_name`, { Authorization: `Bearer ${token}` }).catch(() => null);
    if (!r?.ok || r.body.error) return fail('Meta rejected that access token or phone number ID.');
    const display = typeof r.body.display_phone_number === 'string' ? r.body.display_phone_number : s('displayPhone');
    secrets = { accessToken: token, ...(s('appSecret') ? { appSecret: s('appSecret') } : {}) };
    const wabaId = s('wabaId') || null, templateName = s('templateName').slice(0, 120);
    const templateStatus = await templateStatusOf(get, wabaId, token, templateName);
    meta = { phoneNumberId, displayPhone: display || null, wabaId, templateName: templateName || null, templateStatus: templateName ? templateStatus : null }; auditMeta = { phone: display || null, template: templateName || null };
  } else if (a.provider === 'gcal') {
    return fail('Connect the organization calendar by signing in with Google (use the connect link).');
  }
  const { replaced } = await putOrgIntegration(a.orgId, a.provider, a.actorId, secrets, meta);
  await audit(a, replaced ? 'integration.replaced' : 'integration.connected', a.provider, auditMeta);
  return out;
}

/** Called when the Google sign-in for the ORGANIZATION calendar finishes. Re-checks, now, that the person is still an owner/admin. */
export async function connectOrgCalendar(a: { orgId: string; actorId: string; refreshToken: string; email: string; tz: string }): Promise<Result> {
  const m = await prisma.membership.findFirst({ where: { orgId: a.orgId, userId: a.actorId, status: 'active', org: { status: 'active' } }, select: { role: true } });
  if (!m || !can(m.role as Role, 'integration.manage')) return FORBIDDEN;
  const { replaced } = await putOrgIntegration(a.orgId, 'gcal', a.actorId, { refreshToken: a.refreshToken }, { email: a.email, tz: a.tz });
  await audit({ orgId: a.orgId, actorId: a.actorId, actorRole: m.role as Role }, replaced ? 'integration.replaced' : 'integration.connected', 'gcal', { email: a.email });
  return { ok: true, message: 'Connected' };
}

export async function testOrgIntegration(a: Actor & { provider: OrgProvider }, deps: OrgIntegrationDeps = {}): Promise<Result> {
  if (!can(a.actorRole, 'integration.manage')) return FORBIDDEN;
  const c = await getOrgIntegration(a.orgId, a.provider);
  if (!c) return fail('That integration is not connected.');
  let r: Result;
  if (a.provider === 'mailbox') r = await (deps.verifyMailbox ?? checkMailbox)(String(c.metaObj.host), Number(c.metaObj.port) || 587, String(c.metaObj.email), c.secrets.pass ?? '');
  else if (a.provider === 'webhooks') { const d = await (deps.deliver ?? deliver)(String(c.metaObj.url), c.secrets.secret, 'test.ping', { message: 'RUNVAX test ping.' }); r = d.ok ? { ok: true, message: `Your endpoint answered ${d.status}.` } : fail(d.error ?? `Your endpoint answered ${d.status}.`); }
  else if (a.provider === 'gcal') { const f = await freeSlots(a.actorId, { max: 3, orgId: a.orgId }); r = f.ok ? { ok: true, message: f.message } : f; }
  else {
    const get = deps.fetchJson ?? defaultFetchJson;
    const g = await get(`https://graph.facebook.com/v20.0/${String(c.metaObj.phoneNumberId)}?fields=display_phone_number,verified_name`, { Authorization: `Bearer ${c.secrets.accessToken}` }).catch(() => null);
    r = g?.ok && !g.body.error ? { ok: true, message: 'WhatsApp is working.' } : fail('Meta rejected the saved access token. Reconnect WhatsApp.');
    if (r.ok && c.metaObj.templateName) {
      const status = await templateStatusOf(get, (c.metaObj.wabaId as string | null) ?? null, c.secrets.accessToken, String(c.metaObj.templateName));
      await prisma.orgIntegration.updateMany({ where: { orgId: a.orgId, provider: 'wa' }, data: { meta: { ...c.metaObj, templateStatus: status } as object } });
      r = { ok: true, message: `WhatsApp is working. Message template: ${status.toLowerCase()}.` };
    }
  }
  await markOrgStatus(a.orgId, a.provider, r.ok ? 'connected' : 'error', r.ok ? null : r.message);
  await audit(a, 'integration.tested', a.provider, { ok: r.ok });
  return r;
}

export async function removeOrgIntegration(a: Actor & { provider: OrgProvider }): Promise<Result> {
  if (!can(a.actorRole, 'integration.manage')) return FORBIDDEN;
  const n = await deleteOrgIntegration(a.orgId, a.provider);
  if (!n) return fail('That integration is not connected.');
  if (a.provider === 'mailbox') await prisma.outreachCampaign.updateMany({ where: { orgId: a.orgId, senderKind: 'org', status: 'running' }, data: { status: 'paused' } }); // never silently switch senders
  await audit(a, 'integration.removed', a.provider);
  return { ok: true, message: 'Disconnected.' };
}

// ───────────────────────── server-side use ─────────────────────────

/** The shared mailbox as a sender, or null. Used only by the campaign sender; credentials stay in the server process. */
export async function loadOrgMailbox(orgId: string): Promise<UserMailbox | null> {
  const c = await getOrgIntegration(orgId, 'mailbox');
  if (!c || c.status !== 'connected' || !c.secrets.pass) return null;
  const email = String(c.metaObj.email ?? ''), host = String(c.metaObj.host ?? ''); const port = Number(c.metaObj.port) || 587;
  if (!EMAIL.test(email) || !host) return null;
  const fromName = String(c.metaObj.businessName || c.metaObj.senderName || '').replace(/["\r\n<>]/g, '').trim() || undefined;
  const reply = typeof c.metaObj.replyEmail === 'string' && EMAIL.test(c.metaObj.replyEmail) && c.metaObj.replyEmail.toLowerCase() !== email.toLowerCase() ? c.metaObj.replyEmail : undefined;
  return {
    transport: nodemailer.createTransport({ host, port, secure: port === 465, auth: { user: email, pass: c.secrets.pass } }),
    fromAddress: email, fromName, replyTo: reply,
    sender: { name: String(c.metaObj.senderName ?? '') || null, business: String(c.metaObj.businessName ?? '') || null, whatsapp: null, tagline: null },
  };
}

/** IMAP login for reading replies that arrive in the shared mailbox. */
export async function orgMailboxLogin(orgId: string): Promise<{ host: string; user: string; pass: string } | null> {
  const c = await getOrgIntegration(orgId, 'mailbox');
  if (!c || c.status !== 'connected' || !c.secrets.pass) return null;
  return { host: String(c.metaObj.host ?? ''), user: String(c.metaObj.email ?? ''), pass: c.secrets.pass };
}

/** Fire-and-forget, like the personal webhook. Never throws. */
export function emitOrgWebhook(orgId: string, event: WebhookEvent, data: unknown): void {
  void (async () => {
    try {
      const c = await getOrgIntegration(orgId, 'webhooks');
      if (!c || c.status !== 'connected') return;
      const r = await deliver(String(c.metaObj.url), c.secrets.secret, event, data);
      if (!r.ok) await markOrgStatus(orgId, 'webhooks', 'error', r.error ?? `Endpoint answered ${r.status}`);
    } catch { /* never break reply handling */ }
  })();
}

export const parseOrgProvider = (p: unknown): OrgProvider | null => (isOrgProvider(p) ? p : null);

/**
 * The organization's WhatsApp sender, or a reason it cannot send. Credentials stay in the server process.
 * There is no fallback to anyone's personal WhatsApp: a campaign that chose the organization number sends from it or does not send.
 */
export async function loadOrgWa(orgId: string): Promise<{ ok: true; phoneNumberId: string; accessToken: string; templateName: string } | { ok: false; blocker: string }> {
  const c = await getOrgIntegration(orgId, 'wa');
  if (!c) return { ok: false, blocker: NO_ORG_WA_MESSAGE };
  if (c.status !== 'connected' || !c.secrets.accessToken) return { ok: false, blocker: "The organization's WhatsApp connection needs attention. An owner or admin must reconnect it in Integrations." };
  const templateName = String(c.metaObj.templateName ?? '');
  if (!templateName || c.metaObj.templateStatus !== 'APPROVED') return { ok: false, blocker: "The organization's WhatsApp message template is not approved by Meta yet. An owner or admin can finish that in Integrations." };
  return { ok: true, phoneNumberId: String(c.metaObj.phoneNumberId ?? ''), accessToken: c.secrets.accessToken, templateName };
}
export const NO_ORG_WA_MESSAGE = "This campaign sends WhatsApp from the organization's number, which is not connected. An owner or admin can connect it in Integrations.";

/** The org's Meta app secret and phone number id, for verifying inbound webhooks only. */
export async function orgWaWebhookAuth(orgId: string): Promise<{ appSecret: string; phoneNumberId: string } | null> {
  const c = await getOrgIntegration(orgId, 'wa');
  if (!c || !c.secrets.appSecret) return null;
  return { appSecret: c.secrets.appSecret, phoneNumberId: String(c.metaObj.phoneNumberId ?? '') };
}
