// Google Search Console and Analytics (GA4) over their REST APIs, signed in as a service account
// (OAuth 2.0 JWT grant). Read-only scopes. No credential ever leaves the server or appears in an error.
import crypto from 'crypto';

const SCOPES = 'https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

interface ServiceAccount { client_email: string; private_key: string }

/** GOOGLE_SERVICE_ACCOUNT_JSON may be the key file's JSON, or that JSON base64-encoded. */
export function serviceAccount(): ServiceAccount | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const o = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')) as Partial<ServiceAccount>;
    return o.client_email && o.private_key ? { client_email: o.client_email, private_key: o.private_key } : null;
  } catch { return null; }
}

export const searchConsoleMissing = (): string[] => [
  ...(serviceAccount() ? [] : ['GOOGLE_SERVICE_ACCOUNT_JSON']),
  ...(process.env.GSC_SITE_URL ? [] : ['GSC_SITE_URL']),
];
export const analyticsMissing = (): string[] => [
  ...(serviceAccount() ? [] : ['GOOGLE_SERVICE_ACCOUNT_JSON']),
  ...(/^\d+$/.test(process.env.GA4_PROPERTY_ID ?? '') ? [] : ['GA4_PROPERTY_ID']),
];

let cached: { token: string; until: number; who: string } | null = null;
export const clearTokenCache = () => { cached = null; };

async function accessToken(): Promise<string> {
  const sa = serviceAccount();
  if (!sa) throw new Error('No Google service account is configured.');
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.who === sa.client_email && cached.until > now + 60) return cached.token;
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: SCOPES, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`;
  let signature: string;
  try {
    signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  } catch { throw new Error('The service account private key could not be read.'); }
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !body.access_token) throw new Error(`Google sign-in failed: ${body.error_description ?? res.status}`);
  cached = { token: body.access_token, until: now + (body.expires_in ?? 3600), who: sa.client_email };
  return cached.token;
}

async function post<T>(url: string, payload: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok || !body) {
    if (res.status === 429) throw new Error('Google API quota reached. Try again later.');
    throw new Error(`Google API ${res.status}: ${body?.error?.message ?? 'no details'}`.slice(0, 300));
  }
  return body;
}

export interface GscRow { key: string; clicks: number; impressions: number; position: number }

/** Search Console performance between two dates (inclusive), grouped by one dimension or not at all. */
export async function searchQuery(from: string, to: string, dimension?: 'date' | 'query' | 'page' | 'device' | 'country', rowLimit = 1000): Promise<GscRow[]> {
  const site = encodeURIComponent(process.env.GSC_SITE_URL ?? '');
  const body = await post<{ rows?: Array<{ keys?: string[]; clicks?: number; impressions?: number; position?: number }> }>(
    `https://www.googleapis.com/webmasters/v3/sites/${site}/searchAnalytics/query`,
    { startDate: from, endDate: to, rowLimit, ...(dimension ? { dimensions: [dimension] } : {}) },
  );
  return (body.rows ?? []).map((r) => ({ key: r.keys?.[0] ?? '', clicks: r.clicks ?? 0, impressions: r.impressions ?? 0, position: r.position ?? 0 }));
}

/** GA4 sessions and users by default channel group. */
export async function analyticsByChannel(from: string, to: string): Promise<Array<{ channel: string; sessions: number; users: number }>> {
  const body = await post<{ rows?: Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }> }>(
    `https://analyticsdata.googleapis.com/v1beta/properties/${process.env.GA4_PROPERTY_ID}:runReport`,
    { dateRanges: [{ startDate: from, endDate: to }], dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }, { name: 'totalUsers' }] },
  );
  return (body.rows ?? []).map((r) => ({
    channel: r.dimensionValues?.[0]?.value ?? 'Unassigned',
    sessions: Number(r.metricValues?.[0]?.value ?? 0),
    users: Number(r.metricValues?.[1]?.value ?? 0),
  }));
}

export interface Inspection { url: string; verdict: string; coverage: string; indexed: boolean; lastCrawl: string | null; googleCanonical: string | null; robots: string | null }

/** Search Console URL Inspection: what Google itself says about one page of the verified property. */
export async function inspectUrl(url: string): Promise<Inspection> {
  const body = await post<{ inspectionResult?: { indexStatusResult?: { verdict?: string; coverageState?: string; lastCrawlTime?: string; googleCanonical?: string; robotsTxtState?: string } } }>(
    'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',
    { inspectionUrl: url, siteUrl: process.env.GSC_SITE_URL ?? '' },
  );
  const r = body.inspectionResult?.indexStatusResult;
  return {
    url,
    verdict: r?.verdict ?? 'UNKNOWN',
    coverage: r?.coverageState ?? 'No details',
    indexed: r?.verdict === 'PASS',
    lastCrawl: r?.lastCrawlTime ?? null,
    googleCanonical: r?.googleCanonical ?? null,
    robots: r?.robotsTxtState ?? null,
  };
}

/** Queries with the page that showed for each, for estimating which searches lead to sign-ups. */
export async function searchPageQueries(from: string, to: string, rowLimit = 5000): Promise<Array<{ page: string; query: string; clicks: number; impressions: number }>> {
  const site = encodeURIComponent(process.env.GSC_SITE_URL ?? '');
  const body = await post<{ rows?: Array<{ keys?: string[]; clicks?: number; impressions?: number }> }>(
    `https://www.googleapis.com/webmasters/v3/sites/${site}/searchAnalytics/query`,
    { startDate: from, endDate: to, rowLimit, dimensions: ['page', 'query'] },
  );
  return (body.rows ?? []).map((r) => ({ page: r.keys?.[0] ?? '', query: r.keys?.[1] ?? '', clicks: r.clicks ?? 0, impressions: r.impressions ?? 0 }));
}
