import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const jwt = vi.hoisted(() => ({ getToken: vi.fn() }));
vi.mock('next-auth/jwt', () => ({ getToken: jwt.getToken }));

import { POST } from '@/app/api/growth/collect/route';
import { prisma } from '@/lib/prisma';
import { ATTRIBUTION_COOKIE, readSourceCookie, writeSourceCookie } from '@/lib/growth/sources';

const UA = 'Mozilla/5.0 (Macintosh) Safari/605.1';
let ip = 0;
const run = (body: object, headers: Record<string, string> = {}, cookie?: string) => POST(new NextRequest('https://runvax.com/api/growth/collect', {
  method: 'POST',
  headers: { host: 'runvax.com', origin: 'https://runvax.com', 'user-agent': UA, 'x-forwarded-for': `10.0.0.${++ip}`, ...(cookie ? { cookie: `${ATTRIBUTION_COOKIE}=${cookie}` } : {}), ...headers },
  body: JSON.stringify(body),
}));
const visits = () => prisma.growthVisit.findMany();
const setCookie = (res: Response) => /rv_src=([^;]*)/.exec(res.headers.get('set-cookie') ?? '')?.[1];

beforeEach(() => { jwt.getToken.mockReset(); jwt.getToken.mockResolvedValue(null); });

describe('POST /api/growth/collect', () => {
  it('records an arrival from search, with no IP or user agent stored', async () => {
    const res = await run({ path: '/blog/a?x=1', load: true, referrer: 'https://www.google.com/' });
    const [v] = await visits();
    expect(v).toMatchObject({ path: '/blog/a', channel: 'organic', isEntry: true, referrerHost: 'google.com' });
    expect(JSON.stringify(v)).not.toContain('10.0.0.');
    expect(JSON.stringify(v)).not.toContain('Mozilla');
    expect(readSourceCookie(setCookie(res))).toMatchObject({ f: { c: 'organic', p: '/blog/a' } });
  });

  it('counts an in-app click under the same source, not as a new landing', async () => {
    const cookie = setCookie(await run({ path: '/', load: true, referrer: 'https://chatgpt.com/' }));
    await run({ path: '/faq', load: false, referrer: '' }, {}, cookie);
    expect((await visits())[1]).toMatchObject({ channel: 'ai', isEntry: false, referrerHost: null });
  });

  it.each([
    ['another site', {}, { origin: 'https://evil.example' }],
    ['a bot', {}, { 'user-agent': 'Googlebot/2.1' }],
    ['Global Privacy Control', {}, { 'sec-gpc': '1' }],
    ['Do Not Track', {}, { dnt: '1' }],
    ['a customer page', { path: '/demo/shop' }, {}],
  ])('records nothing for %s', async (_n, body, headers) => {
    const res = await run({ path: '/', load: true, referrer: '', ...body }, headers as Record<string, string>);
    expect(res.status).toBe(204);
    expect(await visits()).toHaveLength(0);
  });

  it('records nothing for admins', async () => {
    jwt.getToken.mockResolvedValue({ sub: 'a1', isAdmin: true });
    await run({ path: '/', load: true });
    expect(await visits()).toHaveLength(0);
  });

  const firstSeen = (t: number) => writeSourceCookie({ f: { c: 'organic', p: '/blog/a', t }, l: { c: 'social', p: '/', t } });

  it('attributes an account created after the first visit, once', async () => {
    const t = Date.now() - 60_000;
    const user = await prisma.user.create({ data: { email: 'n@example.test', createdAt: new Date() } });
    jwt.getToken.mockResolvedValue({ sub: user.id });
    const res = await run({ path: '/client-acquisition/overview', load: true }, {}, firstSeen(t));
    expect(await prisma.growthAttribution.findMany()).toMatchObject([{ userId: user.id, firstChannel: 'organic', lastChannel: 'social', firstLandingPath: '/blog/a' }]);
    expect(await visits()).toHaveLength(0); // signed-in use is not marketing traffic

    const spy = vi.spyOn(prisma.user, 'findUnique');
    await run({ path: '/', load: true }, {}, setCookie(res));
    expect(spy).not.toHaveBeenCalled();
  });

  it('does not credit a visit for an account that already existed', async () => {
    const user = await prisma.user.create({ data: { email: 'o@example.test', createdAt: new Date(Date.now() - 86_400_000) } });
    jwt.getToken.mockResolvedValue({ sub: user.id });
    await run({ path: '/', load: true }, {}, firstSeen(Date.now()));
    expect(await prisma.growthAttribution.findMany()).toHaveLength(0);
  });

  it('stays quiet when the table is missing', async () => {
    vi.spyOn(prisma.growthVisit, 'create').mockRejectedValue(new Error('table does not exist'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await run({ path: '/', load: true })).status).toBe(204);
  });
});
