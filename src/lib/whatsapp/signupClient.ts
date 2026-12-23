/**
 * The browser side of Meta Embedded Signup, kept free of React and of the page so it can be tested without Meta.
 * Everything it learns from Meta's pop-up is only a CLAIM: the server checks it all again. This code's job is to run the pop-up, listen for Meta's
 * messages safely (only from Meta, only the documented shapes) and hand the code and claims to RUNVAX's server.
 */

/** Only Meta's own pages may speak to us: exactly facebook.com or one of its subdomains, over https. (A plain "ends with facebook.com" test would also accept evilfacebook.com.) */
export function isFacebookOrigin(origin: string): boolean {
  try { const u = new URL(origin); return u.protocol === 'https:' && (u.hostname === 'facebook.com' || u.hostname.endsWith('.facebook.com')); } catch { return false; }
}

export type SignupMessage =
  | { kind: 'finish'; wabaId: string | null; phoneNumberId: string | null; onBizApp: boolean }
  | { kind: 'cancel'; step: string | null }
  | { kind: 'error'; message: string };

const ID = /^\d{5,30}$/;
const id = (v: unknown) => (typeof v === 'string' && ID.test(v) ? v : typeof v === 'number' && Number.isSafeInteger(v) && ID.test(String(v)) ? String(v) : null);
const text = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n) : '');

/**
 * Reads one `message` event. Returns null for anything that is not an Embedded Signup notification from Meta.
 * v4 reports `waba_id`; v5 reports `messaging_account_ids` (the same ids). When more than one account is reported the choice is left to the server.
 */
export function parseSignupMessage(origin: string, raw: unknown): SignupMessage | null {
  if (!isFacebookOrigin(origin)) return null;
  let d: unknown = raw; if (typeof raw === 'string') { try { d = JSON.parse(raw); } catch { return null; } }
  const m = d as { type?: unknown; event?: unknown; data?: Record<string, unknown> } | null;
  if (!m || typeof m !== 'object' || m.type !== 'WA_EMBEDDED_SIGNUP') return null;
  const data = (m.data && typeof m.data === 'object' ? m.data : {}) as Record<string, unknown>;
  if (m.event === 'FINISH' || m.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') {
    const many = Array.isArray(data.messaging_account_ids) ? (data.messaging_account_ids as unknown[]).map(id).filter((x): x is string => !!x) : [];
    return { kind: 'finish', wabaId: id(data.waba_id) ?? (many.length === 1 ? many[0] : null), phoneNumberId: id(data.phone_number_id), onBizApp: m.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' || data.is_on_biz_app === true };
  }
  if (m.event === 'CANCEL') return { kind: 'cancel', step: text(data.current_step, 60) || null };
  if (m.event === 'ERROR') return { kind: 'error', message: text(data.error_message, 200) || 'Meta reported a problem.' };
  return null;
}

export interface FbSdk { login: (cb: (r: { authResponse?: { code?: string } | null }) => void, opts: Record<string, unknown>) => void }
export interface Api { ok: boolean; status: number; json: Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
export interface SignupDeps {
  api: (path: string, method?: string, body?: unknown) => Promise<Api>;
  loadSdk: (appId: string, graphVersion: string) => Promise<FbSdk>;
  /** Subscribes to window `message` events; returns the unsubscribe function. */
  listen: (fn: (origin: string, data: unknown) => void) => () => void;
  /** How long to wait for Meta's pop-up overall, and for its "finished" message after the code arrives. */
  timeoutMs?: number; finishWaitMs?: number;
}
export type SignupResult =
  | { ok: true; connection: Record<string, unknown>; reconnected: boolean; warning?: string }
  | { ok: false; reason: 'cancelled' | 'error' | 'no_code' | 'business_app' | 'timeout'; message: string };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function runEmbeddedSignup(deps: SignupDeps): Promise<SignupResult> {
  const fail = (reason: Extract<SignupResult, { ok: false }>['reason'], message: string): SignupResult => ({ ok: false, reason, message });
  const start = await deps.api('/api/client-acquisition/whatsapp/signup/start', 'POST');
  if (!start.ok) return fail('error', String(start.json.error ?? 'Could not start. Try again.'));
  const { state, appId, configId, graphVersion, extras } = start.json as { state: string; appId: string; configId: string; graphVersion: string; extras: Record<string, unknown> };
  const coexistence = start.json.coexistence === true; // the server decides; the browser only follows

  let seen: SignupMessage | null = null; // the first Meta notification that matters (a later one never overwrites a cancel or error)
  const stop = deps.listen((origin, data) => { const m = parseSignupMessage(origin, data); if (m && (!seen || (seen.kind === 'finish' && m.kind === 'finish'))) seen = m; });
  try {
    let fb: FbSdk;
    try { fb = await deps.loadSdk(appId, graphVersion); } catch { return fail('error', 'Could not load Meta’s sign-up. Check your connection or ad blocker and try again.'); }
    const code = await new Promise<string | null | 'timeout'>((resolve) => {
      const t = setTimeout(() => resolve('timeout'), deps.timeoutMs ?? 10 * 60_000);
      // Meta requires a plain (non-async) callback.
      fb.login((r) => { clearTimeout(t); resolve(r?.authResponse?.code ?? null); }, { config_id: configId, response_type: 'code', override_default_response_type: true, extras });
    });
    if (code === 'timeout') return fail('timeout', 'That took too long. Start again.');
    if (!code) {
      const m = seen as SignupMessage | null;
      if (m?.kind === 'error') return fail('error', `Meta reported a problem: ${m.message}`);
      if (m?.kind === 'finish') return fail('no_code', 'Meta finished, but did not hand over the authorization. Connect again and press Finish on the last Meta screen (do not close the window).');
      return fail('cancelled', 'The connection was cancelled. Nothing was changed.');
    }
    // The code is in hand; Meta's own "finished" message (with the account and number) normally arrives within moments of it.
    const until = Date.now() + (deps.finishWaitMs ?? 3000);
    while (!(seen as SignupMessage | null) && Date.now() < until) await sleep(50);
    const m = seen as SignupMessage | null;
    if (m?.kind === 'error') return fail('error', `Meta reported a problem: ${m.message}`);
    if (m?.kind === 'finish' && m.onBizApp && !coexistence) return fail('business_app', 'That number is in the WhatsApp Business app. Connecting an app number is not supported yet; use a number that is not in the app.');
    const fin = m?.kind === 'finish' ? m : null;
    const done = await deps.api('/api/client-acquisition/whatsapp/signup/complete', 'POST', { state, code, ...(fin?.wabaId ? { wabaId: fin.wabaId } : {}), ...(fin?.phoneNumberId ? { phoneNumberId: fin.phoneNumberId } : {}) });
    if (!done.ok) return fail('error', String(done.json.error ?? 'Could not finish connecting. Nothing was saved.'));
    return { ok: true, connection: done.json.connection, reconnected: !!done.json.reconnected, ...(typeof done.json.warning === 'string' ? { warning: done.json.warning } : {}) };
  } finally { stop(); }
}
