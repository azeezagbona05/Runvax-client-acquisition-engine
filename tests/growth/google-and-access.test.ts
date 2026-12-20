import crypto from 'crypto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const session = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: session.get }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));

import { clearTokenCache, searchConsoleMissing, searchQuery } from '@/lib/growth/google';
import { isBranded, summariseQueries, windows } from '@/lib/growth/metrics';
import { GET as overview } from '@/app/api/growth/overview/route';
import { GET as connections } from '@/app/api/growth/connections/route';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

beforeEach(() => { vi.unstubAllEnvs(); clearTokenCache(); session.get.mockReset(); });

describe('admin only', () => {
  const get = (route: (r: NextRequest) => Promise<Response>) => route(new NextRequest('http://localhost/api/growth/x'));
  it.each([['overview', overview], ['connections', connections]])('%s refuses signed-out and non-admin callers', async (_n, route) => {
    session.get.mockResolvedValue(null);
    expect((await get(route)).status).toBe(401);
    session.get.mockResolvedValue({ user: { id: 'u', email: 'someone@example.test' } });
    expect((await get(route)).status).toBe(403);
  });
});

describe('Search Console', () => {
  it('says what is missing and never calls Google without it', () => {
    vi.stubEnv('GOOGLE_SERVICE_ACCOUNT_JSON', '');
    vi.stubEnv('GSC_SITE_URL', '');
    expect(searchConsoleMissing()).toEqual(['GOOGLE_SERVICE_ACCOUNT_JSON', 'GSC_SITE_URL']);
  });

  it('signs a read-only service account token and maps the rows', async () => {
    const key = JSON.stringify({ client_email: 'svc@example.iam.gserviceaccount.com', private_key: privateKey });
    vi.stubEnv('GOOGLE_SERVICE_ACCOUNT_JSON', Buffer.from(key).toString('base64'));
    vi.stubEnv('GSC_SITE_URL', 'sc-domain:runvax.com');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ access_token: 't1', expires_in: 3600 }))
      .mockImplementation(async () => Response.json({ rows: [{ keys: ['runvax'], clicks: 2, impressions: 9, position: 1.2 }] }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    expect(await searchQuery('2026-12-01', '2026-12-07', 'query')).toEqual([{ key: 'runvax', clicks: 2, impressions: 9, position: 1.2 }]);
    await searchQuery('2026-12-01', '2026-12-07');
    expect(fetchMock).toHaveBeenCalledTimes(3); // the token is reused

    const assertion = (fetchMock.mock.calls[0][1].body as URLSearchParams).get('assertion')!;
    const [head, claims, sig] = assertion.split('.');
    expect(crypto.createVerify('RSA-SHA256').update(`${head}.${claims}`).verify(publicKey, sig, 'base64url')).toBe(true);
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString()).scope).not.toMatch(/auth\/(webmasters|analytics)(\s|$)/);
    expect(String(fetchMock.mock.calls[1][0])).toContain('sc-domain%3Arunvax.com');
  });

  it('reports a Google refusal without leaking the key', async () => {
    vi.stubEnv('GOOGLE_SERVICE_ACCOUNT_JSON', JSON.stringify({ client_email: 'svc@x.test', private_key: privateKey }));
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error_description: 'Invalid grant' }), { status: 400 })) as unknown as typeof fetch;
    await expect(searchQuery('2026-12-01', '2026-12-07')).rejects.toThrow('Google sign-in failed: Invalid grant');
  });
});

describe('the maths', () => {
  it('buckets positions and splits branded searches', () => {
    const q = (key: string, position: number) => ({ key, position, clicks: 1, impressions: 10 });
    const s = summariseQueries([q('runvax', 1), q('Run Vax login', 4), q('ai client acquisition', 12), q('lead tool', 40)]);
    expect(s.buckets).toEqual({ top3: 1, top10: 1, top20: 1, beyond: 1 });
    expect(s.branded.impressions).toBe(20);
    expect(s.nonBranded.impressions).toBe(20);
    expect(isBranded('runway')).toBe(false);
  });

  it('uses whole days, with an equal window before', () => {
    const w = windows(7, new Date('2026-12-12T15:00:00Z'));
    expect([w.from, w.to, w.prevFrom].map((d) => d.toISOString().slice(0, 10))).toEqual(['2026-12-06', '2026-12-13', '2026-11-29']);
  });
});
