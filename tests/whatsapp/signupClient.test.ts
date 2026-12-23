/** The browser side of Embedded Signup, against a fake Meta pop-up: who may talk to us, what is believed, and how each way the pop-up can end is handled. */
import { describe, it, expect, vi } from 'vitest';
import { isFacebookOrigin, parseSignupMessage, runEmbeddedSignup, type Api, type FbSdk, type SignupDeps } from '@/lib/whatsapp/signupClient';

const FB = 'https://www.facebook.com';
const msg = (event: string, data: Record<string, unknown> = {}, type = 'WA_EMBEDDED_SIGNUP') => JSON.stringify({ type, event, data });

describe('origin', () => {
  it('accepts Meta’s own pages and nothing that merely ends the same way', () => {
    expect(isFacebookOrigin('https://www.facebook.com')).toBe(true); expect(isFacebookOrigin('https://facebook.com')).toBe(true); expect(isFacebookOrigin('https://business.facebook.com')).toBe(true);
    for (const bad of ['https://evilfacebook.com', 'https://facebook.com.evil.com', 'http://www.facebook.com', 'https://www.facebook.com.evil.io', 'https://notfacebook.com', 'null', '', 'javascript:alert(1)', 'https://facebook.com@evil.com']) expect(isFacebookOrigin(bad), bad).toBe(false);
  });
});

describe('parseSignupMessage', () => {
  it('reads a v4 finish and a v5 finish (messaging_account_ids)', () => {
    expect(parseSignupMessage(FB, msg('FINISH', { phone_number_id: '111111', waba_id: '222222', business_id: '333333' }))).toEqual({ kind: 'finish', wabaId: '222222', phoneNumberId: '111111', onBizApp: false });
    expect(parseSignupMessage(FB, msg('FINISH', { phone_number_id: '111111', messaging_account_ids: ['222222'], is_on_biz_app: false }))).toEqual({ kind: 'finish', wabaId: '222222', phoneNumberId: '111111', onBizApp: false });
  });
  it('leaves the choice to the server when several accounts are reported, and flags a Business-app number', () => {
    expect(parseSignupMessage(FB, msg('FINISH', { phone_number_id: '111111', messaging_account_ids: ['222222', '444444'] }))).toMatchObject({ wabaId: null });
    expect(parseSignupMessage(FB, msg('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', { phone_number_id: '111111', is_on_biz_app: true }))).toMatchObject({ kind: 'finish', onBizApp: true });
    expect(parseSignupMessage(FB, msg('FINISH', { phone_number_id: '111111', is_on_biz_app: true }))).toMatchObject({ onBizApp: true });
  });
  it('reads cancel and error, with the text cleaned and capped', () => {
    expect(parseSignupMessage(FB, msg('CANCEL', { current_step: 'PHONE_NUMBER_SETUP' }))).toEqual({ kind: 'cancel', step: 'PHONE_NUMBER_SETUP' });
    expect(parseSignupMessage(FB, msg('ERROR', { error_message: '<script>x</script>' + 'y'.repeat(500) }))).toMatchObject({ kind: 'error' });
    const e = parseSignupMessage(FB, msg('ERROR', { error_message: '<b>bad</b>' })) as { message: string }; expect(e.message).not.toContain('<');
  });
  it('ignores other origins, other message types, bad JSON, and malformed ids', () => {
    expect(parseSignupMessage('https://evil.com', msg('FINISH', { phone_number_id: '111111', waba_id: '222222' }))).toBeNull();
    expect(parseSignupMessage(FB, msg('FINISH', {}, 'SOMETHING_ELSE'))).toBeNull(); expect(parseSignupMessage(FB, '{nope')).toBeNull(); expect(parseSignupMessage(FB, null)).toBeNull(); expect(parseSignupMessage(FB, msg('UNKNOWN'))).toBeNull();
    expect(parseSignupMessage(FB, msg('FINISH', { phone_number_id: '1; DROP', waba_id: '../x' }))).toMatchObject({ phoneNumberId: null, wabaId: null });
  });
  it('accepts an already-parsed object', () => { expect(parseSignupMessage(FB, { type: 'WA_EMBEDDED_SIGNUP', event: 'CANCEL', data: {} })).toEqual({ kind: 'cancel', step: null }); });
});

