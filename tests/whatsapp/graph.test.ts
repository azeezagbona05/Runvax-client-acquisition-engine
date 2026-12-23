/** WhatsApp Graph client: configuration, version handling, secret redaction, error classification and request shape, against a fake transport. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { exchangeCode, getWaba, inspectToken, listPhoneNumbers, metaConfigStatus, redactMeta, registerPhone, setGraphTransport, subscribeApp, unsubscribeApp, WaGraphError, type GraphRequest } from '@/lib/whatsapp/graph';

const ENV = { META_APP_ID: '1234567890', META_APP_SECRET: 'sekret_value_0123456789abcdef', META_GRAPH_VERSION: 'v99.0', META_EMBEDDED_SIGNUP_CONFIG_ID: '555000111' };
let saved: Record<string, string | undefined>; let seen: Array<{ req: GraphRequest; version: string }>;
const fake = (answer: (r: GraphRequest) => { status: number; json: unknown }) => setGraphTransport(async (req, version) => { seen.push({ req, version }); return answer(req); });

beforeEach(() => { saved = {}; for (const k of [...Object.keys(ENV), 'META_WEBHOOK_VERIFY_TOKEN']) { saved[k] = process.env[k]; delete process.env[k]; } Object.assign(process.env, ENV); seen = []; });
afterEach(() => { setGraphTransport(null); for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });

describe('configuration', () => {
  it('names every missing setting and never invents a Graph version', () => {
    for (const k of Object.keys(ENV)) delete process.env[k];
    const s = metaConfigStatus(); expect(s.ok).toBe(false); expect(s.config).toBeNull();
    expect(s.missing).toEqual(expect.arrayContaining(['META_APP_ID', 'META_APP_SECRET', 'META_GRAPH_VERSION', 'META_EMBEDDED_SIGNUP_CONFIG_ID']));
  });
  it('rejects a malformed version', () => { process.env.META_GRAPH_VERSION = 'latest'; expect(metaConfigStatus().ok).toBe(false); });
  it('accepts a full configuration', () => { const s = metaConfigStatus(); expect(s.ok).toBe(true); expect(s.config?.graphVersion).toBe('v99.0'); });
  it('refuses to call Meta when not configured', async () => {
    delete process.env.META_GRAPH_VERSION; fake(() => ({ status: 200, json: {} }));
    await expect(getWaba('tok', '123456')).rejects.toMatchObject({ kind: 'config' }); expect(seen).toHaveLength(0);
  });
});

describe('requests', () => {
  it('uses the configured version, and sends the customer token in a header, never in the query', async () => {
    fake(() => ({ status: 200, json: { id: '9001', name: 'Acme', business_verification_status: 'verified' } }));
    const w = await getWaba('EAAB1234567890123456789012345', '9001');
    expect(w).toEqual({ id: '9001', name: 'Acme', businessVerification: 'verified' });
    expect(seen[0].version).toBe('v99.0'); expect(seen[0].req.token).toBe('EAAB1234567890123456789012345');
    expect(JSON.stringify(seen[0].req.query ?? {})).not.toContain('EAAB');
  });
  it('exchanges a code on the server with the app credentials', async () => {
    fake(() => ({ status: 200, json: { access_token: 'EAAtoken00000000000000000', expires_in: 5000 } }));
    expect(await exchangeCode('thecode')).toEqual({ accessToken: 'EAAtoken00000000000000000', expiresIn: 5000 });
    expect(seen[0].req.path).toBe('oauth/access_token'); expect(seen[0].req.query).toMatchObject({ client_id: ENV.META_APP_ID, code: 'thecode' });
  });
  it('rejects a response with no token', async () => { fake(() => ({ status: 200, json: {} })); await expect(exchangeCode('c')).rejects.toBeInstanceOf(WaGraphError); });
  it('reads which accounts a token may manage from granular scopes', async () => {
    fake(() => ({ status: 200, json: { data: { is_valid: true, app_id: ENV.META_APP_ID, expires_at: 2_000_000_000, scopes: ['whatsapp_business_messaging'], granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: ['111', '222'] }, { scope: 'business_management', target_ids: ['999'] }] } } }));
    const t = await inspectToken('tok');
    expect(t.valid).toBe(true); expect(t.wabaIds).toEqual(['111', '222']); expect(t.scopes).toEqual(expect.arrayContaining(['whatsapp_business_management', 'whatsapp_business_messaging']));
    expect(seen[0].req.query?.access_token).toBe(`${ENV.META_APP_ID}|${ENV.META_APP_SECRET}`); // the app token authorises the inspection; it is sent, not stored
  });
  it('lists numbers with Meta’s own fields and leaves unreported ones empty', async () => {
    fake(() => ({ status: 200, json: { data: [{ id: '77', display_phone_number: '+1 555 0100', verified_name: 'Acme', quality_rating: 'GREEN' }, { nope: true }] } }));
    const p = await listPhoneNumbers('tok', '9001');
    expect(p).toHaveLength(1); expect(p[0]).toMatchObject({ id: '77', qualityRating: 'GREEN', messagingTier: null, status: null });
  });
  it('subscribes, unsubscribes and registers with the documented methods', async () => {
    fake(() => ({ status: 200, json: { success: true } }));
    await subscribeApp('t', '9001'); await unsubscribeApp('t', '9001'); await registerPhone('t', '77', '123456');
    expect(seen.map((s) => `${s.req.method} ${s.req.path}`)).toEqual(['POST 9001/subscribed_apps', 'DELETE 9001/subscribed_apps', 'POST 77/register']);
    expect(seen[2].req.body).toEqual({ messaging_product: 'whatsapp', pin: '123456' });
  });
});

describe('errors', () => {
  const err = (status: number, code: number, message = 'bad') => () => ({ status, json: { error: { message, code } } });
  it.each([[400, 190, 'auth'], [401, 0, 'auth'], [400, 102, 'auth'], [400, 4, 'rate'], [429, 0, 'rate'], [400, 80007, 'rate'], [400, 200, 'permission'], [403, 0, 'permission'], [500, 0, 'transient'], [400, 100, 'invalid']] as const)('status %i code %i is %s', async (status, code, kind) => {
    fake(err(status, code)); await expect(getWaba('t', '123456')).rejects.toMatchObject({ kind });
  });
  it('turns a network failure into a transient error', async () => {
    setGraphTransport(async () => { throw new Error('socket hang up'); });
    await expect(getWaba('t', '123456')).rejects.toMatchObject({ kind: 'transient', status: 0 });
  });
  it('scrubs tokens, secrets and codes from messages', async () => {
    fake(err(400, 100, 'Invalid token EAAGm0PX4ZCpsBAxxxxxxxxxxxxxxxxxxxxxxxxxxx for access_token=abc123secret&client_secret=zzz and Bearer EAAGm0PX4ZCpsBAxxxxxxxxxxxxxxxxxxxxxxxxxxx'));
    const e = (await getWaba('t', '123456').then(() => null, (x) => x)) as Error;
    expect(e.message).not.toMatch(/EAAGm0|abc123secret|zzz/); expect(e.message).toContain('[redacted]');
  });
  it('redacts the app token', () => { expect(redactMeta('x 1234567890|sekret_value_0123456789abcdef y')).toBe('x [app-token] y'); });
});
