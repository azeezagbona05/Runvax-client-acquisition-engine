/** Connected websites on a real disposable MySQL: a site reports what it posted, only for its own organization, and can be disconnected. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { createKey, authenticateKey } from '@/lib/content/keys';
import { listConnections, publicationsFor, disconnect } from '@/lib/content/connections';
import { setWebhookDeps } from '@/lib/content/webhooks';
import { POST } from '@/app/api/v1/connect/report/route';

const orgs = ['org_cn_a', 'org_cn_b'];
const clean = async () => { for (const m of ['sitePublication', 'contentWebhookDelivery', 'contentWebhook', 'blogPost', 'contentApiRequestLog', 'contentApiKey', 'siteConnection', 'orgAuditLog'] as const) await (prisma[m] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { orgId: { in: orgs } } }); await prisma.organization.deleteMany({ where: { id: { in: orgs } } }); };
let key = '', readOnly = '', mine = '', theirs = '';
const report = async (k: string, body: unknown) => { const r = await POST(new NextRequest('http://localhost/api/v1/connect/report', { method: 'POST', headers: { authorization: `Bearer ${k}` }, body: JSON.stringify(body) })); return { status: r.status, json: await r.json() }; };
const site = { url: 'https://shop.example.com', name: 'Shop', platform: 'wordpress', version: '1.1.0' };

beforeAll(async () => {
  await clean(); setWebhookDeps({ resolve: async () => ['93.184.216.34'], post: async () => ({ status: 200 }), now: () => Date.now() } as never);
  for (const id of orgs) await prisma.organization.create({ data: { id, name: id, slug: id } });
  const post = (orgId: string) => prisma.blogPost.create({ data: { orgId, slug: 's', title: 't', excerpt: 'e', contentHtml: '<p>x</p>', status: 'published', source: 'manual', publishedAt: new Date() } });
  mine = (await post('org_cn_a')).id; theirs = (await post('org_cn_b')).id;
  key = ((await createKey('org_cn_a', 'u', 'WordPress plugin', { scopes: ['content:read', 'content:report'] })) as { key: string }).key;
  readOnly = ((await createKey('org_cn_a', 'u', 'reader', { scopes: ['content:read'] })) as { key: string }).key;
});
afterAll(async () => { setWebhookDeps(null); await clean(); });

describe('website report-back', () => {
  it('needs the report permission', async () => { expect((await report(readOnly, { site, items: [] })).status).toBe(403); });
  it('records only this organization’s articles and only links on the reporting site', async () => {
    const r = await report(key, { site, items: [{ postId: mine, remoteId: '7', url: 'https://evil.example.net/x', status: 'published' }, { postId: theirs, remoteId: '8', status: 'published' }] });
    expect(r.status).toBe(200); expect(r.json.recorded).toBe(1);
    expect(await publicationsFor('org_cn_a', mine)).toMatchObject([{ site: 'Shop', status: 'published', url: null }]);
    expect(await publicationsFor('org_cn_b', theirs)).toEqual([]);
  });
  it('updates the same record instead of adding another', async () => {
    await report(key, { site, items: [{ postId: mine, remoteId: '7', url: 'https://shop.example.com/hello', status: 'published' }] });
    expect(await publicationsFor('org_cn_a', mine)).toMatchObject([{ url: 'https://shop.example.com/hello' }]);
    expect(await listConnections('org_cn_a')).toMatchObject([{ name: 'Shop', published: 1, failed: 0 }]);
  });
  it('gives the sync-now secret once, only for the site’s own address', async () => {
    expect((await report(key, { site: { ...site, notifyUrl: 'https://other.example.org/wp-json/runvax/v1/notify' }, items: [] })).json.secret).toBeUndefined();
    const first = await report(key, { site: { ...site, notifyUrl: 'https://shop.example.com/wp-json/runvax/v1/notify' }, items: [] });
    expect(first.json.secret).toMatch(/^whsec_/);
    expect((await report(key, { site: { ...site, notifyUrl: 'https://shop.example.com/wp-json/runvax/v1/notify' }, items: [] })).json.secret).toBeUndefined();
  });
  it('disconnect is limited to the owner organization, stops the key and removes the webhook', async () => {
    const [c] = await listConnections('org_cn_a');
    expect(await disconnect('org_cn_b', c.id, 'u')).toBe(false);
    expect(await disconnect('org_cn_a', c.id, 'u')).toBe(true);
    expect(await authenticateKey(key)).toBeNull();
    expect(await prisma.contentWebhook.count({ where: { orgId: 'org_cn_a' } })).toBe(0);
    expect(await listConnections('org_cn_a')).toEqual([]);
  });
});
