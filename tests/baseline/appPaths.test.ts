import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { realPath, shortPath, touchesApp } from '@/lib/appPaths';

const jwt = vi.hoisted(() => ({ getToken: vi.fn() }));
vi.mock('next-auth/jwt', () => ({ getToken: jwt.getToken }));
import { middleware } from '@/middleware';

const run = (path: string, method = 'GET') => middleware(new NextRequest(`http://localhost${path}`, { method }));
const rewrite = (r: Response) => r.headers.get('x-middleware-rewrite');
const redirect = (r: Response) => r.headers.get('location');

describe('short 2.0 addresses', () => {
  it('maps short to real for a signed-in person', () => {
    expect(realPath('/', true)).toBe('/client-acquisition');
    expect(realPath('/leads/5', true)).toBe('/client-acquisition/leads/5');
    expect(realPath('/find', true)).toBe('/client-acquisition/find');
    expect(realPath('/settings/activity', true)).toBe('/client-acquisition/settings/activity');
  });
  it('leaves public pages and the paths another page owns alone', () => {
    expect(realPath('/', false)).toBeNull();
    expect(realPath('/find', false)).toBeNull();
    expect(realPath('/settings', false)).toBeNull();
    expect(realPath('/crm', true)).toBeNull();
    expect(realPath('/campaign-studio', true)).toBeNull();
    expect(realPath('/pricing', true)).toBeNull();
    expect(realPath('/auth/signin', true)).toBeNull();
    expect(realPath('/blog/leads', true)).toBeNull();
  });
  it('maps real to short, and keeps the prefix where a short path is taken', () => {
    expect(shortPath('/client-acquisition', true)).toBe('/');
    expect(shortPath('/client-acquisition/campaigns/7', true)).toBe('/campaigns/7');
    expect(shortPath('/client-acquisition/crm', true)).toBeNull();
    expect(shortPath('/client-acquisition/campaign-studio/3', true)).toBeNull();
    expect(shortPath('/client-acquisition', false)).toBeNull();
    expect(shortPath('/client-acquisition/find', false)).toBeNull();
    expect(shortPath('/client-acquisition/leads', false)).toBe('/leads');
  });
  it('only reads the session for 2.0 addresses', () => {
    expect(touchesApp('/')).toBe(true);
    expect(touchesApp('/inbox')).toBe(true);
    expect(touchesApp('/admin')).toBe(false);
    expect(touchesApp('/pricing')).toBe(false);
  });
});

describe('middleware for 2.0 addresses', () => {
  beforeEach(() => jwt.getToken.mockReset());
  it('draws 2.0 at / for a signed-in person, and the public page for everyone else', async () => {
    jwt.getToken.mockResolvedValue({ sub: 'u1' });
    expect(rewrite(await run('/'))).toBe('http://localhost/client-acquisition');
    jwt.getToken.mockResolvedValue(null);
    const res = await run('/');
    expect(rewrite(res)).toBeNull();
    expect(redirect(res)).toBeNull();
  });
  it('sends the prefixed address to the short one, keeping the query', async () => {
    jwt.getToken.mockResolvedValue({ sub: 'u1' });
    const res = await run('/client-acquisition/campaigns?tab=sent');
    expect(res.status).toBe(308);
    expect(redirect(res)).toBe('http://localhost/campaigns?tab=sent');
    expect(redirect(await run('/client-acquisition'))).toBe('http://localhost/');
  });
  it('does not redirect a POST, and does not touch the CRM', async () => {
    jwt.getToken.mockResolvedValue({ sub: 'u1' });
    expect(redirect(await run('/client-acquisition/leads', 'POST'))).toBeNull();
    const crm = await run('/client-acquisition/crm');
    expect(redirect(crm)).toBeNull();
    expect(rewrite(crm)).toBeNull();
  });
  it('keeps the signed-out finder and settings as they were', async () => {
    jwt.getToken.mockResolvedValue(null);
    expect(rewrite(await run('/find'))).toBeNull();
    expect(redirect(await run('/client-acquisition/find'))).toBeNull();
  });
});