// ── the whole flow, with a scripted Meta pop-up ────────────────────────────────────────────────────────────────────────
const START = { state: 'state-value-1234567890abcdef', appId: '4242', configId: '777', graphVersion: 'v99.0', extras: { setup: {}, version: 'v5', features: [{ name: 'whatsapp_business_app_onboarding', enabled: false }] } };
function rig(opts: { login: (cb: Parameters<FbSdk['login']>[0], o: Record<string, unknown>, emit: (origin: string, data: unknown) => void) => void; start?: Api; complete?: Api; sdkFails?: boolean; timeoutMs?: number; finishWaitMs?: number }) {
  let listener: ((o: string, d: unknown) => void) | null = null; let unsub = 0; const calls: Array<{ path: string; method?: string; body?: unknown }> = []; const loginOpts: Array<Record<string, unknown>> = [];
  const emit = (o: string, d: unknown) => listener?.(o, d);
  const deps: SignupDeps = {
    api: async (path, method, body) => { calls.push({ path, method, body }); return path.endsWith('/start') ? (opts.start ?? { ok: true, status: 200, json: START }) : (opts.complete ?? { ok: true, status: 201, json: { connection: { id: 'c1' }, reconnected: false } }); },
    loadSdk: async () => { if (opts.sdkFails) throw new Error('blocked'); return { login: (cb, o) => { loginOpts.push(o); opts.login(cb, o, emit); } }; },
    listen: (fn) => { listener = fn; return () => { unsub++; listener = null; }; }, timeoutMs: opts.timeoutMs, finishWaitMs: opts.finishWaitMs ?? 200,
  };
  return { deps, calls, loginOpts, unsubs: () => unsub };
}
const finish = (o: Record<string, unknown> = {}) => msg('FINISH', { phone_number_id: '111111', waba_id: '222222', business_id: '333333', ...o });

