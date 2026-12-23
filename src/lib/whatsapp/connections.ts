import crypto from 'node:crypto';
import type { Prisma, WhatsAppConnection, WhatsAppPhoneNumber } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { open as openSealed, seal } from '@/lib/integrations/crypto';
import { recordAuditSafe } from '@/lib/audit/service';
import { coexistenceEnabled } from './flag';
import { exchangeCode, getWaba, inspectToken, listPhoneNumbers, metaConfigStatus, redactMeta, registerPhone, subscribeApp, unsubscribeApp, WaGraphError, type PhoneInfo } from './graph';

/** A failure with a status and a plain sentence the page can show as it is. */
export class WaError extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }

const STATE_TTL_MS = 15 * 60_000;
const ID = /^\d{5,30}$/;
const REQUIRED_SCOPES = ['whatsapp_business_management', 'whatsapp_business_messaging'];

export const sealToken = (t: string) => seal(t);
export const openToken = (c: Pick<WhatsAppConnection, 'sealedToken'>): string | null => { const v = openSealed<string>(c.sealedToken); return typeof v === 'string' ? v : null; };
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

const audit = (orgId: string, actor: { userId: string | null }, action: string, c: Pick<WhatsAppConnection, 'id' | 'wabaName' | 'wabaId'>, meta?: Record<string, unknown>, outcome?: 'failure') =>
  recordAuditSafe(prisma, { orgId, actorType: actor.userId ? 'user' : 'system', actorId: actor.userId ?? undefined, action, targetType: 'whatsapp_connection', targetId: c.id, targetName: c.wabaName ?? c.wabaId, meta, ...(outcome ? { outcome } : {}) });

/** What the browser may see. Never the token. Statuses and numbers are exactly what Meta reported (or null when it has not told us). */
export function publicPhone(p: WhatsAppPhoneNumber) {
  return { id: p.id, phoneNumberId: p.phoneNumberId, displayPhone: p.displayPhone, verifiedName: p.verifiedName, qualityRating: p.qualityRating, messagingTier: p.messagingTier, metaStatus: p.metaStatus, coexistence: p.coexistence, lastSyncAt: p.lastSyncAt };
}
export function publicConnection(c: WhatsAppConnection, phones: WhatsAppPhoneNumber[] = []) {
  return {
    id: c.id, wabaId: c.wabaId, wabaName: c.wabaName, status: c.status, businessVerification: c.businessVerification, connectedAt: c.connectedAt,
    lastSyncAt: c.lastSyncAt, lastWebhookAt: c.lastWebhookAt, lastErrorAt: c.lastErrorAt, lastErrorCode: c.lastErrorCode, tokenExpiresAt: c.tokenExpiresAt,
    phones: phones.map(publicPhone),
  };
}

const live = (orgId: string) => ({ orgId, status: { not: 'disconnected' } });
async function mustGet(orgId: string, id: string): Promise<WhatsAppConnection> {
  const c = await prisma.whatsAppConnection.findFirst({ where: { id, ...live(orgId) } });
  if (!c) throw new WaError(404, 'WhatsApp connection not found.');
  return c;
}

/** Everything the page needs to know before showing a Connect button, without exposing a secret. */
export function signupReadiness() {
  const s = metaConfigStatus();
  return { ready: s.ok, missing: s.missing };
}

// ── Embedded Signup: state (CSRF) ─────────────────────────────────────────────────────────────────────────────────────

/** Starts a sign-up attempt. The browser gets a random value (and the public app settings Meta's pop-up needs); only its hash is stored. */
export async function startSignup(orgId: string, userId: string) {
  const s = metaConfigStatus();
  if (!s.config) throw new WaError(503, 'WhatsApp is not set up on this server yet. A platform administrator must add the Meta app settings.', 'not_configured');
  const state = crypto.randomBytes(32).toString('base64url');
  await prisma.whatsAppOAuthState.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 24 * 3_600_000) } } }).catch(() => null);
  await prisma.whatsAppOAuthState.create({ data: { orgId, userId, stateHash: sha256(state), expiresAt: new Date(Date.now() + STATE_TTL_MS) } });
  // What the Meta pop-up is launched with is decided here, never by the browser. Business-app (coexistence) onboarding is switched off: it is on by default in v5, and is not supported yet.
  const coexistence = coexistenceEnabled();
  const extras = { setup: {}, version: s.config.signupVersion, ...(coexistence ? {} : { features: [{ name: 'whatsapp_business_app_onboarding', enabled: false }] }) };
  return { state, appId: s.config.appId, configId: s.config.configId, graphVersion: s.config.graphVersion, extras, coexistence };
}

