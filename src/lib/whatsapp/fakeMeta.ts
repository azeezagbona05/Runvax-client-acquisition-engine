import type { GraphRequest, GraphResponse, GraphTransport } from './graph';

/**
 * A stand-in for Meta's Graph API, for LOCAL development only (WHATSAPP_FAKE_META=1): the connect flow, the pages and the webhook can be exercised
 * without a Meta app. It is never used when NODE_ENV is "production", whatever the variable says (see `useFakeMeta`).
 *
 * Codes look like `fakecode-<accountId>`; anything else is refused the way Meta refuses an invalid code. Each fake account has one number that starts
 * as PENDING and becomes CONNECTED once it is registered, so the registration step is exercised too.
 */
export const useFakeMeta = (env: NodeJS.ProcessEnv = process.env) => env.WHATSAPP_FAKE_META === '1' && env.NODE_ENV !== 'production' && !env.VERCEL_ENV;

// Kept on globalThis: the dev server loads each route in its own module copy, and the fake's memory of what was registered must be shared between them.
const state = ((globalThis as unknown as { __waFakeMeta?: { registered: Set<string>; subscribed: Set<string> } }).__waFakeMeta ??= { registered: new Set<string>(), subscribed: new Set<string>() });
const media = ((globalThis as unknown as { __waFakeMedia?: Map<string, { mime: string; bytes: Uint8Array }> }).__waFakeMedia ??= new Map());
const registered = state.registered; const subscribed = state.subscribed;
const err = (status: number, code: number, message: string): GraphResponse => ({ status, json: { error: { message, code } } });
const tokenFor = (waba: string) => `EAAFAKE${waba}${'x'.repeat(24)}`;
const wabaOf = (token: string | undefined) => /^EAAFAKE(\d+)x{24}$/.exec(token ?? '')?.[1] ?? null;

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0, 0x1f, 0, 5, 0, 1, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
/** The local stand-in for downloading a media file: what was uploaded through the fake, otherwise a one-pixel PNG. */
export const fakeDownload = async (url: URL): Promise<{ status: number; bytes: Uint8Array }> => ({ status: 200, bytes: media.get(url.pathname.split('/').pop() ?? '')?.bytes ?? PNG });

export const fakeTransport: GraphTransport = async (req: GraphRequest): Promise<GraphResponse> => {
  const q = req.query ?? {};
  if (req.path === 'oauth/access_token') { const m = /^fakecode-(\d{5,30})$/.exec(q.code ?? ''); return m ? { status: 200, json: { access_token: tokenFor(m[1]), token_type: 'bearer' } } : err(400, 100, 'Invalid verification code format.'); }
  if (req.path === 'debug_token') {
    const waba = wabaOf(q.input_token); const appId = (q.access_token ?? '').split('|')[0];
    return waba ? { status: 200, json: { data: { is_valid: true, app_id: appId, expires_at: 0, scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'], granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: [waba] }] } } } : err(400, 190, 'Invalid OAuth access token.');
  }
  const waba = wabaOf(req.token); if (!waba) return err(400, 190, 'Invalid OAuth access token.');
  const phoneId = `${waba}9`;
  let m;
  if ((m = /^(\d+)\/subscribed_apps$/.exec(req.path))) { if (m[1] !== waba) return err(403, 200, 'No permission.'); if (req.method === 'POST') subscribed.add(waba); else subscribed.delete(waba); return { status: 200, json: { success: true } }; }
  if ((m = /^(\d+)\/register$/.exec(req.path))) { if (m[1] !== phoneId) return err(403, 200, 'No permission.'); registered.add(phoneId); return { status: 200, json: { success: true } }; }
  if ((m = /^(\d+)\/media$/.exec(req.path))) { if (m[1] !== phoneId || !req.file) return err(400, 100, 'Invalid media upload.'); const id = `5550${Date.now()}${media.size}`; media.set(id, { mime: req.file.mime, bytes: req.file.bytes }); return { status: 200, json: { id } }; }
  if ((m = /^(5550\d+)$/.exec(req.path))) { const f = media.get(m[1]); return { status: 200, json: { url: `https://lookaside.fbsbx.com/fake/${m[1]}`, mime_type: f?.mime ?? 'image/png', file_size: f?.bytes.length ?? PNG.length, sha256: 'fake' } }; }
  if ((m = /^(\d+)\/message_templates$/.exec(req.path))) return m[1] === waba ? { status: 200, json: { data: [
    { id: `${waba}01`, name: 'order_update', language: 'en', category: 'UTILITY', status: 'APPROVED', components: [{ type: 'BODY', text: 'Hi {{1}}, your order {{2}} is on its way.' }, { type: 'FOOTER', text: 'Thank you' }, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Thanks' }] }] },
    { id: `${waba}02`, name: 'we_are_open', language: 'en', category: 'UTILITY', status: 'APPROVED', components: [{ type: 'BODY', text: 'We are open today until 6pm.' }] },
    { id: `${waba}03`, name: 'summer_sale', language: 'en', category: 'MARKETING', status: 'REJECTED', rejected_reason: 'INVALID_FORMAT', components: [{ type: 'BODY', text: 'Big sale!' }] },
    { id: `${waba}04`, name: 'sale_banner', language: 'en', category: 'MARKETING', status: 'APPROVED', components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'See our new range.' }] },
  ] } } : err(403, 200, 'No permission.');
  if ((m = /^(\d+)\/messages$/.exec(req.path))) return m[1] === phoneId && registered.has(phoneId) ? { status: 200, json: { messages: [{ id: `wamid.FAKE${Date.now()}` }] } } : err(400, 133010, 'Phone number not registered.');
  const onApp = waba.startsWith('99'); // local testing: accounts whose id starts with 99 behave like a number that is also used in the WhatsApp Business app
  const phone = { id: phoneId, display_phone_number: '+234 800 000 0001', verified_name: `Demo Business ${waba}`, quality_rating: 'GREEN', messaging_limit_tier: 'TIER_250', status: registered.has(phoneId) || onApp ? 'CONNECTED' : 'PENDING', platform_type: 'CLOUD_API', is_on_biz_app: onApp };
  if ((m = /^(\d+)\/phone_numbers$/.exec(req.path))) return m[1] === waba ? { status: 200, json: { data: [phone] } } : err(403, 200, 'No permission.');
  if ((m = /^(\d+)$/.exec(req.path))) { if (m[1] === phoneId) return { status: 200, json: phone }; return m[1] === waba ? { status: 200, json: { id: waba, name: `Demo Business ${waba}`, business_verification_status: 'not_verified' } } : err(403, 200, 'No permission.'); }
  return err(404, 100, 'Unknown request.');
};
