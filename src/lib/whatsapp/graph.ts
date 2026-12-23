/**
 * The only place that talks to Meta's Graph API for WhatsApp Bot Studio.
 *
 * - Credentials come from the environment (the one RUNVAX Meta app). Nothing here is a customer's own app.
 * - The Graph version is a setting (META_GRAPH_VERSION), never a literal: there is no default, so a version that Meta has retired can't be used by accident.
 * - Customer tokens travel in the Authorization header, never in a URL, and every error message is scrubbed of anything shaped like a secret.
 * - The network is behind a transport function so tests (and the local sample setup) run against a fake Meta.
 *
 * Phase 1 status: the request shapes follow Meta's published documentation but have NOT been exercised against live Meta (no app or test number yet).
 * Each function says which Meta endpoint it uses so it can be checked in the first live run.
 */

import { fakeDownload, fakeTransport, useFakeMeta } from './fakeMeta';
import { MAX_DOWNLOAD_BYTES, trustedMediaUrl, type MediaKind } from './media';

export interface MetaConfig { appId: string; appSecret: string; graphVersion: string; /** The Embedded Signup version the launcher asks for (Meta's current is v5, October 2026). */ signupVersion: string; configId: string | null; verifyToken: string | null }

/** Everything Meta-specific that must be present before a customer can connect. Returns what is missing so the page can say so plainly. */
export function metaConfigStatus(env: NodeJS.ProcessEnv = process.env): { ok: boolean; missing: string[]; config: MetaConfig | null } {
  const need: Array<[string, string | undefined]> = [['META_APP_ID', env.META_APP_ID], ['META_APP_SECRET', env.META_APP_SECRET], ['META_GRAPH_VERSION', env.META_GRAPH_VERSION], ['META_EMBEDDED_SIGNUP_CONFIG_ID', env.META_EMBEDDED_SIGNUP_CONFIG_ID]];
  const missing = need.filter(([, v]) => !v || !v.trim()).map(([k]) => k);
  const version = (env.META_GRAPH_VERSION ?? '').trim();
  if (version && !/^v\d{1,2}\.\d$/.test(version)) missing.push('META_GRAPH_VERSION (expected a value like v23.0)');
  const signupVersion = (env.META_EMBEDDED_SIGNUP_VERSION ?? 'v5').trim();
  if (!/^v\d{1,2}$/.test(signupVersion)) missing.push('META_EMBEDDED_SIGNUP_VERSION (expected a value like v5)');
  if (missing.length) return { ok: false, missing, config: null };
  return { ok: true, missing: [], config: { appId: env.META_APP_ID!.trim(), appSecret: env.META_APP_SECRET!.trim(), graphVersion: version, signupVersion, configId: env.META_EMBEDDED_SIGNUP_CONFIG_ID!.trim(), verifyToken: (env.META_WEBHOOK_VERIFY_TOKEN ?? '').trim() || null } };
}

