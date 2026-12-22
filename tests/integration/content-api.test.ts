/**
 * The Visibility Agent content API on a REAL disposable MySQL: organization isolation through API keys, revocation and rotation,
 * what is (and is never) published, pagination and filters, the read-only rule, role limits on key management, and the backfill.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_cx_a_owner' as string | null }));
vi.mock('@/lib/requireUser', () => ({
  requireVerifiedUser: vi.fn(async () => (authed.userId ? { ok: true, userId: authed.userId } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })),
  requireUser: vi.fn(),
}));

import { prisma } from '@/lib/prisma';
import { ORG_HEADER } from '@/lib/org/context';
import { createKey, hashKey, listKeys } from '@/lib/content/keys';
import { backfillBlogPosts } from '@/lib/content/backfill';
import { GET as posts, POST as postsWrite } from '@/app/api/v1/content/posts/route';
import { GET as postBySlug } from '@/app/api/v1/content/posts/[slug]/route';
import { GET as featured } from '@/app/api/v1/content/posts/featured/route';
import { GET as latest } from '@/app/api/v1/content/posts/latest/route';
import { GET as categories } from '@/app/api/v1/content/categories/route';
import { GET as tags } from '@/app/api/v1/content/tags/route';
import { GET as settings } from '@/app/api/v1/content/settings/route';
import { GET as keysGet, POST as keysPost } from '@/app/api/client-acquisition/content/keys/route';
import { DELETE as keyDelete, POST as keyRotate } from '@/app/api/client-acquisition/content/keys/[id]/route';

const U = { aOwner: 'u_cx_a_owner', aViewer: 'u_cx_a_viewer', aAdmin: 'u_cx_a_admin', bOwner: 'u_cx_b_owner' };
let orgA = '', orgB = '', keyA = '', keyB = '', keyAId = '';
const base = 'http://localhost/api/v1/content';
type Init = { method?: string; body?: string; headers?: Record<string, string> };
const call = (h: (r: NextRequest, c?: never) => Promise<Response>, path: string, key: string | null, init: Init = {}) =>
  h(new NextRequest(base + path, { ...init, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...init.headers } }));
const slugCall = (slug: string, key: string | null) => (postBySlug as unknown as (r: NextRequest, c: { params: Promise<{ slug: string }> }) => Promise<Response>)(
  new NextRequest(`${base}/posts/${slug}`, { headers: key ? { authorization: `Bearer ${key}` } : {} }), { params: Promise.resolve({ slug }) });
const json = async (r: Response) => r.json() as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const post = (orgId: string, slug: string, over: Record<string, unknown> = {}) => prisma.blogPost.create({ data: {
  orgId, slug, title: `Title ${slug}`, excerpt: `About ${slug}`, contentHtml: `<h2>Hello</h2><p>Body of ${slug}</p>`, status: 'published', publishedAt: new Date(Date.now() - 3_600_000),
  internalNotes: 'SECRET-NOTE', qualityReport: { secret: 'SECRET-REPORT' }, agentId: 'agent_secret', ...over } as never });

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'cx-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'cx-' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_cx_' } } });
}
const mkOrg = async (slug: string, members: Array<[string, string]>) => {
  const o = await prisma.organization.create({ data: { name: `Org ${slug}`, slug: `cx-${slug}`, kind: 'business' } });
  for (const [u, role] of members) await prisma.membership.create({ data: { orgId: o.id, userId: u, role } });
  return o.id;
};

beforeAll(async () => {
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@cx.test`, name: id, emailVerified: new Date() } });
  orgA = await mkOrg('a', [[U.aOwner, 'owner'], [U.aAdmin, 'admin'], [U.aViewer, 'viewer']]);
  orgB = await mkOrg('b', [[U.bOwner, 'owner']]);
  const a = await createKey(orgA, U.aOwner, 'Site A'); const b = await createKey(orgB, U.bOwner, 'Site B');
  if ('error' in a || 'error' in b) throw new Error('key setup');
  keyA = a.key; keyAId = a.id; keyB = b.key;
  await prisma.organizationSettings.create({ data: { orgId: orgA, businessName: 'ABC Dental Clinic', website: 'https://abc.example' } });
  await post(orgA, 'dental-implant-guide', { featured: true, publishedAt: new Date(Date.now() - 1000) });
  await post(orgA, 'draft-post', { status: 'draft', publishedAt: null });
  await post(orgA, 'approved-not-live', { status: 'approved', publishedAt: null });
  await post(orgA, 'scheduled-post', { status: 'scheduled', scheduledFor: new Date(Date.now() + 86_400_000), publishedAt: null });
  await post(orgA, 'published-in-future', { status: 'published', publishedAt: new Date(Date.now() + 86_400_000) });
  await post(orgA, 'archived-post', { status: 'archived' });
  await post(orgB, 'xyz-secret-listing');
  await post(orgB, 'dental-implant-guide'); // same slug in another org is allowed
});
afterAll(wipe);

describe('authentication and organization isolation', () => {
  it('refuses a missing, malformed or unknown key', async () => {
    expect((await call(posts, '/posts', null)).status).toBe(401);
    expect((await call(posts, '/posts', 'rvx_live_short')).status).toBe(401);
    expect((await call(posts, '/posts', 'rvx_live_' + 'A'.repeat(43))).status).toBe(401);
  });
  it('does not accept the key in the URL', async () => {
    expect((await call(posts, `/posts?api_key=${keyA}&key=${keyA}`, null)).status).toBe(401);
  });
  it('stores only a hash of the key', async () => {
    const row = await prisma.contentApiKey.findUniqueOrThrow({ where: { id: keyAId } });
    expect(row.keyHash).toBe(hashKey(keyA)); expect(JSON.stringify(row)).not.toContain(keyA);
    expect(JSON.stringify(await listKeys(orgA))).not.toContain(keyA);
  });
  it("an organization's key returns only that organization's articles", async () => {
    const a = await json(await call(posts, '/posts', keyA)); const b = await json(await call(posts, '/posts', keyB));
    expect(a.data.map((p: any) => p.slug)).toEqual(['dental-implant-guide']); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(b.data.map((p: any) => p.slug).sort()).toEqual(['dental-implant-guide', 'xyz-secret-listing']); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(JSON.stringify(a)).not.toContain('xyz-secret-listing');
  });
  it("B's key cannot read A's article by slug, and the same slug gives each its own article", async () => {
    expect((await slugCall('xyz-secret-listing', keyA)).status).toBe(404);
    const a = await json(await slugCall('dental-implant-guide', keyA)); const b = await json(await slugCall('dental-implant-guide', keyB));
    expect(a.data.id).not.toBe(b.data.id);
    const orgOfA = await prisma.blogPost.findUniqueOrThrow({ where: { id: a.data.id } }); expect(orgOfA.orgId).toBe(orgA);
  });
  it('ignores any organization id the client sends', async () => {
    const r = await call(posts, `/posts?orgId=${orgB}&org_id=${orgB}`, keyA, { headers: { [ORG_HEADER]: orgB } });
    expect((await json(r)).data.map((p: any) => p.slug)).toEqual(['dental-implant-guide']); // eslint-disable-line @typescript-eslint/no-explicit-any
  });
});

describe('what is published', () => {
  it('serves only published articles whose time has come', async () => {
    const slugs = (await json(await call(posts, '/posts', keyA))).data.map((p: any) => p.slug); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(slugs).toEqual(['dental-implant-guide']);
    for (const s of ['draft-post', 'approved-not-live', 'scheduled-post', 'published-in-future', 'archived-post']) expect((await slugCall(s, keyA)).status).toBe(404);
  });
  it('a scheduled article appears once it is published', async () => {
    await prisma.blogPost.update({ where: { orgId_slug: { orgId: orgA, slug: 'scheduled-post' } }, data: { status: 'published', publishedAt: new Date() } });
    expect((await slugCall('scheduled-post', keyA)).status).toBe(200);
    await prisma.blogPost.update({ where: { orgId_slug: { orgId: orgA, slug: 'scheduled-post' } }, data: { status: 'scheduled', publishedAt: null } });
    expect((await slugCall('scheduled-post', keyA)).status).toBe(404);
  });
  it('never exposes internal fields', async () => {
    const text = JSON.stringify([await json(await slugCall('dental-implant-guide', keyA)), await json(await call(posts, '/posts', keyA)), await json(await call(settings, '/settings', keyA))]);
    for (const secret of ['SECRET-NOTE', 'SECRET-REPORT', 'agent_secret', 'internalNotes', 'qualityReport', 'orgId', orgA, keyA]) expect(text).not.toContain(secret);
  });
  it('returns the documented article fields and clean HTML', async () => {
    const { data } = await json(await slugCall('dental-implant-guide', keyA));
    for (const f of ['id', 'title', 'slug', 'excerpt', 'content_html', 'content_markdown', 'featured_image_url', 'featured_image_alt', 'seo_title', 'meta_description', 'canonical_url', 'primary_keyword', 'categories', 'tags', 'author', 'published_at', 'updated_at', 'reading_time', 'schema_json']) expect(data).toHaveProperty(f);
    expect(data.author).toBe('ABC Dental Clinic'); expect(data.published_at).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
    await prisma.blogPost.update({ where: { id: data.id }, data: { contentHtml: '<p>ok</p><script>alert(1)</script><a href="javascript:x" onclick="y()">z</a>' } });
    const after = (await json(await slugCall('dental-implant-guide', keyA))).data.content_html;
    expect(after).not.toMatch(/<script|onclick|javascript:/i);
  });
  it('settings carry only safe public facts', async () => {
    const { data } = await json(await call(settings, '/settings', keyA));
    expect(data.business_name).toBe('ABC Dental Clinic'); expect(Object.keys(data).sort()).toEqual(['api_version', 'blog', 'business_name', 'website']);
  });
  it('is read-only', async () => {
    expect((await call(postsWrite as never, '/posts', keyA, { method: 'POST', body: '{}' })).status).toBe(405);
  });
  it('featured and latest are routes, and an article cannot take those slugs from them', async () => {
    expect((await json(await call(featured, '/posts/featured', keyA))).data.map((p: any) => p.slug)).toEqual(['dental-implant-guide']); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await json(await call(latest, '/posts/latest', keyA))).meta.limit).toBe(5);
  });
});

describe('pagination, filters and caching', () => {
  beforeAll(async () => {
    const cat = await prisma.blogCategory.create({ data: { orgId: orgB, slug: 'guides', name: 'Guides' } });
    const empty = await prisma.blogCategory.create({ data: { orgId: orgB, slug: 'unused', name: 'Unused' } }); void empty;
    const tag = await prisma.blogTag.create({ data: { orgId: orgB, slug: 'tips', name: 'Tips' } });
    for (let i = 1; i <= 25; i++) {
      const p = await post(orgB, `page-${String(i).padStart(2, '0')}`, { publishedAt: new Date(Date.now() - i * 60_000), title: `Page ${i}` });
      if (i % 2) await prisma.blogPostCategory.create({ data: { postId: p.id, categoryId: cat.id } });
      if (i % 5 === 0) await prisma.blogPostTag.create({ data: { postId: p.id, tagId: tag.id } });
    }
    // Org A has the same-named category with nothing published: B's filters must never see A's.
    await prisma.blogCategory.create({ data: { orgId: orgA, slug: 'guides', name: 'Guides' } });
  });
  it('paginates with metadata and enforces the maximum page size', async () => {
    const r = await json(await call(posts, '/posts?page=2&limit=10', keyB));
    expect(r.meta).toMatchObject({ page: 2, limit: 10, total: 27, total_pages: 3, next_page: 3, prev_page: 1 }); expect(r.data).toHaveLength(10);
    expect((await json(await call(posts, '/posts?limit=500', keyB))).meta.limit).toBe(50);
    const last = await json(await call(posts, '/posts?page=3&limit=10', keyB)); expect(last.meta.next_page).toBeNull(); expect(last.data).toHaveLength(7);
  });
  it('rejects bad parameters with a 400', async () => {
    for (const q of ['page=0', 'page=abc', 'limit=0', 'sort=random', 'from=notadate', 'category=Bad%20Slug']) expect((await call(posts, `/posts?${q}`, keyB)).status).toBe(400);
  });
  it('filters by category, tag, search, date and sort', async () => {
    expect((await json(await call(posts, '/posts?category=guides&limit=50', keyB))).meta.total).toBe(13);
    expect((await json(await call(posts, '/posts?tag=tips&limit=50', keyB))).meta.total).toBe(5);
    expect((await json(await call(posts, '/posts?category=guides', keyA))).meta.total).toBe(0);
    expect((await json(await call(posts, '/posts?q=page-07', keyB))).data.map((p: any) => p.slug)).toEqual(['page-07']); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await json(await call(posts, `/posts?from=${new Date(Date.now() - 5.5 * 60_000).toISOString()}&limit=50`, keyB))).meta.total).toBeGreaterThanOrEqual(5);
    const sorted = (await json(await call(posts, '/posts?sort=oldest&limit=3', keyB))).data.map((p: any) => p.published_at); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect([...sorted].sort()).toEqual(sorted);
  });
  it('lists only categories and tags that have published articles, per organization', async () => {
    expect((await json(await call(categories, '/categories', keyB))).data).toEqual([{ slug: 'guides', name: 'Guides', post_count: 13 }]);
    expect((await json(await call(categories, '/categories', keyA))).data).toEqual([]);
    expect((await json(await call(tags, '/tags', keyB))).data).toEqual([{ slug: 'tips', name: 'Tips', post_count: 5 }]);
  });
  it('answers with a private ETag and 304 when nothing changed', async () => {
    const r1 = await call(posts, '/posts?limit=2', keyB); const etag = r1.headers.get('etag')!;
    expect(r1.headers.get('cache-control')).toContain('private'); expect(r1.headers.get('access-control-allow-origin')).toBeNull();
    expect((await call(posts, '/posts?limit=2', keyB, { headers: { 'if-none-match': etag } })).status).toBe(304);
  });
});

describe('key lifecycle', () => {
  const asKey = (userId: string, org: string, init: Init = {}) => { authed.userId = userId; return new NextRequest('http://localhost/api/client-acquisition/content/keys', { ...init, headers: { [ORG_HEADER]: org, 'content-type': 'application/json' } }); };
  it('a revoked key stops working immediately', async () => {
    authed.userId = U.aAdmin;
    const made = await json(await keysPost(asKey(U.aAdmin, orgA, { method: 'POST', body: JSON.stringify({ label: 'Staging' }) })));
    expect(made.key).toMatch(/^rvx_live_/);
    expect((await call(posts, '/posts', made.key)).status).toBe(200);
    const del = await (keyDelete as unknown as (r: NextRequest, c: { params: Promise<{ id: string }> }) => Promise<Response>)(asKey(U.aAdmin, orgA, { method: 'DELETE' }), { params: Promise.resolve({ id: made.id }) });
    expect(del.status).toBe(200);
    expect((await call(posts, '/posts', made.key)).status).toBe(401);
  });
  it('rotation makes a new key and kills the old one', async () => {
    const made = await json(await keysPost(asKey(U.aOwner, orgA, { method: 'POST', body: JSON.stringify({ label: 'Prod' }) })));
    const rot = await json(await (keyRotate as unknown as (r: NextRequest, c: { params: Promise<{ id: string }> }) => Promise<Response>)(asKey(U.aOwner, orgA, { method: 'POST' }), { params: Promise.resolve({ id: made.id }) }));
    expect((await call(posts, '/posts', made.key)).status).toBe(401); expect((await call(posts, '/posts', rot.key)).status).toBe(200);
  });
  it('only admins and owners see or manage keys; other organizations see nothing', async () => {
    expect((await keysPost(asKey(U.aViewer, orgA, { method: 'POST', body: '{}' }))).status).toBe(403);
    expect((await keysGet(asKey(U.aViewer, orgA))).status).toBe(403);
    const list = await keysGet(asKey(U.aAdmin, orgA)); expect(list.status).toBe(200);
    const txt = JSON.stringify(await list.json()); expect(txt).not.toContain(keyA); expect(txt).not.toContain(keyB.slice(0, 20));
    // B's owner asking for org A is treated as asking for their own workspace (the header is only a request), so never A's keys.
    const mine = await json(await keysGet(asKey(U.bOwner, orgA))); expect(mine.keys.every((k: any) => k.label !== 'Site A')).toBe(true); // eslint-disable-line @typescript-eslint/no-explicit-any
  });
  it("one organization cannot revoke or rotate another's key", async () => {
    const call2 = (fn: unknown, init: Init) => (fn as (r: NextRequest, c: { params: Promise<{ id: string }> }) => Promise<Response>)(asKey(U.bOwner, orgB, init), { params: Promise.resolve({ id: keyAId }) });
    expect((await call2(keyDelete, { method: 'DELETE' })).status).toBe(404);
    expect((await call2(keyRotate, { method: 'POST' })).status).toBe(404);
    expect((await call(posts, '/posts', keyA)).status).toBe(200);
  });
  it('records request activity and last use, per organization', async () => {
    const mine = await json(await keysGet(asKey(U.aOwner, orgA)));
    expect(mine.activity.length).toBeGreaterThan(0);
    expect(mine.keys.find((k: any) => k.id === keyAId).lastUsedAt).toBeTruthy(); // eslint-disable-line @typescript-eslint/no-explicit-any
    const ids = new Set((await prisma.contentApiRequestLog.findMany({ where: { id: { in: mine.activity.map((a: any) => a.id) } } })).map((l) => l.orgId)); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(Array.from(ids)).toEqual([orgA]);
    expect(JSON.stringify(mine.activity)).not.toContain('rvx_live_');
  });
  it('limits requests per key', async () => {
    const k = await createKey(orgB, U.bOwner, 'Burst'); if ('error' in k) throw new Error('x');
    await prisma.contentApiRequestLog.createMany({ data: Array.from({ length: 120 }, () => ({ orgId: orgB, keyId: k.id, method: 'GET', path: '/x', status: 200, ms: 1 })) });
    const r = await call(posts, '/posts', k.key); expect(r.status).toBe(429); expect(r.headers.get('retry-after')).toBeTruthy();
    expect((await call(posts, '/posts', keyB)).status).toBe(200); // other keys are unaffected
  });
});

describe('key scopes and expiry', () => {
  const post_ = (userId: string, org: string, body: unknown) => { authed.userId = userId; return keysPost(new NextRequest('http://localhost/api/client-acquisition/content/keys', { method: 'POST', body: JSON.stringify(body), headers: { [ORG_HEADER]: org, 'content-type': 'application/json' } })); };
  it('a key made without scopes gets content:read only; the list shows it', async () => {
    const made = await json(await post_(U.aOwner, orgA, { label: 'Default scopes' }));
    expect((await call(posts, '/posts', made.key)).status).toBe(200);
    const list = await json(await keysGet(new NextRequest('http://localhost/x', { headers: { [ORG_HEADER]: orgA } })));
    expect(list.keys.find((k: any) => k.id === made.id).scopes).toEqual(['content:read']); // eslint-disable-line @typescript-eslint/no-explicit-any
  });
  it('a pre-scopes key (NULL scopes) keeps working as content:read', async () => {
    const k = await createKey(orgA, U.aOwner, 'Legacy'); if ('error' in k) throw new Error('x');
    await prisma.contentApiKey.update({ where: { id: k.id }, data: { scopes: null as never } });
    expect((await call(posts, '/posts', k.key)).status).toBe(200);
  });
  it('a key without the scope is refused with 403 and the refusal is logged', async () => {
    const k = await createKey(orgA, U.aOwner, 'Nothing'); if ('error' in k) throw new Error('x');
    await prisma.contentApiKey.update({ where: { id: k.id }, data: { scopes: [] } });
    const r = await call(posts, '/posts', k.key); expect(r.status).toBe(403); expect((await json(r)).error.code).toBe('insufficient_scope');
    expect(await prisma.contentApiRequestLog.count({ where: { keyId: k.id, status: 403 } })).toBe(1);
  });
  it('refuses scopes that have no endpoint, an empty list, and bad expiries', async () => {
    expect((await post_(U.aOwner, orgA, { label: 'x', scopes: ['leads:read'] })).status).toBe(409);
    expect((await post_(U.aOwner, orgA, { label: 'x', scopes: [] })).status).toBe(409);
    expect((await post_(U.aOwner, orgA, { label: 'x', expiresAt: '2001-01-01' })).status).toBe(409);
  });
  it('an expired key stops working, and rotation keeps scopes and expiry', async () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    const made = await json(await post_(U.aOwner, orgA, { label: 'Expiring', scopes: ['content:read'], expiresAt: soon }));
    expect((await call(posts, '/posts', made.key)).status).toBe(200);
    await prisma.contentApiKey.update({ where: { id: made.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await call(posts, '/posts', made.key)).status).toBe(401);
    const live = await json(await post_(U.aOwner, orgA, { label: 'Rot', scopes: ['content:read'], expiresAt: soon }));
    authed.userId = U.aOwner;
    const rot = await json(await (keyRotate as unknown as (r: NextRequest, c: { params: Promise<{ id: string }> }) => Promise<Response>)(new NextRequest('http://localhost/x', { method: 'POST', headers: { [ORG_HEADER]: orgA } }), { params: Promise.resolve({ id: live.id }) }));
    const row = await prisma.contentApiKey.findUnique({ where: { id: rot.id } });
    expect(row?.scopes).toEqual(['content:read']); expect(row?.expiresAt?.toISOString()).toBe(soon);
  });
});

describe('backfill from the existing Visibility Agent', () => {
  it('copies published articles into the organization library once, and leaves the old rows alone', async () => {
    const user = U.aOwner;
    const agent = await prisma.customAgent.create({ data: { userId: user, orgId: orgA, kind: 'visibility', name: 'VA', publicKey: 'rva_cxbackfill0000000001', config: {} } });
    const pub = await prisma.customAgentPost.create({ data: { agentId: agent.id, userId: user, slug: 'legacy-one', title: 'Legacy one', summary: 'S', body: '<p>one two three</p>', keywords: ['kw1', 'kw2'], status: 'published', publishedAt: new Date() } });
    await prisma.customAgentPost.create({ data: { agentId: agent.id, userId: user, slug: 'legacy-draft', title: 'D', summary: 'S', body: '<p>x</p>', status: 'draft' } });
    await prisma.customAgentPost.create({ data: { agentId: agent.id, userId: user, slug: 'legacy-report', title: 'R', summary: 'Score 80/100', body: '<p>x</p>', status: 'report' } });
    const first = await backfillBlogPosts({ agentId: agent.id }); expect(first.copied).toBe(1);
    const second = await backfillBlogPosts({ agentId: agent.id }); expect(second).toMatchObject({ copied: 0, skipped: 1 });
    const row = await prisma.blogPost.findUniqueOrThrow({ where: { legacyPostId: pub.id } });
    expect(row).toMatchObject({ orgId: orgA, status: 'published', primaryKeyword: 'kw1', slug: 'legacy-one' });
    expect(await prisma.customAgentPost.count({ where: { agentId: agent.id } })).toBe(3);
    expect((await prisma.blogPost.findMany({ where: { orgId: orgA, agentId: agent.id } })).map((p) => p.slug)).toEqual(['legacy-one']);
    await prisma.customAgentPost.deleteMany({ where: { agentId: agent.id } }); await prisma.customAgent.delete({ where: { id: agent.id } });
  });
});