/** Single use: succeeds once, only for the person and workspace it was issued to, only before it expires. */
async function consumeState(orgId: string, userId: string, state: unknown): Promise<void> {
  if (typeof state !== 'string' || state.length < 20 || state.length > 200) throw new WaError(400, 'This sign-up attempt is not valid. Start again.', 'invalid_state');
  const r = await prisma.whatsAppOAuthState.updateMany({ where: { stateHash: sha256(state), orgId, userId, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
  if (r.count !== 1) throw new WaError(400, 'This sign-up attempt expired or was already used. Start again.', 'invalid_state');
}

// ── Completing a sign-up ─────────────────────────────────────────────────────────────────────────────────────────────

/** A number being connected here must not already belong to the older manual connection (organization or personal), in this or any workspace. */
async function assertNotLegacy(phoneNumberIds: string[]) {
  for (const id of phoneNumberIds) {
    const org = await prisma.orgIntegration.findFirst({ where: { provider: 'wa', meta: { path: '$.phoneNumberId', equals: id } }, select: { id: true } });
    const user = await prisma.userSettings.findFirst({ where: { waPhoneNumberId: id }, select: { id: true } });
    if (org || user) throw new WaError(409, 'This number is already connected through the older manual WhatsApp setup (for campaigns). Remove it there first, then connect it here.', 'legacy_in_use');
  }
}

function graphToWa(e: unknown): never {
  if (e instanceof WaGraphError) {
    if (e.kind === 'config') throw new WaError(503, 'WhatsApp is not set up on this server yet.', 'not_configured');
    if (e.kind === 'auth') throw new WaError(400, 'Meta did not accept the authorization. Start the sign-up again.', 'meta_auth');
    if (e.kind === 'permission') throw new WaError(403, 'Meta did not allow RUNVAX to use that account. Make sure you granted both WhatsApp permissions.', 'meta_permission');
    if (e.kind === 'rate') throw new WaError(429, 'Meta is limiting requests right now. Try again in a minute.', 'meta_rate');
    if (e.kind === 'transient') throw new WaError(502, 'Could not reach Meta. Nothing was saved. Try again.', 'meta_unreachable');
    throw new WaError(400, `Meta refused the request: ${e.message}`, 'meta_invalid');
  }
  throw e;
}

export interface SignupInput { state?: unknown; code?: unknown; wabaId?: unknown; phoneNumberId?: unknown }

/** Six digits, random. Meta calls this the number's two-step verification PIN. */
const newPin = () => String(crypto.randomInt(100000, 1000000));

/**
 * Meta's Tech Provider steps include registering the customer's number for the Cloud API with a PIN. RUNVAX sets the PIN and keeps it sealed so the number can be registered again.
 * A failure does not undo the connection: it is reported as "needs action" so the owner sees why messages cannot be sent yet.
 */
async function registerNumbers(token: string, phones: PhoneInfo[]): Promise<{ pins: Map<string, string>; failed: string[] }> {
  const pins = new Map<string, string>(); const failed: string[] = [];
  for (const p of phones) {
    if (p.status === 'CONNECTED' || p.isOnBizApp) continue; // Meta already reports it as live; a number that is also in the Business app is NOT registered (Meta's coexistence steps say to skip registration)
    const pin = newPin();
    try { await registerPhone(token, p.id, pin); pins.set(p.id, pin); } catch (e) { failed.push(e instanceof WaGraphError ? `meta_${e.code ?? e.status}` : 'register_failed'); }
  }
  return { pins, failed };
}

/**
 * The server side of Embedded Signup. The browser supplies a code and what it CLAIMS (account and number ids); none of that is trusted:
 * the code is exchanged here, Meta is asked what the resulting token really is, and the account and number are read back from Meta WITH that token,
 * which only works for accounts the customer actually granted. If the browser did not say which account, the token decides, but only when it covers exactly one.
 * Nothing is saved until every check has passed and the webhook subscription succeeded. Connecting an account again simply refreshes it.
 */
export async function completeSignup(orgId: string, userId: string, input: SignupInput) {
  await consumeState(orgId, userId, input.state);
  const code = typeof input.code === 'string' ? input.code.trim() : '';
  let wabaId = input.wabaId == null || input.wabaId === '' ? '' : String(input.wabaId).trim(); const wantPhone = input.phoneNumberId == null || input.phoneNumberId === '' ? null : String(input.phoneNumberId).trim();
  if (!code || code.length > 2000) throw new WaError(400, 'Meta did not return an authorization code. Start again and press Finish on the last Meta screen.', 'missing_code');
  if (wabaId && !ID.test(wabaId)) throw new WaError(400, 'The WhatsApp Business Account was not reported correctly. Start again.', 'bad_waba');
  if (wantPhone && !ID.test(wantPhone)) throw new WaError(400, 'The phone number was not reported correctly. Start again.', 'bad_phone');
  const cfg = metaConfigStatus().config; if (!cfg) throw new WaError(503, 'WhatsApp is not set up on this server yet.', 'not_configured');

  let token: string, expires: Date | null, waba: Awaited<ReturnType<typeof getWaba>>, phones: PhoneInfo[];
  try {
    const ex = await exchangeCode(code); token = ex.accessToken;
    const info = await inspectToken(token);
    if (!info.valid || info.appId !== cfg.appId) throw new WaError(400, 'Meta says this authorization does not belong to RUNVAX. Start again.', 'wrong_app');
    if (info.scopes.length && REQUIRED_SCOPES.some((s) => !info.scopes.includes(s))) throw new WaError(403, 'Both WhatsApp permissions must be granted. Start again and keep them switched on.', 'missing_scope');
    // When Meta says which accounts the token manages, the claimed account must be one of them.
    if (wabaId && info.wabaIds.length && !info.wabaIds.includes(wabaId)) throw new WaError(403, 'That WhatsApp Business Account is not covered by this authorization.', 'waba_not_authorized');
    if (!wabaId) {
      if (info.wabaIds.length === 1) wabaId = info.wabaIds[0];
      else throw new WaError(400, info.wabaIds.length > 1 ? 'More than one WhatsApp account was shared. Connect one at a time.' : 'Meta did not say which WhatsApp account was connected. Start again.', info.wabaIds.length > 1 ? 'ambiguous_waba' : 'bad_waba');
    }
    expires = info.expiresAt ?? (ex.expiresIn ? new Date(Date.now() + ex.expiresIn * 1000) : null);
    // The decisive proof, whatever Meta reports above: reading the account with THIS token only works for accounts it was granted.
    waba = await getWaba(token, wabaId);
    phones = await listPhoneNumbers(token, wabaId);
  } catch (e) { return graphToWa(e); }

  const chosen = wantPhone ? phones.filter((p) => p.id === wantPhone) : phones;
  if (wantPhone && !chosen.length) throw new WaError(400, 'That phone number is not on this WhatsApp Business Account.', 'phone_not_in_waba');
  if (!chosen.length) throw new WaError(400, 'This WhatsApp Business Account has no phone number yet. Add one in Meta, then connect again.', 'no_phone');

  const holder = await prisma.whatsAppConnection.findUnique({ where: { liveKey: wabaId } });
  if (holder && holder.orgId !== orgId) throw new WaError(409, 'This WhatsApp Business Account is already connected to another workspace. An account can belong to one workspace at a time.', 'already_connected');
  for (const p of chosen) {
    const taken = await prisma.whatsAppPhoneNumber.findUnique({ where: { liveKey: p.id } });
    if (taken && taken.orgId !== orgId) throw new WaError(409, 'This number is already connected to another workspace.', 'already_connected');
  }
  await assertNotLegacy(chosen.map((p) => p.id));
  // The decisive check on a number that is also used in the WhatsApp Business app comes from Meta here, never from the browser's claim.
  if (chosen.some((p) => p.isOnBizApp) && !coexistenceEnabled()) throw new WaError(400, 'That number is also used in the WhatsApp Business app. Connecting a number that stays in the app is not switched on yet; use a number that is not in the app.', 'business_app');

  try { await subscribeApp(token, wabaId); } catch (e) { return graphToWa(e); }
  const reg = await registerNumbers(token, chosen);

  const data = { wabaName: waba.name?.slice(0, 190) ?? null, sealedToken: sealToken(token), tokenExpiresAt: expires, status: reg.failed.length ? 'requires_action' : 'connected', businessVerification: waba.businessVerification?.slice(0, 40) ?? null, connectedById: userId, lastSyncAt: new Date(), lastErrorAt: reg.failed.length ? new Date() : null, lastErrorCode: reg.failed.length ? `register_${reg.failed[0]}`.slice(0, 40) : null, disconnectedAt: null };
  try {
    const out = await prisma.$transaction(async (tx) => {
      const conn = holder ? await tx.whatsAppConnection.update({ where: { id: holder.id }, data }) : await tx.whatsAppConnection.create({ data: { orgId, wabaId, liveKey: wabaId, ...data } });
      for (const p of chosen) {
        const f = { orgId, connectionId: conn.id, phoneNumberId: p.id, liveKey: p.id, displayPhone: p.displayPhone?.slice(0, 40) ?? null, verifiedName: p.verifiedName?.slice(0, 190) ?? null, coexistence: p.isOnBizApp, qualityRating: p.qualityRating?.slice(0, 16) ?? null, messagingTier: p.messagingTier?.slice(0, 32) ?? null, metaStatus: (reg.pins.has(p.id) ? 'CONNECTED' : p.status)?.slice(0, 32) ?? null, lastSyncAt: new Date() };
        const pin = reg.pins.get(p.id);
        await tx.whatsAppPhoneNumber.upsert({ where: { liveKey: p.id }, create: { ...f, ...(pin ? { sealedPin: seal(pin) } : {}) }, update: { ...f, orgId: undefined, ...(pin ? { sealedPin: seal(pin) } : {}) } });
      }
      return { conn, reconnected: !!holder };
    });
    await audit(orgId, { userId }, out.reconnected ? 'integration.whatsapp.reconnected' : 'integration.whatsapp.connected', out.conn, { wabaId, phones: chosen.length, registered: reg.pins.size, registrationFailed: reg.failed.length });
    return { connection: publicConnection(out.conn, await prisma.whatsAppPhoneNumber.findMany({ where: { connectionId: out.conn.id, liveKey: { not: null } } })), reconnected: out.reconnected, ...(reg.failed.length ? { warning: 'Connected, but Meta would not register the number for sending yet. Check the number in WhatsApp Manager, then connect again.' } : {}) };
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw new WaError(409, 'This account was just connected elsewhere. Reload and check.', 'already_connected');
    throw e;
  }
}

// ── Reading, syncing, disconnecting ──────────────────────────────────────────────────────────────────────────────────

export async function listConnections(orgId: string) {
  const conns = await prisma.whatsAppConnection.findMany({ where: { orgId, status: { not: 'disconnected' } }, orderBy: { createdAt: 'desc' } });
  const phones = conns.length ? await prisma.whatsAppPhoneNumber.findMany({ where: { orgId, connectionId: { in: conns.map((c) => c.id) }, liveKey: { not: null } } }) : [];
  return conns.map((c) => publicConnection(c, phones.filter((p) => p.connectionId === c.id)));
}
export async function getConnection(orgId: string, id: string) {
  const c = await mustGet(orgId, id);
  return publicConnection(c, await prisma.whatsAppPhoneNumber.findMany({ where: { connectionId: c.id, liveKey: { not: null } } }));
}

/** A rejected token means the owner must authorize again; everything else is recorded as "needs attention" without changing a working connection. */
export async function flagConnection(c: WhatsAppConnection, e: unknown) {
  const g = e instanceof WaGraphError ? e : null;
  const reauth = g?.kind === 'auth';
  await prisma.whatsAppConnection.update({ where: { id: c.id }, data: { lastErrorAt: new Date(), lastErrorCode: (reauth ? 'token_invalid' : `meta_${g?.code ?? g?.status ?? 'error'}`).slice(0, 40), ...(reauth ? { status: 'reauth_required' } : {}) } });
  if (reauth) await audit(c.orgId, { userId: null }, 'whatsapp.reauth_required', c, { code: g?.code ?? null }, 'failure');
}

/** Asks Meta for the account's and numbers' current details (name, quality, limits, verification). Real values only: whatever Meta does not report stays empty. */
export async function syncConnection(orgId: string, _userId: string, id: string) {
  const c = await mustGet(orgId, id); const token = openToken(c);
  if (!token) throw new WaError(409, 'This connection has no authorization stored. Connect again.', 'reauth_required');
  try {
    const [waba, phones] = await Promise.all([getWaba(token, c.wabaId), listPhoneNumbers(token, c.wabaId)]);
    const have = await prisma.whatsAppPhoneNumber.findMany({ where: { connectionId: c.id, liveKey: { not: null } } });
    for (const row of have) {
      const m = phones.find((p) => p.id === row.phoneNumberId); if (!m) { await prisma.whatsAppPhoneNumber.update({ where: { id: row.id }, data: { metaStatus: 'NOT_FOUND', lastSyncAt: new Date() } }); continue; }
      await prisma.whatsAppPhoneNumber.update({ where: { id: row.id }, data: { coexistence: m.isOnBizApp, displayPhone: m.displayPhone?.slice(0, 40) ?? row.displayPhone, verifiedName: m.verifiedName?.slice(0, 190) ?? row.verifiedName, qualityRating: m.qualityRating?.slice(0, 16) ?? null, messagingTier: m.messagingTier?.slice(0, 32) ?? null, metaStatus: m.status?.slice(0, 32) ?? null, lastSyncAt: new Date() } });
    }
    const u = await prisma.whatsAppConnection.update({ where: { id: c.id }, data: { wabaName: waba.name?.slice(0, 190) ?? c.wabaName, businessVerification: waba.businessVerification?.slice(0, 40) ?? null, lastSyncAt: new Date(), ...(c.status === 'requires_action' || c.status === 'failed' ? { status: 'connected' } : {}), ...(c.lastErrorCode === 'token_invalid' ? { lastErrorAt: null, lastErrorCode: null } : {}) } });
    return publicConnection(u, await prisma.whatsAppPhoneNumber.findMany({ where: { connectionId: c.id, liveKey: { not: null } } }));
  } catch (e) {
    if (e instanceof WaGraphError) { await flagConnection(c, e); return graphToWa(e); }
    throw e;
  }
}

/**
 * Stops RUNVAX receiving this account's events, wipes the stored authorization and frees the account and numbers for another connection.
 * Conversations and history stay. Meta's own grant is removed by unsubscribing; the owner can also remove RUNVAX under Business Settings in Meta.
 */
export async function disconnectConnection(orgId: string, userId: string, id: string) {
  const c = await mustGet(orgId, id); const token = openToken(c); let unsubscribed = false;
  if (token) { try { await unsubscribeApp(token, c.wabaId); unsubscribed = true; } catch { /* the token may already be revoked: the local wipe below is what matters */ } }
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const phones = await tx.whatsAppPhoneNumber.findMany({ where: { connectionId: c.id }, select: { id: true } });
    await tx.whatsAppDeployment.updateMany({ where: { phoneRowId: { in: phones.map((p) => p.id) }, deletedAt: null, status: 'active' }, data: { status: 'paused', activeKey: null, lastErrorAt: new Date(), lastErrorCode: 'disconnected' } });
    await tx.whatsAppPhoneNumber.updateMany({ where: { connectionId: c.id }, data: { liveKey: null } });
    await tx.whatsAppConnection.update({ where: { id: c.id }, data: { sealedToken: null, tokenExpiresAt: null, liveKey: null, status: 'disconnected', disconnectedAt: new Date() } });
  });
  await audit(orgId, { userId }, 'integration.whatsapp.disconnected', c, { unsubscribed });
  return { ok: true, unsubscribed };
}

export { redactMeta };
