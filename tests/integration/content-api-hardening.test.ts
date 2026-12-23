/** Hostile and odd input against the public content API and the webhook payload, on a REAL disposable MySQL. Nothing may 5xx, leak or cross organizations. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { createKey } from '@/lib/content/keys';
import { setWebhookDeps, deliverDue, type WebhookDeps } from '@/lib/content/webhooks';
import { transitionPost } from '@/lib/content/posts';
import { EXAMPLE_EVENT } from '@/lib/content/docSnippets';
import { GET as posts } from '@/app/api/v1/content/posts/route';
import { GET as postBySlug } from '@/app/api/v1/content/posts/[slug]/route';
import { GET as featured } from '@/app/api/v1/content/posts/featured/route';
import { GET as latest } from '@/app/api/v1/content/posts/latest/route';
import { GET as categories } from '@/app/api/v1/content/categories/route';
import { GET as tags } from '@/app/api/v1/content/tags/route';
import { GET as settings } from '@/app/api/v1/content/settings/route';

let orgA = '', orgB = '', keyA = '';
const base = 'http://localhost/api/v1/content';
const get = (h: (r: NextRequest, c?: never) => Promise<Response>, qs: string, headers: Record<string, string> = { authorization: `Bearer ${keyA}` }) => h(new NextRequest(`${base}/posts${qs}`, { headers }));
const slugGet = (slug: string, key = keyA) => (postBySlug as unknown as (r: NextRequest, c: { params: Promise<{ slug: string }> }) => Promise<Response>)(new NextRequest(`${base}/posts/x`, { headers: { authorization: `Bearer ${key}` } }), { params: Promise.resolve({ slug }) });
const SECRETS = /SECRET-NOTE|SECRET-REPORT|agent_secret|internalNotes|qualityReport|keyHash|agentId|orgId|createdById/;
const mk = (orgId: string, slug: string, over: Record<string, unknown> = {}) => prisma.blogPost.create({ data: { orgId, slug, title: `Title ${slug}`, excerpt: 'Short summary', contentHtml: '<p>Body</p>', status: 'published', publishedAt: new Date(Date.now() - 3_600_000), internalNotes: 'SECRET-NOTE', qualityReport: { secret: 'SECRET-REPORT' }, agentId: 'agent_secret', ...over } as never });

async function wipe() {
  const ids = (await prisma.organization.findMany({ where: { slug: { startsWith: 'hd-' } }, select: { id: true } })).map((o) => o.id);
  if (ids.length) await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'hd-' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_hd_' } } });
}
beforeAll(async () => {
  process.env.NEXTAUTH_SECRET ||= 'test-secret-hardening';
  await wipe();
  await prisma.user.create({ data: { id: 'u_hd_a', email: 'u_hd_a@hd.test', name: 'a', emailVerified: new Date() } });
  orgA = (await prisma.organization.create({ data: { name: 'A', slug: 'hd-a', kind: 'business' } })).id; orgB = (await prisma.organization.create({ data: { name: 'B', slug: 'hd-b', kind: 'business' } })).id;
  await prisma.membership.create({ data: { orgId: orgA, userId: 'u_hd_a', role: 'owner' } });
  const k = await createKey(orgA, 'u_hd_a', 'Site'); if ('error' in k) throw new Error('key'); keyA = k.key;
  await mk(orgA, 'real-article'); await mk(orgB, 'b-only-article'); await mk(orgA, 'draft-one', { status: 'draft', publishedAt: null });
});
afterAll(async () => { setWebhookDeps(null); await wipe(); });

describe('hostile query strings', () => {
  const bad = ['?page=0', '?page=-1', '?page=1e9', '?page=NaN', '?page=1.5', '?page=99999999999999999999', '?limit=0', '?limit=-5', '?limit=abc', '?limit=1%00', '?sort=title;DROP TABLE BlogPost', '?sort[]=x', '?category=../../etc/passwd', '?category=a%27%20OR%201=1', '?tag=%00', '?from=not-a-date', '?to=2026-13-45', `?q=${'x'.repeat(5000)}`, '?q=%25', '?q=_', "?q=' OR '1'='1", '?page=1&page=2&limit=3&limit=4', '?category=' + 'a'.repeat(300), '?__proto__[x]=1', '?constructor=1'];
  it.each(bad)('%s never causes a server error and never leaks', async (qs) => {
    const r = await get(posts, qs); expect(r.status).toBeLessThan(500); const t = await r.text(); expect(t).not.toMatch(SECRETS); expect(t).not.toContain('b-only-article');
    if (r.status === 200) expect(JSON.parse(t).data.every((p: { slug: string }) => ['real-article'].includes(p.slug))).toBe(true);
  });
  it('a LIKE wildcard in a search is matched as text, so it cannot reveal other articles', async () => { for (const q of ['%25', '_']) { const j = await (await get(posts, `?q=${q}`)).json(); expect(j.meta.total).toBe(0); } });
  it('a huge limit is capped, not refused with a crash', async () => { const j = await (await get(posts, '?limit=100000')).json(); expect(j.meta.limit).toBe(50); });
});

describe('hostile slugs', () => {
  const slugs = ['../../etc/passwd', 'a/b', '%2e%2e%2f', '..', 'UPPER', 'real article', 'real-article%00', 'real-article\n', "x' OR '1'='1", '😀', 'a'.repeat(500), 'featured%2fx', '__proto__', 'constructor', 'b-only-article', 'draft-one'];
  it.each(slugs)('%j is a plain 404', async (s) => { const r = await slugGet(s); expect(r.status).toBe(404); expect(await r.text()).not.toMatch(SECRETS); });
  it('the real article is found, and carries no internal field', async () => { const r = await slugGet('real-article'); expect(r.status).toBe(200); expect(await r.text()).not.toMatch(SECRETS); });
});

describe('hostile headers', () => {
  const heads: Array<[string, Record<string, string>]> = [
    ['bearer with no key', { authorization: 'Bearer' }], ['bearer with spaces in the key', { authorization: `Bearer ${keyA} extra` }], ['basic auth', { authorization: `Basic ${Buffer.from('a:b').toString('base64')}` }],
    ['huge key', { authorization: `Bearer ${'k'.repeat(8000)}` }], ['key lower-cased', { authorization: `Bearer ${keyA.toLowerCase()}` }], ['key with a letter changed', { authorization: `Bearer ${keyA.slice(0, -1)}${keyA.endsWith('A') ? 'B' : 'A'}` }],
    ['a different org id in headers', { 'x-org-id': orgB, 'x-organization-id': orgB, authorization: `Bearer ${keyA}` }],
  ];
  it.each(heads)('%s', async (_n, h) => {
    const r = await get(posts, '', h); expect(r.status).toBeLessThan(500); const t = await r.text(); expect(t).not.toContain('b-only-article'); expect(t).not.toMatch(SECRETS);
    if (r.status !== 200) expect([400, 401, 403]).toContain(r.status);
  });
  it('the organization is only ever the key’s, whatever else is sent', async () => {
    const r = await get(posts, `?orgId=${orgB}&organizationId=${orgB}`, { authorization: `Bearer ${keyA}`, 'x-org-id': orgB }); const j = await r.json();
    expect(j.data.map((p: { slug: string }) => p.slug)).toEqual(['real-article']);
  });
});

describe('every public endpoint', () => {
  const eps: Array<[string, (r: NextRequest, c?: never) => Promise<Response>]> = [['posts', posts], ['featured', featured], ['latest', latest], ['categories', categories], ['tags', tags], ['settings', settings]];
  it.each(eps)('%s: refuses anonymous callers, sends no CORS headers, is private and no-sniff', async (_n, h) => {
    const anon = await h(new NextRequest(`${base}/x`)); expect(anon.status).toBe(401); expect(anon.headers.get('access-control-allow-origin')).toBeNull();
    const ok = await h(new NextRequest(`${base}/x`, { headers: { authorization: `Bearer ${keyA}`, origin: 'https://evil.example' } }));
    expect(ok.status).toBe(200); expect(ok.headers.get('access-control-allow-origin')).toBeNull(); expect(ok.headers.get('cache-control')).toMatch(/private/); expect(ok.headers.get('x-content-type-options')).toBe('nosniff'); expect(ok.headers.get('vary')).toMatch(/authorization/i);
    expect(await ok.text()).not.toMatch(SECRETS);
  });
  it('error responses are never cached and carry no stack or SQL text', async () => {
    const r = await get(posts, '?page=0'); expect(r.status).toBe(400); expect(r.headers.get('cache-control')).toBe('no-store'); const t = await r.text(); expect(t).not.toMatch(/prisma|select |\bat \w+ \(|node_modules|\.ts:/i);
    const a = await h401(); expect(a.headers.get('cache-control')).toBe('no-store'); expect(a.headers.get('www-authenticate')).toBe('Bearer');
  });
});
const h401 = () => posts(new NextRequest(`${base}/posts`));

describe('webhook payload matches what the docs show', () => {
  it('a real published event has exactly the documented keys and no article body', async () => {
    const sent: string[] = [];
    const fake: WebhookDeps = { resolve: async () => ['93.184.216.34'], post: async (r) => { sent.push(r.body); return { status: 200 }; }, now: () => Date.now() };
    setWebhookDeps(fake);
    const hook = await prisma.contentWebhook.create({ data: { orgId: orgA, url: 'https://hooks.example.com/x', events: [], secret: (await import('@/lib/integrations/crypto')).sealSecret('whsec_test'), createdById: 'u_hd_a' } });
    const p = await mk(orgA, 'to-publish', { status: 'approved', publishedAt: null, contentHtml: `<p>${'Zebrafish paragraph for the body. '.repeat(20)}</p>` });
    const res = await transitionPost(orgA, p.id, 'publish', { type: 'user', id: 'u_hd_a' }, 'manual' as never);
    expect(res).toMatchObject({ post: { status: 'published' } });
    await deliverDue({ budgetMs: 10_000 });
    expect(sent.length).toBe(1);
    const real = JSON.parse(sent[0]), doc = JSON.parse(EXAMPLE_EVENT);
    expect(Object.keys(real).sort()).toEqual(Object.keys(doc).sort()); expect(Object.keys(real.data.post).sort()).toEqual(Object.keys(doc.data.post).sort());
    expect(real.type).toBe('post.published'); expect(real.id).toMatch(/^[A-Za-z0-9_-]{8,}$/); expect(sent[0]).not.toMatch(/Zebrafish|SECRET|contentHtml/);
    await prisma.contentWebhook.delete({ where: { id: hook.id } });
  });
});
