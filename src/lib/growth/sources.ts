// Where a visit came from. Pure functions (no database, no server imports).

export const CHANNELS = ['organic', 'ai', 'social', 'referral', 'email', 'paid', 'direct'] as const;
export type Channel = (typeof CHANNELS)[number];

export const CHANNEL_LABELS: Record<Channel, string> = {
  organic: 'Organic search', ai: 'AI assistants', social: 'Social', referral: 'Referral', email: 'Email', paid: 'Paid', direct: 'Direct',
};

export interface Utm { source?: string; medium?: string; campaign?: string }

/** One arrival: channel, landing page, and whatever the browser told us about the source. */
export interface Touch { c: Channel; p: string; r?: string; k?: string; t: number }

// AI is checked before search: gemini.google.com and copilot.microsoft.com are assistants, not search.
const AI = /(^|\.)(chatgpt\.com|chat\.openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|you\.com|phind\.com|meta\.ai)$/;
const EMAIL = /^(mail\.|webmail\.|outlook\.)/;
const SEARCH = /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.com|yahoo\.com|yandex\.[a-z.]+|ecosia\.org|baidu\.com|search\.brave\.com)$/;
const SOCIAL = /(^|\.)(facebook\.com|fb\.com|instagram\.com|linkedin\.com|lnkd\.in|twitter\.com|x\.com|t\.co|youtube\.com|youtu\.be|tiktok\.com|reddit\.com|whatsapp\.com|wa\.me|t\.me|telegram\.org|pinterest\.com|threads\.net)$/;
// Steps inside a sign-in or a payment. Coming back from them is not a new arrival.
const PASSTHROUGH = /^(accounts\.google\.com|checkout\.paystack\.com|standard\.paystack\.co)$/;

export function hostOf(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.hostname.toLowerCase().replace(/^www\./, '').slice(0, 191) || undefined;
  } catch { return undefined; }
}

/** The channel of an arrival from outside, or null when this is a click within our own site (or a sign-in/payment round trip). */
export function channelOf(referrer: string | null | undefined, utm: Utm, ownHost: string): Channel | null {
  const host = hostOf(referrer);
  const medium = utm.medium?.toLowerCase() ?? '';
  const source = utm.source?.toLowerCase() ?? '';
  if (medium || source) {
    if (/^(cpc|ppc|paid|display|paidsocial|paid_social)/.test(medium)) return 'paid';
    if (medium === 'email' || source === 'email' || source === 'newsletter') return 'email';
    // ChatGPT and others add utm_source=<their domain> to outbound links.
    if (AI.test(source) || source === 'chatgpt' || source === 'perplexity') return 'ai';
    if (medium === 'social' || /^(facebook|instagram|linkedin|twitter|x|youtube|tiktok|whatsapp|telegram|reddit)$/.test(source)) return 'social';
    if (medium === 'organic') return 'organic';
    return 'referral';
  }
  if (!host) return 'direct';
  if (host === ownHost.toLowerCase().replace(/^www\./, '').split(':')[0] || PASSTHROUGH.test(host)) return null;
  if (AI.test(host)) return 'ai';
  if (EMAIL.test(host)) return 'email';
  if (SEARCH.test(host)) return 'organic';
  if (SOCIAL.test(host)) return 'social';
  return 'referral';
}

// Only RUNVAX's own marketing pages are counted. Customers' hosted agent pages, demo sites and chat
// widgets live on the same domain and are deliberately not on this list.
const PUBLIC_PAGE = /^\/($|(blog)(\/[a-z0-9-]+)?$|(faq|pricing|privacy|terms|market-brief|email-campaigns|claim-pro|ai-for-client-acquisition)$|(for|vs|web-design-clients)-[a-z-]+$|auth\/(signup|signin)$)/;
export const isPublicPage = (path: string) => PUBLIC_PAGE.test(path);

export function cleanPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.startsWith('/')) return null;
  const path = raw.split(/[?#]/)[0].replace(/(.)\/+$/, '$1').slice(0, 191);
  return path || '/';
}

export const isBot = (ua: string | null | undefined) =>
  !ua || /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|monitor|curl|wget|python|axios|node-fetch|facebookexternalhit|whatsapp\//i.test(ua);

const short = (v: unknown, max = 100) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
export const cleanUtm = (u: unknown): Utm => {
  const o = (u && typeof u === 'object' ? u : {}) as Record<string, unknown>;
  return { source: short(o.source), medium: short(o.medium), campaign: short(o.campaign) };
};

// ── The attribution cookie ──
// Holds only where the visitor came from. It contains no visitor ID, so on its own it identifies nobody.

export const ATTRIBUTION_COOKIE = 'rv_src';
export const ATTRIBUTION_DAYS = 90;

export interface SourceCookie { f: Touch; l: Touch; u?: string /* user already handled */ }

const cleanTouch = (v: unknown): Touch | null => {
  const t = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const p = cleanPath(t.p);
  if (!p || !CHANNELS.includes(t.c as Channel) || typeof t.t !== 'number' || !Number.isFinite(t.t)) return null;
  return { c: t.c as Channel, p, r: short(t.r, 191), k: short(t.k), t: t.t };
};

/** The cookie comes back from the browser, so every field is checked again. */
export function readSourceCookie(raw: string | undefined | null, now = Date.now()): SourceCookie | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Record<string, unknown>;
    const f = cleanTouch(o.f);
    const l = cleanTouch(o.l);
    if (!f || !l || f.t > now + 60_000 || now - f.t > ATTRIBUTION_DAYS * 86_400_000) return null;
    return { f, l, u: short(o.u, 40) };
  } catch { return null; }
}

export const writeSourceCookie = (c: SourceCookie) => Buffer.from(JSON.stringify(c)).toString('base64url');

/** First touch never changes. Last touch moves only for an arrival that has a source, so a later direct visit does not erase it. */
export function addTouch(cookie: SourceCookie | null, touch: Touch): SourceCookie {
  if (!cookie) return { f: touch, l: touch };
  return touch.c === 'direct' ? cookie : { ...cookie, l: touch };
}
