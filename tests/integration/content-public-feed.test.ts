/** The public site-ID feed, on a real disposable MySQL: published articles of one organization only, off by default, never usable as an API key. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { currentSiteId, enableSiteId, disableSiteId } from '@/lib/content/siteId';
import { authenticateKey, listKeys, rotateKey } from '@/lib/content/keys';
import { GET as list } from '@/app/api/public/blog/[siteId]/posts/route';
import { GET as one } from '@/app/api/public/blog/[siteId]/posts/[slug]/route';

const orgs = ['org_pf_a', 'org_pf_b'];
const clean = async () => { await prisma.blogPost.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.contentApiRequestLog.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.contentApiKey.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.organization.deleteMany({ where: { id: { in: orgs } } }); };
const post = (orgId: string, slug: string, status = 'published') => prisma.blogPost.create({ data: { orgId, slug, title: slug, excerpt: 'e', contentHtml: '<p>Body</p>', internalNotes: 'SECRET-NOTE', status, source: 'manual', publishedAt: status === 'published' ? new Date(Date.now() - 1000) : null } });
const req = (path: string) => new NextRequest(`http://localhost/api/public/blog/${path}`);
const getList = (id: string) => list(req(`${id}/posts`), { params: Promise.resolve({ siteId: id }) });
const getOne = (id: string, slug: string) => one(req(`${id}/posts/${slug}`), { params: Promise.resolve({ siteId: id, slug }) });

beforeAll(async () => {
  await clean();
  for (const id of orgs) await prisma.organization.create({ data: { id, name: id, slug: id } });
  await post('org_pf_a', 'a-live'); await post('org_pf_a', 'a-draft', 'draft'); await post('org_pf_b', 'b-live');
});
afterAll(clean);

describe('public feed', () => {
  it('is off until it is turned on', async () => { expect(await currentSiteId('org_pf_a')).toBeNull(); });
  it('serves only that organization’s published articles, without bodies or internal fields, to any origin', async () => {
    const id = await enableSiteId('org_pf_a', 'u'); expect(await enableSiteId('org_pf_a', 'u')).toBe(id);
    const r = await getList(id); const text = await r.text();
    expect(r.status).toBe(200); expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(JSON.parse(text).data.map((p: { slug: string }) => p.slug)).toEqual(['a-live']);
    expect(text).not.toContain('SECRET-NOTE'); expect(text).not.toContain('content_html');
    expect((await getOne(id, 'a-live')).status).toBe(200);
    expect((await getOne(id, 'a-draft')).status).toBe(404);
    expect((await getOne(id, 'b-live')).status).toBe(404);
  });
  it('the site ID is not an API key and is not listed or rotatable as one', async () => {
    const id = (await currentSiteId('org_pf_a'))!;
    expect(await authenticateKey(id)).toBeNull();
    expect(await listKeys('org_pf_a')).toEqual([]);
    const row = await prisma.contentApiKey.findFirstOrThrow({ where: { orgId: 'org_pf_a' } });
    expect(await rotateKey('org_pf_a', row.id, 'u')).toBeNull();
  });
  it('stops at once when turned off, and an unknown ID gets nothing', async () => {
    const id = (await currentSiteId('org_pf_a'))!;
    expect(await disableSiteId('org_pf_a', 'u')).toBe(true);
    expect((await getList(id)).status).toBe(404);
    expect((await getList('rvx_pub_' + 'x'.repeat(24))).status).toBe(404);
  });
});
