/**
 * WhatsApp Bot Studio, Phase 1, on a REAL disposable MySQL with a fake Meta (no network):
 * the sign-up state (CSRF), the server-side checks that make a forged account id useless, one-workspace-per-account, the older manual
 * WhatsApp setup, the token never leaving the server, reconnect / disconnect, sync and re-authorization, and deployments (agent rules,
 * one live agent per number, agent deletion, organization isolation).
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { open as openSealedForTest } from '@/lib/integrations/crypto';
import { setGraphTransport, type GraphRequest } from '@/lib/whatsapp/graph';
import { completeSignup, disconnectConnection, getConnection, listConnections, openToken, startSignup, syncConnection, WaError } from '@/lib/whatsapp/connections';
import { activateDeployment, createDeployment, deleteDeployment, detachDeploymentsFromAgent, listAssignableAgents, listDeployments, pauseDeployment, updateDeployment } from '@/lib/whatsapp/deployments';

const APP = '4242424242';
const ENV = { META_APP_ID: APP, META_APP_SECRET: 'wa_test_secret_0123456789abcdef', META_GRAPH_VERSION: 'v99.0', META_EMBEDDED_SIGNUP_CONFIG_ID: '777' };
const U = { aOwner: 'u_wa_a_owner', bOwner: 'u_wa_b_owner' };
let orgA = '', orgB = '', agentA = '', agentDraftA = '', agentB = '';

/** What the fake Meta knows. A code maps to a token; a token maps to what it may manage. */
const meta = { registered: [] as Array<{ id: string; pin: string }>, registerFails: false, codes: {} as Record<string, string>, tokens: {} as Record<string, { valid: boolean; appId: string; scopes: string[]; wabas: string[]; expiresAt?: number; hideGranular?: boolean }>, wabas: {} as Record<string, { name: string; verification: string }>, phones: {} as Record<string, Array<Record<string, unknown>>>, subscribeFails: false, unsubscribeFails: false, rejectToken: false, calls: [] as string[] };
const ph = (id: string, display = '+1 555 0100', quality = 'GREEN', status = 'CONNECTED') => ({ id, display_phone_number: display, verified_name: 'Acme Ltd', quality_rating: quality, messaging_limit_tier: 'TIER_1K', status });
function fakeMeta(req: GraphRequest) {
  meta.calls.push(`${req.method} ${req.path}`);
  const err = (status: number, code: number, message: string) => ({ status, json: { error: { message, code } } });
  if (req.path === 'oauth/access_token') { const t = meta.codes[req.query?.code ?? '']; return t ? { status: 200, json: { access_token: t, expires_in: 5184000 } } : err(400, 100, 'Invalid verification code'); }
  if (req.path === 'debug_token') { const t = meta.tokens[req.query?.input_token ?? '']; return t ? { status: 200, json: { data: { is_valid: t.valid, app_id: t.appId, expires_at: t.expiresAt, scopes: t.scopes, ...(t.hideGranular ? {} : { granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: t.wabas }] }) } } } : err(400, 190, 'bad token'); }
  const tok = meta.tokens[req.token ?? '']; if (!tok || meta.rejectToken) return err(400, 190, `Error validating access token ${req.token}`);
  let m;
  if ((m = /^(\d+)\/subscribed_apps$/.exec(req.path))) { if (req.method === 'POST') return meta.subscribeFails ? err(400, 100, 'cannot subscribe') : { status: 200, json: { success: true } }; return meta.unsubscribeFails ? err(400, 190, 'token revoked') : { status: 200, json: { success: true } }; }
  if ((m = /^(\d+)\/register$/.exec(req.path))) { if (meta.registerFails) return err(400, 133005, 'Two step verification PIN mismatch'); meta.registered.push({ id: m[1], pin: String((req.body as { pin: string }).pin) }); return { status: 200, json: { success: true } }; }
  if ((m = /^(\d+)\/phone_numbers$/.exec(req.path))) return tok.wabas.includes(m[1]) ? { status: 200, json: { data: meta.phones[m[1]] ?? [] } } : err(403, 200, 'no access');
  if ((m = /^(\d+)$/.exec(req.path))) { const w = meta.wabas[m[1]]; return w && tok.wabas.includes(m[1]) ? { status: 200, json: { id: m[1], name: w.name, business_verification_status: w.verification } } : err(403, 200, 'no access'); }
  return err(404, 100, 'unknown');
}
const goodToken = (name: string, wabas: string[], extra: Partial<(typeof meta.tokens)[string]> = {}) => { meta.tokens[name] = { valid: true, appId: APP, scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'], wabas, expiresAt: 2_000_000_000, ...extra }; };

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'wac-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) {
    await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.whatsAppDeployment.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.whatsAppPhoneNumber.deleteMany({ where: { orgId: { in: orgs } } });
    await prisma.whatsAppConnection.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.whatsAppOAuthState.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.orgIntegration.deleteMany({ where: { orgId: { in: orgs } } });
    await prisma.customAgent.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.membership.deleteMany({ where: { orgId: { in: orgs } } });
  }
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'wac-' } } });
  await prisma.userSettings.deleteMany({ where: { userId: { startsWith: 'u_wa_' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_wa_' } } });
}
const mkAgent = (orgId: string, userId: string, name: string, status: string, kind = 'assistant') => prisma.customAgent.create({ data: { userId, orgId, kind, name, status, publicKey: 'rva_' + Math.random().toString(36).slice(2) + Date.now(), config: {} } }).then((a) => a.id);
const rejects = async (p: Promise<unknown>, status: number, code?: string) => { const e = (await p.then(() => null, (x) => x)) as WaError | null; expect(e).toBeInstanceOf(WaError); expect(e!.status).toBe(status); if (code) expect(e!.code).toBe(code); return e!; };

/** A complete, valid sign-up: fresh state, fresh code, token that really manages the account. */
async function signup(org: string, user: string, over: { waba?: string; phone?: string | null; token?: string } = {}) {
  const waba = over.waba ?? '1000001'; const token = over.token ?? `EAA_${waba}_${Math.random().toString(36).slice(2).padEnd(20, 'x')}`; const code = `code_${Math.random().toString(36).slice(2)}`;
  meta.codes[code] = token; if (!meta.tokens[token]) goodToken(token, [waba]); meta.wabas[waba] ??= { name: `WABA ${waba}`, verification: 'verified' }; meta.phones[waba] ??= [ph(`${waba}9`)];
  const { state } = await startSignup(org, user);
  return { state, code, token, waba, phone: over.phone === undefined ? `${waba}9` : over.phone };
}
const run = async (org: string, user: string, over: Parameters<typeof signup>[2] = {}) => { const s = await signup(org, user, over); return { s, out: await completeSignup(org, user, { state: s.state, code: s.code, wabaId: s.waba, phoneNumberId: s.phone }) }; };

let savedEnv: Record<string, string | undefined> = {};
beforeAll(async () => {
  for (const k of Object.keys(ENV)) savedEnv[k] = process.env[k]; Object.assign(process.env, ENV);
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@wa.test`, name: id, emailVerified: new Date() } });
  const mk = async (slug: string, owner: string) => { const o = await prisma.organization.create({ data: { name: slug, slug: `wac-${slug}`, kind: 'business' } }); await prisma.membership.create({ data: { orgId: o.id, userId: owner, role: 'owner', status: 'active' } }); return o.id; };
  orgA = await mk('a', U.aOwner); orgB = await mk('b', U.bOwner);
  agentA = await mkAgent(orgA, U.aOwner, 'Receptionist A', 'active'); agentDraftA = await mkAgent(orgA, U.aOwner, 'Draft A', 'draft'); agentB = await mkAgent(orgB, U.bOwner, 'Receptionist B', 'active');
});
afterAll(async () => { setGraphTransport(null); await wipe(); for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
beforeEach(async () => {
  Object.assign(process.env, ENV);
  meta.codes = {}; meta.tokens = {}; meta.wabas = {}; meta.phones = {}; meta.subscribeFails = false; meta.unsubscribeFails = false; meta.rejectToken = false; meta.registerFails = false; meta.registered = []; meta.calls = []; delete process.env.WHATSAPP_COEXISTENCE;
  setGraphTransport(async (req) => fakeMeta(req));
  for (const t of ['whatsAppDeployment', 'whatsAppPhoneNumber', 'whatsAppConnection', 'whatsAppOAuthState'] as const) await (prisma[t] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { orgId: { in: [orgA, orgB] } } });
  await prisma.orgIntegration.deleteMany({ where: { orgId: { in: [orgA, orgB] } } }); await prisma.userSettings.deleteMany({ where: { userId: { startsWith: 'u_wa_' } } });
  await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: [orgA, orgB] } } });
  await prisma.customAgent.updateMany({ where: { id: agentA }, data: { status: 'active' } });
});

describe('sign-up state (CSRF)', () => {
  it('is not offered until the Meta app is configured, and says what is missing', async () => {
    delete process.env.META_APP_SECRET; await rejects(startSignup(orgA, U.aOwner), 503, 'not_configured');
  });
  it('stores only a hash, and exposes only the public app settings', async () => {
    const r = await startSignup(orgA, U.aOwner);
    expect(r).toEqual({ state: expect.any(String), appId: APP, configId: '777', graphVersion: 'v99.0', extras: { setup: {}, version: 'v5', features: [{ name: 'whatsapp_business_app_onboarding', enabled: false }] }, coexistence: false }); // coexistence stays off unless switched on
    expect(JSON.stringify(r)).not.toContain(ENV.META_APP_SECRET);
    const rows = await prisma.whatsAppOAuthState.findMany({ where: { orgId: orgA } }); expect(rows).toHaveLength(1); expect(rows[0].stateHash).not.toBe(r.state); expect(rows[0].stateHash).toHaveLength(64);
  });
  it('can be used once', async () => {
    const s = await signup(orgA, U.aOwner); await completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: s.waba, phoneNumberId: s.phone });
    await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: s.waba, phoneNumberId: s.phone }), 400, 'invalid_state');
  });
  it('cannot be used by another person or another workspace', async () => {
    const s = await signup(orgA, U.aOwner);
    await rejects(completeSignup(orgA, U.bOwner, { state: s.state, code: s.code, wabaId: s.waba }), 400, 'invalid_state');
    await rejects(completeSignup(orgB, U.aOwner, { state: s.state, code: s.code, wabaId: s.waba }), 400, 'invalid_state');
    await completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: s.waba }); // the failed tries did not burn it
  });
  it('expires, and a made-up value is refused', async () => {
    const s = await signup(orgA, U.aOwner); await prisma.whatsAppOAuthState.updateMany({ where: { orgId: orgA }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: s.waba }), 400, 'invalid_state');
    await rejects(completeSignup(orgA, U.aOwner, { state: 'x'.repeat(40), code: s.code, wabaId: s.waba }), 400, 'invalid_state');
    await rejects(completeSignup(orgA, U.aOwner, { code: s.code, wabaId: s.waba }), 400, 'invalid_state');
  });
});

describe('completing a sign-up', () => {
  it('connects, stores real Meta values, seals the token and never returns it', async () => {
    const { s, out } = await run(orgA, U.aOwner);
    expect(out.reconnected).toBe(false); expect(out.connection).toMatchObject({ wabaId: s.waba, wabaName: `WABA ${s.waba}`, status: 'connected', businessVerification: 'verified' });
    expect(out.connection.phones[0]).toMatchObject({ phoneNumberId: `${s.waba}9`, displayPhone: '+1 555 0100', qualityRating: 'GREEN', messagingTier: 'TIER_1K', metaStatus: 'CONNECTED' });
    expect(JSON.stringify(out)).not.toContain(s.token); expect(JSON.stringify(await listConnections(orgA))).not.toContain(s.token);
    const row = await prisma.whatsAppConnection.findFirstOrThrow({ where: { orgId: orgA } });
    expect(row.sealedToken).toBeTruthy(); expect(row.sealedToken).not.toContain(s.token); expect(openToken(row)).toBe(s.token); expect(meta.calls).toContain(`POST ${s.waba}/subscribed_apps`);
  });
  it('rejects an account the token cannot manage, whatever the browser claims', async () => {
    const s = await signup(orgA, U.aOwner); meta.wabas['2000002'] = { name: 'Someone else', verification: 'verified' }; meta.phones['2000002'] = [ph('20000029')];
    await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: '2000002', phoneNumberId: '20000029' }), 403, 'waba_not_authorized');
    expect(await prisma.whatsAppConnection.count({ where: { orgId: orgA } })).toBe(0);
  });
  it('rejects a token for another app, an invalid token, and a missing permission', async () => {
    let s = await signup(orgA, U.aOwner, { token: 'EAA_otherapp_aaaaaaaaaaaaaaaa' }); goodToken('EAA_otherapp_aaaaaaaaaaaaaaaa', ['1000001'], { appId: '999' });
    await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: s.waba }), 400, 'wrong_app');
    s = await signup(orgA, U.aOwner, { token: 'EAA_invalid_aaaaaaaaaaaaaaaaa' }); goodToken('EAA_invalid_aaaaaaaaaaaaaaaaa', ['1000001'], { valid: false });
    await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: s.waba }), 400, 'wrong_app');
    s = await signup(orgA, U.aOwner, { token: 'EAA_noscope_aaaaaaaaaaaaaaaaa' }); goodToken('EAA_noscope_aaaaaaaaaaaaaaaaa', ['1000001'], { scopes: ['whatsapp_business_management'] });
    await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: s.waba }), 403, 'missing_scope');
  });
  it('rejects a bad code, malformed ids, and a number that is not on the account', async () => {
    let s = await signup(orgA, U.aOwner); await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: 'wrong', wabaId: s.waba }), 400);
    s = await signup(orgA, U.aOwner); await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: 'abc; drop' }), 400, 'bad_waba');
    s = await signup(orgA, U.aOwner); await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: s.waba, phoneNumberId: '55555' }), 400, 'phone_not_in_waba');
    s = await signup(orgA, U.aOwner); await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: '', wabaId: s.waba }), 400, 'missing_code');
  });
  it('saves nothing when the webhook subscription fails', async () => {
    const s = await signup(orgA, U.aOwner); meta.subscribeFails = true;
    await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: s.waba, phoneNumberId: s.phone }), 400, 'meta_invalid');
    expect(await prisma.whatsAppConnection.count({ where: { orgId: orgA } })).toBe(0); expect(await prisma.whatsAppPhoneNumber.count({ where: { orgId: orgA } })).toBe(0);
  });
  it('does not leak the token in the error, the audit log or the stored rows', async () => {
    const s = await signup(orgA, U.aOwner); meta.rejectToken = true;
    const e = await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: s.waba }), 400); expect(e.message).not.toContain(s.token);
    meta.rejectToken = false; const ok = await signup(orgA, U.aOwner); await completeSignup(orgA, U.aOwner, { state: ok.state, code: ok.code, wabaId: ok.waba });
    expect(JSON.stringify(await prisma.orgAuditLog.findMany({ where: { orgId: orgA } }))).not.toContain(ok.token);
  });
  it('an account belongs to one workspace at a time', async () => {
    await run(orgA, U.aOwner, { waba: '3000003' });
    const s = await signup(orgB, U.bOwner, { waba: '3000003' }); await rejects(completeSignup(orgB, U.bOwner, { state: s.state, code: s.code, wabaId: s.waba, phoneNumberId: s.phone }), 409, 'already_connected');
  });
  it('a number already live in another workspace cannot be taken', async () => {
    await run(orgA, U.aOwner, { waba: '3100003' });
    meta.phones['3200003'] = [ph('31000039')]; // same number id appears on a different account (as after a migration)
    const s = await signup(orgB, U.bOwner, { waba: '3200003' }); meta.phones['3200003'] = [ph('31000039')];
    await rejects(completeSignup(orgB, U.bOwner, { state: s.state, code: s.code, wabaId: s.waba, phoneNumberId: '31000039' }), 409, 'already_connected');
  });
  it('refuses a number already used by the older manual WhatsApp setup (organization or personal)', async () => {
    await prisma.orgIntegration.create({ data: { orgId: orgB, provider: 'wa', secret: 'x', meta: { phoneNumberId: '40000049' }, status: 'connected', connectedById: U.bOwner } });
    meta.phones['4000004'] = [ph('40000049')]; let s = await signup(orgA, U.aOwner, { waba: '4000004' }); meta.phones['4000004'] = [ph('40000049')];
    await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: '4000004', phoneNumberId: '40000049' }), 409, 'legacy_in_use');
    await prisma.userSettings.create({ data: { userId: U.aOwner, waPhoneNumberId: '50000059' } });
    meta.phones['5000005'] = [ph('50000059')]; s = await signup(orgA, U.aOwner, { waba: '5000005' }); meta.phones['5000005'] = [ph('50000059')];
    await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: '5000005', phoneNumberId: '50000059' }), 409, 'legacy_in_use');
  });
  it('connecting the same account again refreshes it (one live row, new token)', async () => {
    const first = await run(orgA, U.aOwner, { waba: '6000006' });
    const second = await run(orgA, U.aOwner, { waba: '6000006' });
    expect(second.out.reconnected).toBe(true); expect(second.out.connection.id).toBe(first.out.connection.id);
    expect(await prisma.whatsAppConnection.count({ where: { orgId: orgA, status: 'connected' } })).toBe(1); expect(await prisma.whatsAppPhoneNumber.count({ where: { orgId: orgA, liveKey: { not: null } } })).toBe(1);
    expect(openToken((await prisma.whatsAppConnection.findFirstOrThrow({ where: { orgId: orgA } })))).toBe(second.s.token);
  });
  it('writes security-stream audit events without secrets', async () => {
    await run(orgA, U.aOwner); const rows = await prisma.orgAuditLog.findMany({ where: { orgId: orgA, action: 'integration.whatsapp.connected' } });
    expect(rows).toHaveLength(1); expect(rows[0].actorId).toBe(U.aOwner);
  });
});

describe('which account, and proof of ownership', () => {
  it('works out the account from the token when the browser does not say (Embedded Signup v5 reports it differently)', async () => {
    const s = await signup(orgA, U.aOwner, { waba: '9100001' }); const out = await completeSignup(orgA, U.aOwner, { state: s.state, code: s.code });
    expect(out.connection).toMatchObject({ wabaId: '9100001', status: 'connected' });
  });
  it('refuses to guess when the token covers more than one account, or none is reported', async () => {
    let s = await signup(orgA, U.aOwner, { waba: '9200001' }); goodToken(s.token, ['9200001', '9200002']); await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code }), 400, 'ambiguous_waba');
    s = await signup(orgA, U.aOwner, { waba: '9300001' }); goodToken(s.token, ['9300001'], { hideGranular: true }); await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code }), 400, 'bad_waba');
  });
  it('when Meta does not report which accounts a token manages, reading the account with that token is the proof: own account passes, someone else’s fails', async () => {
    let s = await signup(orgA, U.aOwner, { waba: '9400001' }); goodToken(s.token, ['9400001'], { hideGranular: true });
    expect((await completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: '9400001', phoneNumberId: s.phone })).connection.status).toBe('connected');
    s = await signup(orgA, U.aOwner, { waba: '9500001' }); goodToken(s.token, ['9500001'], { hideGranular: true }); meta.wabas['9600001'] = { name: 'Not theirs', verification: 'verified' }; meta.phones['9600001'] = [ph('96000019')];
    await rejects(completeSignup(orgA, U.aOwner, { state: s.state, code: s.code, wabaId: '9600001', phoneNumberId: '96000019' }), 403);
    expect(await prisma.whatsAppConnection.count({ where: { wabaId: '9600001' } })).toBe(0);
  });
});

describe('registering the number for sending', () => {
  const pending = (waba: string) => { meta.phones[waba] = [ph(`${waba}9`, '+1 555 0100', 'GREEN', 'PENDING')]; };
  it('registers a number that is not live yet with a six-digit PIN, keeps the PIN sealed and never returns it', async () => {
    pending('9700001'); const { out } = await run(orgA, U.aOwner, { waba: '9700001' });
    expect(meta.registered).toHaveLength(1); expect(meta.registered[0].id).toBe('97000019'); expect(meta.registered[0].pin).toMatch(/^\d{6}$/);
    expect(out.connection.status).toBe('connected'); expect(out.connection.phones[0].metaStatus).toBe('CONNECTED'); expect(out).not.toHaveProperty('warning');
    const row = await prisma.whatsAppPhoneNumber.findFirstOrThrow({ where: { phoneNumberId: '97000019' } });
    expect(row.sealedPin).toBeTruthy(); expect(row.sealedPin).not.toContain(meta.registered[0].pin); expect(openSealedForTest(row.sealedPin)).toBe(meta.registered[0].pin);
    expect(JSON.stringify([out, await listConnections(orgA)])).not.toContain(meta.registered[0].pin);
  });
  it('does not touch a number Meta already reports as connected', async () => {
    await run(orgA, U.aOwner, { waba: '9800001' }); expect(meta.registered).toHaveLength(0); expect((await prisma.whatsAppPhoneNumber.findFirstOrThrow({ where: { phoneNumberId: '98000019' } })).sealedPin).toBeNull();
  });
  it('a registration Meta refuses keeps the connection but marks it as needing action, with a clear warning', async () => {
    pending('9900001'); meta.registerFails = true; const { out } = await run(orgA, U.aOwner, { waba: '9900001' });
    expect(out.connection).toMatchObject({ status: 'requires_action', lastErrorCode: 'register_meta_133005' }); expect((out as { warning?: string }).warning).toMatch(/register the number/);
    expect((await prisma.whatsAppPhoneNumber.findFirstOrThrow({ where: { phoneNumberId: '99000019' } })).sealedPin).toBeNull();
    meta.registerFails = false; const again = await run(orgA, U.aOwner, { waba: '9900001' }); expect(again.out.connection.status).toBe('connected'); expect(meta.registered).toHaveLength(1); // connecting again fixes it
  });
});

describe('sync, re-authorization and disconnect', () => {
  it('sync copies what Meta reports now', async () => {
    const { s, out } = await run(orgA, U.aOwner); meta.phones[s.waba] = [ph(`${s.waba}9`, '+1 555 0100', 'YELLOW')]; meta.wabas[s.waba].verification = 'unverified';
    const r = await syncConnection(orgA, U.aOwner, out.connection.id);
    expect(r.phones[0].qualityRating).toBe('YELLOW'); expect(r.businessVerification).toBe('unverified'); expect(r.lastSyncAt).toBeTruthy();
  });
  it('a rejected token flags re-authorization and stops claiming it is connected', async () => {
    const { out } = await run(orgA, U.aOwner); meta.rejectToken = true;
    await rejects(syncConnection(orgA, U.aOwner, out.connection.id), 400, 'meta_auth');
    expect(await getConnection(orgA, out.connection.id)).toMatchObject({ status: 'reauth_required', lastErrorCode: 'token_invalid' });
    expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, action: 'whatsapp.reauth_required' } })).toBe(1);
    meta.rejectToken = false; const again = await run(orgA, U.aOwner, { waba: out.connection.wabaId }); // reconnecting heals it
    expect(again.out.connection.status).toBe('connected'); expect(again.out.connection.lastErrorCode).toBeNull();
  });
  it('disconnect unsubscribes, wipes the token, frees the account and pauses deployments', async () => {
    const { s, out } = await run(orgA, U.aOwner, { waba: '7000007' });
    const d = await createDeployment(orgA, U.aOwner, { phoneRowId: out.connection.phones[0].id, agentId: agentA }); await activateDeployment(orgA, U.aOwner, d.id);
    const r = await disconnectConnection(orgA, U.aOwner, out.connection.id);
    expect(r).toEqual({ ok: true, unsubscribed: true }); expect(meta.calls).toContain(`DELETE ${s.waba}/subscribed_apps`);
    const row = await prisma.whatsAppConnection.findUniqueOrThrow({ where: { id: out.connection.id } }); expect(row.sealedToken).toBeNull(); expect(row.liveKey).toBeNull(); expect(row.status).toBe('disconnected');
    expect(await listConnections(orgA)).toHaveLength(0);
    expect(await prisma.whatsAppDeployment.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ status: 'paused', activeKey: null, lastErrorCode: 'disconnected' });
    const other = await run(orgB, U.bOwner, { waba: '7000007', token: 'EAA_other_aaaaaaaaaaaaaaaaaaa' }); expect(other.out.connection.status).toBe('connected'); // another workspace may now connect it
  });
  it('disconnect still wipes locally when Meta already revoked the token', async () => {
    const { out } = await run(orgA, U.aOwner); meta.unsubscribeFails = true;
    expect(await disconnectConnection(orgA, U.aOwner, out.connection.id)).toEqual({ ok: true, unsubscribed: false });
    expect((await prisma.whatsAppConnection.findUniqueOrThrow({ where: { id: out.connection.id } })).sealedToken).toBeNull();
  });
  it('the same workspace can connect a disconnected account again, keeping history', async () => {
    const a = await run(orgA, U.aOwner, { waba: '7100007' }); await disconnectConnection(orgA, U.aOwner, a.out.connection.id);
    const b = await run(orgA, U.aOwner, { waba: '7100007' }); expect(b.out.reconnected).toBe(false); expect(b.out.connection.id).not.toBe(a.out.connection.id);
    expect(await prisma.whatsAppConnection.count({ where: { orgId: orgA } })).toBe(2);
  });
});

describe('organization isolation', () => {
  it('another workspace sees, syncs and disconnects nothing of ours', async () => {
    const { out } = await run(orgA, U.aOwner);
    expect(await listConnections(orgB)).toHaveLength(0);
    await rejects(getConnection(orgB, out.connection.id), 404); await rejects(syncConnection(orgB, U.bOwner, out.connection.id), 404); await rejects(disconnectConnection(orgB, U.bOwner, out.connection.id), 404);
    expect((await prisma.whatsAppConnection.findUniqueOrThrow({ where: { id: out.connection.id } })).status).toBe('connected');
  });
});

describe('deployments', () => {
  let phoneA = '';
  beforeEach(async () => { const r = await run(orgA, U.aOwner, { waba: '8000008' }); phoneA = r.out.connection.phones[0].id; });
  it('lists only this organization’s chat agents', async () => {
    const ids = (await listAssignableAgents(orgA)).map((a) => a.id); expect(ids).toEqual(expect.arrayContaining([agentA, agentDraftA])); expect(ids).not.toContain(agentB);
    const vis = await mkAgent(orgA, U.aOwner, 'Writer', 'active', 'visibility'); expect((await listAssignableAgents(orgA)).map((a) => a.id)).not.toContain(vis);
  });
  it('rejects another workspace’s agent, a visibility agent and a number it does not own', async () => {
    await rejects(createDeployment(orgA, U.aOwner, { phoneRowId: phoneA, agentId: agentB }), 400, 'bad_agent');
    const vis = await mkAgent(orgA, U.aOwner, 'Writer2', 'active', 'visibility'); await rejects(createDeployment(orgA, U.aOwner, { phoneRowId: phoneA, agentId: vis }), 400, 'bad_agent');
    await rejects(createDeployment(orgB, U.bOwner, { phoneRowId: phoneA, agentId: agentB }), 404);
  });
  it('a draft costs nothing; activation needs an active agent and a healthy connection', async () => {
    const d = await createDeployment(orgA, U.aOwner, { phoneRowId: phoneA, agentId: agentDraftA, name: '  <b>Front</b> desk ' }); expect(d).toMatchObject({ status: 'draft', name: 'Front desk' });
    await rejects(activateDeployment(orgA, U.aOwner, d.id), 400, 'agent_not_active');
    const ok = await createDeployment(orgA, U.aOwner, { phoneRowId: phoneA, agentId: agentA }); expect((await activateDeployment(orgA, U.aOwner, ok.id)).status).toBe('active');
    await prisma.whatsAppConnection.updateMany({ where: { orgId: orgA }, data: { status: 'reauth_required' } });
    await rejects(createDeployment(orgA, U.aOwner, { phoneRowId: phoneA, agentId: agentA }), 409, 'connection_not_ready');
  });
  it('a number has at most one live agent; pausing frees it; one agent may serve two numbers', async () => {
    const d1 = await createDeployment(orgA, U.aOwner, { phoneRowId: phoneA, agentId: agentA }); const d2 = await createDeployment(orgA, U.aOwner, { phoneRowId: phoneA, agentId: agentA, name: 'Second' });
    await activateDeployment(orgA, U.aOwner, d1.id); await rejects(activateDeployment(orgA, U.aOwner, d2.id), 409, 'number_in_use');
    await pauseDeployment(orgA, U.aOwner, d1.id); expect((await activateDeployment(orgA, U.aOwner, d2.id)).status).toBe('active');
    const second = await run(orgA, U.aOwner, { waba: '8100008' }); const d3 = await createDeployment(orgA, U.aOwner, { phoneRowId: second.out.connection.phones[0].id, agentId: agentA });
    expect((await activateDeployment(orgA, U.aOwner, d3.id)).status).toBe('active');
  });
  it('concurrent activations on one number: exactly one wins', async () => {
    const ds = await Promise.all([1, 2, 3].map((i) => createDeployment(orgA, U.aOwner, { phoneRowId: phoneA, agentId: agentA, name: `D${i}` })));
    const res = await Promise.allSettled(ds.map((d) => activateDeployment(orgA, U.aOwner, d.id)));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1); expect(await prisma.whatsAppDeployment.count({ where: { orgId: orgA, status: 'active' } })).toBe(1);
  });
  it('reassigning, editing settings and deleting', async () => {
    const d = await createDeployment(orgA, U.aOwner, { phoneRowId: phoneA, agentId: agentA }); const other = await mkAgent(orgA, U.aOwner, 'Other', 'active');
    expect(await updateDeployment(orgA, U.aOwner, d.id, { agentId: other, name: 'Renamed', settings: { welcomeMessage: '<i>Hello</i> there' } })).toMatchObject({ agentId: other, name: 'Renamed', settings: { welcomeMessage: 'Hello there' } });
    await rejects(updateDeployment(orgA, U.aOwner, d.id, { agentId: agentB }), 400, 'bad_agent');
    await rejects(updateDeployment(orgB, U.bOwner, d.id, { name: 'x' }), 404);
    await activateDeployment(orgA, U.aOwner, d.id); await deleteDeployment(orgA, U.aOwner, d.id);
    expect(await listDeployments(orgA)).toHaveLength(0); const again = await createDeployment(orgA, U.aOwner, { phoneRowId: phoneA, agentId: agentA }); expect((await activateDeployment(orgA, U.aOwner, again.id)).status).toBe('active');
  });
  it('deleting an agent pauses its deployments and says why', async () => {
    const mine = await mkAgent(orgA, U.aOwner, 'Doomed', 'active'); const d = await createDeployment(orgA, U.aOwner, { phoneRowId: phoneA, agentId: mine }); await activateDeployment(orgA, U.aOwner, d.id);
    expect(await detachDeploymentsFromAgent(orgA, mine)).toBe(1);
    expect(await prisma.whatsAppDeployment.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ agentId: null, status: 'paused', activeKey: null, lastErrorCode: 'agent_deleted' });
    expect(await detachDeploymentsFromAgent(null, mine)).toBe(0);
    await rejects(activateDeployment(orgA, U.aOwner, d.id), 400, 'bad_agent');
    expect((await updateDeployment(orgA, U.aOwner, d.id, { agentId: agentA })).agentId).toBe(agentA); // choosing an agent clears the problem
    expect((await prisma.whatsAppDeployment.findUniqueOrThrow({ where: { id: d.id } })).lastErrorCode).toBeNull();
  });
  it('audits every change with the actor', async () => {
    const d = await createDeployment(orgA, U.aOwner, { phoneRowId: phoneA, agentId: agentA }); await activateDeployment(orgA, U.aOwner, d.id); await pauseDeployment(orgA, U.aOwner, d.id);
    const acts = (await prisma.orgAuditLog.findMany({ where: { orgId: orgA, targetType: 'whatsapp_deployment' } })).map((r) => r.action).sort();
    expect(acts).toEqual(['integration.whatsapp.deployment_activated', 'integration.whatsapp.deployment_created', 'integration.whatsapp.deployment_paused']);
  });
});

describe('a number that is also used in the WhatsApp Business app (coexistence)', () => {
  const onApp = (id: string, extra: Record<string, unknown> = {}) => ({ ...ph(id), is_on_biz_app: true, platform_type: 'CLOUD_API', ...extra });
  const setup = (waba: string, phones: unknown[]) => { meta.wabas[waba] = { name: `WABA ${waba}`, verification: 'verified' }; meta.phones[waba] = phones as never; };
  afterAll(() => { delete process.env.WHATSAPP_COEXISTENCE; });

  it('is switched off by default: the launcher opts out, and a number in the app is refused BY THE SERVER whatever the browser claimed (nothing saved, not registered)', async () => {
    const st = await startSignup(orgA, U.aOwner); expect(st.coexistence).toBe(false); expect(st.extras.features).toEqual([{ name: 'whatsapp_business_app_onboarding', enabled: false }]);
    setup('1500001', [onApp('15000019')]); const e = await rejects(run(orgA, U.aOwner, { waba: '1500001' }), 400, 'business_app'); expect(e.message).toMatch(/also used in the WhatsApp Business app/);
    expect(await prisma.whatsAppConnection.count({ where: { wabaId: '1500001' } })).toBe(0); expect(meta.registered).toHaveLength(0);
  });
  it('is only honoured on Embedded Signup v5', async () => {
    process.env.WHATSAPP_COEXISTENCE = '1'; process.env.META_EMBEDDED_SIGNUP_VERSION = 'v4';
    try { expect((await startSignup(orgA, U.aOwner)).coexistence).toBe(false); } finally { delete process.env.META_EMBEDDED_SIGNUP_VERSION; }
  });
  it('when switched on: the launcher stops opting out, the number is connected WITHOUT being registered, and it is marked', async () => {
    process.env.WHATSAPP_COEXISTENCE = '1';
    const st = await startSignup(orgA, U.aOwner); expect(st.coexistence).toBe(true); expect(st.extras.features).toBeUndefined(); expect(st.extras.version).toBe('v5');
    setup('1500002', [onApp('15000029'), ph('15000028', '+1 555 0111', 'GREEN', 'PENDING')]);
    const { out } = await run(orgA, U.aOwner, { waba: '1500002', phone: null });
    expect(out.connection.status).toBe('connected'); expect(meta.registered.map((r) => r.id)).toEqual(['15000028']); // only the ordinary pending number was registered
    const rows = await prisma.whatsAppPhoneNumber.findMany({ where: { connectionId: out.connection.id }, orderBy: { phoneNumberId: 'asc' } });
    expect(rows.map((r) => [r.phoneNumberId, r.coexistence, !!r.sealedPin])).toEqual([['15000028', false, true], ['15000029', true, false]]);
    expect(out.connection.phones.find((p: { phoneNumberId: string }) => p.phoneNumberId === '15000029')).toMatchObject({ coexistence: true });
  });
  it('a sync keeps the marker in step with Meta (a number that left the app is no longer marked)', async () => {
    process.env.WHATSAPP_COEXISTENCE = '1'; setup('1500003', [onApp('15000039')]);
    const { out } = await run(orgA, U.aOwner, { waba: '1500003' }); expect((await prisma.whatsAppPhoneNumber.findFirstOrThrow({ where: { phoneNumberId: '15000039' } })).coexistence).toBe(true);
    meta.phones['1500003'] = [ph('15000039')] as never; await syncConnection(orgA, U.aOwner, out.connection.id);
    expect((await prisma.whatsAppPhoneNumber.findFirstOrThrow({ where: { phoneNumberId: '15000039' } })).coexistence).toBe(false);
  });
});