/** Anything shaped like a Meta token, an app secret, an authorization code or an app token is replaced before it can reach a log, a row or a response. */
export function redactMeta(s: string): string {
  return s
    .replace(/\b(access_token|client_secret|input_token|fb_exchange_token|code|pin)=[^&\s"']+/gi, '$1=[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9_.\-|]+/gi, 'Bearer [redacted]')
    .replace(/\bEA[A-Za-z0-9]{20,}\b/g, '[token]')
    .replace(/\b\d{8,20}\|[A-Za-z0-9_-]{16,}\b/g, '[app-token]');
}

/** A failure from Meta (or from reaching Meta), already readable and scrubbed. */
export class WaGraphError extends Error {
  constructor(
    public status: number,
    message: string,
    /** What kind of problem this is, so callers decide what to do without reading Meta's wording. */
    public kind: 'auth' | 'permission' | 'rate' | 'transient' | 'invalid' | 'config',
    public code?: number,
    public subcode?: number,
  ) { super(redactMeta(message).slice(0, 300)); this.name = 'WaGraphError'; }
}

export interface GraphRequest { method: 'GET' | 'POST' | 'DELETE'; path: string; query?: Record<string, string>; body?: Record<string, unknown>; token?: string; /** A file to upload (multipart); `body` then carries the plain form fields. */ file?: { bytes: Uint8Array; mime: string; filename: string } }
export interface GraphResponse { status: number; json: unknown }
/** The network edge. Receives the full request and the Graph version; returns the status and parsed JSON. Replaced in tests. */
export type GraphTransport = (req: GraphRequest, graphVersion: string) => Promise<GraphResponse>;

const fetchTransport: GraphTransport = async (req, version) => {
  const url = new URL(`https://graph.facebook.com/${version}/${req.path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(req.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (req.token) headers.Authorization = `Bearer ${req.token}`;
  let body: BodyInit | undefined;
  if (req.file) { const form = new FormData(); for (const [k, v] of Object.entries(req.body ?? {})) form.set(k, String(v)); form.set('file', new Blob([req.file.bytes as BlobPart], { type: req.file.mime }), req.file.filename); body = form; }
  else if (req.body) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(req.body); }
  const res = await fetch(url, { method: req.method, headers, body, signal: AbortSignal.timeout(req.file ? 30_000 : 15_000) });
  return { status: res.status, json: await res.json().catch(() => null) };
};

let transport: GraphTransport | null = null;
/** Tests replace the network. Pass null to restore the default (the real Graph API, or the local fake when WHATSAPP_FAKE_META=1 outside production). */
export function setGraphTransport(t: GraphTransport | null): void { transport = t; }
const activeTransport = (): GraphTransport => transport ?? (useFakeMeta() ? fakeTransport : fetchTransport);

function classify(status: number, code?: number): WaGraphError['kind'] {
  if (code === 190 || code === 102 || status === 401) return 'auth';                       // invalid, expired or revoked token / session
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80007 || code === 130429 || code === 131056 || status === 429) return 'rate';
  if (code === 10 || (code !== undefined && code >= 200 && code <= 299) || status === 403) return 'permission';
  if (status >= 500 || status === 0) return 'transient';
  return 'invalid';
}

async function call<T>(req: GraphRequest): Promise<T> {
  const st = metaConfigStatus(); if (!st.config) throw new WaGraphError(503, `WhatsApp is not configured on this server: ${st.missing.join(', ')}.`, 'config');
  let res: GraphResponse;
  try { res = await activeTransport()(req, st.config.graphVersion); } catch (e) { throw new WaGraphError(0, `Could not reach Meta: ${e instanceof Error ? e.message : 'network error'}`, 'transient'); }
  const j = (res.json ?? {}) as { error?: { message?: string; code?: number; error_subcode?: number } };
  if (res.status >= 400 || j.error) {
    const code = j.error?.code; throw new WaGraphError(res.status || 400, j.error?.message || `Meta answered ${res.status}.`, classify(res.status, code), code, j.error?.error_subcode);
  }
  return res.json as T;
}

const appToken = (c: MetaConfig) => `${c.appId}|${c.appSecret}`;
const cfg = (): MetaConfig => { const c = metaConfigStatus().config; if (!c) throw new WaGraphError(503, 'WhatsApp is not configured on this server.', 'config'); return c; };

/** Embedded Signup returns a short-lived code to the browser; this turns it into an access token, on the server. Endpoint: GET /oauth/access_token. */
export async function exchangeCode(code: string, redirectUri?: string): Promise<{ accessToken: string; expiresIn: number | null }> {
  const c = cfg();
  const r = await call<{ access_token?: string; expires_in?: number }>({ method: 'GET', path: 'oauth/access_token', query: { client_id: c.appId, client_secret: c.appSecret, code, ...(redirectUri ? { redirect_uri: redirectUri } : {}) } });
  if (!r.access_token) throw new WaGraphError(400, 'Meta did not return an access token for that code.', 'invalid');
  return { accessToken: r.access_token, expiresIn: typeof r.expires_in === 'number' ? r.expires_in : null };
}

export interface TokenInfo { valid: boolean; appId: string | null; expiresAt: Date | null; scopes: string[]; /** WhatsApp Business Account ids the token is allowed to manage, from Meta's granular scopes. */ wabaIds: string[] }
/** Asks Meta what a token really is and may do (never trust the browser's claim of which account it owns). Endpoint: GET /debug_token (authorised with the app token). */
export async function inspectToken(token: string): Promise<TokenInfo> {
  const c = cfg();
  const r = await call<{ data?: { is_valid?: boolean; app_id?: string; expires_at?: number; scopes?: string[]; granular_scopes?: Array<{ scope?: string; target_ids?: string[] }> } }>({ method: 'GET', path: 'debug_token', query: { input_token: token, access_token: appToken(c) } });
  const d = r.data ?? {};
  const wabaIds = (d.granular_scopes ?? []).filter((g) => g.scope === 'whatsapp_business_management').flatMap((g) => g.target_ids ?? []).map(String);
  const scopes = Array.from(new Set([...(d.scopes ?? []), ...(d.granular_scopes ?? []).map((g) => g.scope ?? '')].filter(Boolean)));
  return { valid: d.is_valid === true, appId: d.app_id ? String(d.app_id) : null, expiresAt: d.expires_at ? new Date(d.expires_at * 1000) : null, scopes, wabaIds };
}

export interface WabaInfo { id: string; name: string | null; businessVerification: string | null }
/** The business account itself. Endpoint: GET /{waba-id}?fields=id,name,business_verification_status. */
export async function getWaba(token: string, wabaId: string): Promise<WabaInfo> {
  const r = await call<{ id?: string; name?: string; business_verification_status?: string }>({ method: 'GET', path: wabaId, query: { fields: 'id,name,business_verification_status' }, token });
  if (!r.id) throw new WaGraphError(404, 'Meta did not return that WhatsApp Business Account.', 'invalid');
  return { id: String(r.id), name: r.name ?? null, businessVerification: r.business_verification_status ?? null };
}

export interface PhoneInfo { id: string; displayPhone: string | null; verifiedName: string | null; qualityRating: string | null; messagingTier: string | null; status: string | null; platformType: string | null; /** True when the number is also used in the WhatsApp Business app (coexistence). */ isOnBizApp: boolean }
const PHONE_FIELDS = 'id,display_phone_number,verified_name,quality_rating,messaging_limit_tier,status,platform_type,is_on_biz_app';
const toPhone = (p: Record<string, unknown>): PhoneInfo => ({ id: String(p.id), displayPhone: (p.display_phone_number as string) ?? null, verifiedName: (p.verified_name as string) ?? null, qualityRating: (p.quality_rating as string) ?? null, messagingTier: (p.messaging_limit_tier as string) ?? null, status: (p.status as string) ?? null, platformType: (p.platform_type as string) ?? null, isOnBizApp: p.is_on_biz_app === true });
/** The numbers on an account. Endpoint: GET /{waba-id}/phone_numbers. */
export async function listPhoneNumbers(token: string, wabaId: string): Promise<PhoneInfo[]> {
  const r = await call<{ data?: Array<Record<string, unknown>> }>({ method: 'GET', path: `${wabaId}/phone_numbers`, query: { fields: PHONE_FIELDS }, token });
  return (r.data ?? []).filter((p) => p.id).map(toPhone);
}
/** One number. Endpoint: GET /{phone-number-id}. */
export async function getPhoneNumber(token: string, phoneNumberId: string): Promise<PhoneInfo> {
  const r = await call<Record<string, unknown>>({ method: 'GET', path: phoneNumberId, query: { fields: PHONE_FIELDS }, token });
  if (!r.id) throw new WaGraphError(404, 'Meta did not return that phone number.', 'invalid');
  return toPhone(r);
}

/** Makes Meta send this account's webhook events to RUNVAX's app. Endpoint: POST /{waba-id}/subscribed_apps. */
export async function subscribeApp(token: string, wabaId: string): Promise<void> {
  const r = await call<{ success?: boolean }>({ method: 'POST', path: `${wabaId}/subscribed_apps`, token, body: {} });
  if (r.success === false) throw new WaGraphError(400, 'Meta did not accept the webhook subscription.', 'invalid');
}
/** Stops events for this account. Endpoint: DELETE /{waba-id}/subscribed_apps. */
export async function unsubscribeApp(token: string, wabaId: string): Promise<void> {
  await call<unknown>({ method: 'DELETE', path: `${wabaId}/subscribed_apps`, token });
}
/** Registers a number for the Cloud API with its two-step PIN. Endpoint: POST /{phone-number-id}/register. Only called when Meta says the number needs it. */
export async function registerPhone(token: string, phoneNumberId: string, pin: string): Promise<void> {
  await call<unknown>({ method: 'POST', path: `${phoneNumberId}/register`, token, body: { messaging_product: 'whatsapp', pin } });
}

/**
 * Sends one free-form text message from a number to a customer. Endpoint: POST /{phone-number-id}/messages.
 * Returns Meta's message id ("accepted by Meta", which is NOT the same as delivered: delivery arrives later as a status webhook).
 * Meta refuses free-form text outside its customer-service window (error 131047); the caller decides what to do with that.
 */
export async function sendText(token: string, phoneNumberId: string, to: string, text: string): Promise<{ messageId: string }> {
  const r = await call<{ messages?: Array<{ id?: string }> }>({ method: 'POST', path: `${phoneNumberId}/messages`, token, body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: false, body: text.slice(0, 4096) } } });
  const id = r.messages?.[0]?.id;
  if (!id) throw new WaGraphError(502, 'Meta accepted the message but did not return its id.', 'invalid');
  return { messageId: String(id) };
}

export interface TemplateInfo { id: string | null; name: string; language: string; category: string | null; status: string; components: unknown[]; rejectedReason: string | null }
/** The account's message templates. Endpoint: GET /{waba-id}/message_templates (paged; capped so a huge account cannot loop forever). Field names follow Meta's docs and are unverified against live Meta. */
export async function listTemplates(token: string, wabaId: string): Promise<TemplateInfo[]> {
  const out: TemplateInfo[] = []; let after: string | undefined;
  for (let page = 0; page < 10; page++) {
    const r = await call<{ data?: Array<Record<string, unknown>>; paging?: { cursors?: { after?: string }; next?: string } }>({ method: 'GET', path: `${wabaId}/message_templates`, query: { fields: 'id,name,language,category,status,components,rejected_reason', limit: '100', ...(after ? { after } : {}) }, token });
    for (const t of r.data ?? []) {
      if (typeof t.name !== 'string' || typeof t.language !== 'string' || typeof t.status !== 'string') continue;
      out.push({ id: t.id != null ? String(t.id).slice(0, 40) : null, name: t.name.slice(0, 120), language: t.language.slice(0, 12), category: typeof t.category === 'string' ? t.category.slice(0, 20) : null, status: t.status.toUpperCase().slice(0, 20), components: Array.isArray(t.components) ? t.components : [], rejectedReason: typeof t.rejected_reason === 'string' && t.rejected_reason !== 'NONE' ? t.rejected_reason.slice(0, 300) : null });
    }
    after = r.paging?.next ? r.paging.cursors?.after : undefined; if (!after) break;
  }
  return out;
}

/** A template message (allowed outside the service window). Endpoint: POST /{phone-number-id}/messages with type "template". Only text body variables are supported here. */
export async function sendTemplate(token: string, phoneNumberId: string, to: string, name: string, language: string, bodyParams: string[]): Promise<{ messageId: string }> {
  const template: Record<string, unknown> = { name, language: { code: language } };
  if (bodyParams.length) template.components = [{ type: 'body', parameters: bodyParams.map((text) => ({ type: 'text', text })) }];
  const r = await call<{ messages?: Array<{ id?: string }> }>({ method: 'POST', path: `${phoneNumberId}/messages`, token, body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template', template } });
  const id = r.messages?.[0]?.id;
  if (!id) throw new WaGraphError(502, 'Meta accepted the message but did not return its id.', 'invalid');
  return { messageId: String(id) };
}

// ── Media ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface MediaInfo { url: string; mime: string | null; size: number | null }
/** Where a media file can be fetched. Endpoint: GET /{media-id}. The URL it returns is short-lived and needs the same token to open. */
export async function getMediaInfo(token: string, mediaId: string): Promise<MediaInfo> {
  const r = await call<{ url?: string; mime_type?: string; file_size?: number | string }>({ method: 'GET', path: mediaId, token });
  if (!r.url) throw new WaGraphError(404, 'Meta no longer has that file (it keeps media for a limited time).', 'invalid');
  const size = Number(r.file_size);
  return { url: r.url, mime: typeof r.mime_type === 'string' ? r.mime_type : null, size: Number.isFinite(size) ? size : null };
}

type Downloader = (url: URL, token: string) => Promise<{ status: number; bytes: Uint8Array }>;
const realDownload: Downloader = async (url, token) => {
  // Redirects are not followed: a Meta URL that redirects elsewhere is refused rather than trusted.
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  if (!res.ok || !res.body) return { status: res.status || 502, bytes: new Uint8Array() };
  const chunks: Uint8Array[] = []; let n = 0; const reader = res.body.getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > MAX_DOWNLOAD_BYTES) { await reader.cancel(); return { status: 413, bytes: new Uint8Array() }; } chunks.push(value); }
  const out = new Uint8Array(n); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return { status: 200, bytes: out };
};
let downloader: Downloader | null = null;
export function setMediaDownloader(d: Downloader | null): void { downloader = d; }
/** The file's bytes. Only an https URL on one of Meta's own hosts is opened, with the customer's token, with a size cap and no redirects. */
export async function downloadMedia(token: string, rawUrl: string): Promise<Uint8Array> {
  const url = trustedMediaUrl(rawUrl); if (!url) throw new WaGraphError(502, 'Meta returned a file address that was not recognised, so it was not opened.', 'invalid');
  const d = downloader ?? (useFakeMeta() ? fakeDownload : realDownload);
  let r; try { r = await d(url, token); } catch (e) { throw new WaGraphError(0, `Could not reach Meta: ${e instanceof Error ? e.message : 'network error'}`, 'transient'); }
  if (r.status === 413) throw new WaGraphError(413, 'That file is too large to open here.', 'invalid');
  if (r.status >= 400 || !r.bytes.length) throw new WaGraphError(r.status || 502, 'Meta did not return the file.', r.status === 401 || r.status === 403 ? 'auth' : 'invalid');
  return r.bytes;
}

/** Uploads a file to Meta so it can be sent. Endpoint: POST /{phone-number-id}/media (multipart). Returns Meta's media id. */
export async function uploadMedia(token: string, phoneNumberId: string, file: { bytes: Uint8Array; mime: string; filename: string }): Promise<string> {
  const r = await call<{ id?: string }>({ method: 'POST', path: `${phoneNumberId}/media`, token, body: { messaging_product: 'whatsapp', type: file.mime }, file });
  if (!r.id) throw new WaGraphError(502, 'Meta accepted the file but did not return its id.', 'invalid');
  return String(r.id);
}

/** An image or document message from an uploaded file (inside the service window). Endpoint: POST /{phone-number-id}/messages. */
export async function sendMedia(token: string, phoneNumberId: string, to: string, kind: Extract<MediaKind, 'image' | 'document'>, mediaId: string, opts: { caption?: string; filename?: string } = {}): Promise<{ messageId: string }> {
  const media: Record<string, unknown> = { id: mediaId, ...(opts.caption ? { caption: opts.caption.slice(0, 1024) } : {}), ...(kind === 'document' && opts.filename ? { filename: opts.filename } : {}) };
  const r = await call<{ messages?: Array<{ id?: string }> }>({ method: 'POST', path: `${phoneNumberId}/messages`, token, body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: kind, [kind]: media } });
  const id = r.messages?.[0]?.id;
  if (!id) throw new WaGraphError(502, 'Meta accepted the message but did not return its id.', 'invalid');
  return { messageId: String(id) };
}