describe('runEmbeddedSignup', () => {
  it('launches Meta with the server’s settings, then completes with the one-time state, the code and the claims', async () => {
    const r = rig({ login: (cb, _o, emit) => { emit(FB, finish()); cb({ authResponse: { code: 'CODE-1' } }); } });
    const out = await runEmbeddedSignup(r.deps);
    expect(out).toMatchObject({ ok: true, reconnected: false });
    expect(r.loginOpts[0]).toEqual({ config_id: '777', response_type: 'code', override_default_response_type: true, extras: START.extras });
    expect(r.calls.map((c) => c.path)).toEqual(['/api/client-acquisition/whatsapp/signup/start', '/api/client-acquisition/whatsapp/signup/complete']);
    expect(r.calls[1].body).toEqual({ state: START.state, code: 'CODE-1', wabaId: '222222', phoneNumberId: '111111' }); expect(r.unsubs()).toBe(1);
  });
  it('waits briefly for Meta’s finished message when it arrives after the code', async () => {
    const r = rig({ login: (cb, _o, emit) => { cb({ authResponse: { code: 'CODE-2' } }); setTimeout(() => emit(FB, finish({ waba_id: '555555' })), 40); } });
    await runEmbeddedSignup(r.deps); expect(r.calls[1].body).toMatchObject({ code: 'CODE-2', wabaId: '555555' });
  });
  it('still completes with just the code when no finished message arrives (the server works the account out)', async () => {
    const r = rig({ login: (cb) => cb({ authResponse: { code: 'CODE-3' } }), finishWaitMs: 60 });
    await runEmbeddedSignup(r.deps); expect(r.calls[1].body).toEqual({ state: START.state, code: 'CODE-3' });
  });
  it('ignores a finished message from any other origin (it cannot steer which account is connected)', async () => {
    const r = rig({ login: (cb, _o, emit) => { emit('https://evilfacebook.com', finish({ waba_id: '999999' })); cb({ authResponse: { code: 'CODE-4' } }); }, finishWaitMs: 60 });
    await runEmbeddedSignup(r.deps); expect(r.calls[1].body).toEqual({ state: START.state, code: 'CODE-4' });
  });
  it('a cancelled pop-up changes nothing', async () => {
    const r = rig({ login: (cb, _o, emit) => { emit(FB, msg('CANCEL', { current_step: 'PHONE_NUMBER_SETUP' })); cb({ authResponse: null }); } });
    expect(await runEmbeddedSignup(r.deps)).toMatchObject({ ok: false, reason: 'cancelled' }); expect(r.calls.map((c) => c.path)).toEqual(['/api/client-acquisition/whatsapp/signup/start']);
  });
  it('closing the window on the last screen (finished, but no code) says what to do instead', async () => {
    const r = rig({ login: (cb, _o, emit) => { emit(FB, finish()); cb({ authResponse: null }); } });
    const out = await runEmbeddedSignup(r.deps); expect(out).toMatchObject({ ok: false, reason: 'no_code' }); expect((out as { message: string }).message).toMatch(/press Finish/); expect(r.calls).toHaveLength(1);
  });
  it('shows Meta’s own error', async () => {
    const r = rig({ login: (cb, _o, emit) => { emit(FB, msg('ERROR', { error_message: 'Phone number could not be verified' })); cb({ authResponse: null }); } });
    expect(await runEmbeddedSignup(r.deps)).toMatchObject({ ok: false, reason: 'error', message: expect.stringContaining('Phone number could not be verified') });
  });
  it('refuses a number that lives in the WhatsApp Business app, without sending the code', async () => {
    const r = rig({ login: (cb, _o, emit) => { emit(FB, msg('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', { phone_number_id: '111111', is_on_biz_app: true })); cb({ authResponse: { code: 'CODE-5' } }); } });
    expect(await runEmbeddedSignup(r.deps)).toMatchObject({ ok: false, reason: 'business_app' }); expect(r.calls).toHaveLength(1);
  });
  it('follows the server: when coexistence is switched on, a number in the Business app goes on to the server (which still checks it with Meta)', async () => {
    const r = rig({ start: { ok: true, status: 200, json: { ...START, coexistence: true, extras: { setup: {}, version: 'v5' } } }, login: (cb, _o, emit) => { emit(FB, msg('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', { waba_id: '222222', is_on_biz_app: true })); cb({ authResponse: { code: 'CODE-7' } }); } });
    expect(await runEmbeddedSignup(r.deps)).toMatchObject({ ok: true }); expect(r.calls.at(-1)).toMatchObject({ path: '/api/client-acquisition/whatsapp/signup/complete', body: { code: 'CODE-7', wabaId: '222222' } });
    expect(r.loginOpts[0].extras).toEqual({ setup: {}, version: 'v5' }); // no opt-out is sent
  });
  it('reports a server refusal as is, and a start that fails never opens Meta', async () => {
    let r = rig({ login: (cb) => cb({ authResponse: { code: 'C' } }), complete: { ok: false, status: 403, json: { error: 'That WhatsApp Business Account is not covered by this authorization.' } } });
    expect(await runEmbeddedSignup(r.deps)).toMatchObject({ ok: false, message: 'That WhatsApp Business Account is not covered by this authorization.' });
    const login = vi.fn(); r = rig({ login, start: { ok: false, status: 503, json: { error: 'WhatsApp is not set up on this server yet.' } } });
    expect(await runEmbeddedSignup(r.deps)).toMatchObject({ ok: false, reason: 'error' }); expect(login).not.toHaveBeenCalled();
  });
  it('a blocked SDK and a pop-up that never answers end cleanly', async () => {
    expect(await runEmbeddedSignup(rig({ login: () => undefined, sdkFails: true }).deps)).toMatchObject({ ok: false, reason: 'error', message: expect.stringMatching(/ad blocker/) });
    const r = rig({ login: () => undefined, timeoutMs: 30 }); expect(await runEmbeddedSignup(r.deps)).toMatchObject({ ok: false, reason: 'timeout' }); expect(r.unsubs()).toBe(1);
  });
  it('passes the server’s warning on (for example a number Meta would not register)', async () => {
    const r = rig({ login: (cb) => cb({ authResponse: { code: 'C' } }), finishWaitMs: 20, complete: { ok: true, status: 201, json: { connection: { id: 'c1' }, reconnected: true, warning: 'Connected, but …' } } });
    expect(await runEmbeddedSignup(r.deps)).toMatchObject({ ok: true, reconnected: true, warning: 'Connected, but …' });
  });
});
