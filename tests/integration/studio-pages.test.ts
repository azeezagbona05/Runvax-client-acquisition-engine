import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

let uid = 'sp_owner';
vi.mock('@/lib/requireUser', () => {
  const f = async () => (uid ? { ok: true, userId: uid } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) });
  return { requireVerifiedUser: f, requireUser: f };
});
vi.mock('@/lib/usage', () => ({ checkAndIncrementAI: async () => ({ ok: true }) }));

import { prisma } from '@/lib/prisma';
import * as pageRoute from '@/app/api/studio/campaigns/[id]/page/route';
import * as publish from '@/app/api/studio/campaigns/[id]/page/publish/route';
import * as unpublish from '@/app/api/studio/campaigns/[id]/page/unpublish/route';
import * as preview from '@/app/api/studio/campaigns/[id]/page/preview/route';
import { loadPublicPage } from '@/lib/studio/page/store';

const USERS = ['sp_owner', 'sp_manager', 'sp_agent', 'sp_viewer', 'sp_other'];
let ORG = '', OTHER = '', S1 = '', S2 = '', SO = '';
const req = (org: string, method = 'GET', body?: unknown) => new NextRequest('http://x/api', { method, headers: { 'content-type': 'application/json', 'x-org-id': org }, body: body === undefined ? undefined : JSON.stringify(body) } as never);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const J = async (r: Response) => r.json();

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['sp-main', 'sp-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: USERS } } });
  for (const id of USERS) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date() } });
  const mk = async (slug: string, m: [string, string][]) => { const o = await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: m[0][0] } }); for (const [userId, role] of m) await prisma.membership.create({ data: { orgId: o.id, userId, role } }); return o.id; };
  ORG = await mk('sp-main', [['sp_owner', 'owner'], ['sp_manager', 'manager'], ['sp_agent', 'agent'], ['sp_viewer', 'viewer']]);
  OTHER = await mk('sp-other', [['sp_other', 'owner']]);
  const st = (orgId: string, name: string) => prisma.campaignStudio.create({ data: { orgId, name, brief: { business: 'Smile Co', offer: 'Teeth whitening', objective: 'appointments', location: 'Lagos', audience: 'adults' }, strategy: { name, valueProposition: 'Brighter teeth', cta: 'Book an appointment' }, adContent: { headlines: ['Brighter teeth in Lagos'] } } }).then((r) => r.id);
  S1 = await st(ORG, 'Teeth Whitening Lagos'); S2 = await st(ORG, 'Teeth Whitening Lagos'); SO = await st(OTHER, 'Teeth Whitening Lagos');
});

describe('campaign landing pages', () => {
  let slug1 = '', token = '';
  it('an agent creates a page from the campaign; it is a private draft; creating again returns the same page', async () => {
    uid = 'sp_agent';
    const r = await pageRoute.POST(req(ORG, 'POST'), ctx(S1)); const j = await J(r);
    expect(r.status).toBe(201); slug1 = j.page.slug;
    expect(slug1).toBe('teeth-whitening-lagos'); expect(j.page.status).toBe('draft');
    expect(j.page.content.headline).toBe('Brighter teeth in Lagos'); expect(j.page.content.benefits).toEqual([]);
    expect((await J(await pageRoute.POST(req(ORG, 'POST'), ctx(S1)))).page.id).toBe(j.page.id);
    expect(await prisma.campaignPage.count({ where: { studioId: S1 } })).toBe(1);
  });
  it('slugs are globally unique: the same campaign name elsewhere gets a different address', async () => {
    uid = 'sp_agent'; const a = (await J(await pageRoute.POST(req(ORG, 'POST'), ctx(S2)))).page.slug;
    uid = 'sp_other'; const b = (await J(await pageRoute.POST(req(OTHER, 'POST'), ctx(SO)))).page.slug;
    expect(new Set([slug1, a, b]).size).toBe(3);
  });
  it('a draft is invisible to the public', async () => {
    expect(await loadPublicPage(slug1)).toBeNull(); expect(await loadPublicPage(slug1, 'guess')).toBeNull();
  });
  it('a viewer cannot create/edit/preview/publish; an agent cannot publish', async () => {
    uid = 'sp_viewer';
    expect((await pageRoute.PATCH(req(ORG, 'PATCH', { content: {} }), ctx(S1))).status).toBe(403);
    expect((await preview.POST(req(ORG, 'POST'), ctx(S1))).status).toBe(403);
    uid = 'sp_agent'; expect((await publish.POST(req(ORG, 'POST'), ctx(S1))).status).toBe(403);
    expect((await unpublish.POST(req(ORG, 'POST'), ctx(S1))).status).toBe(403);
  });
  it('a preview link shows the draft only with the right token, and a new link cancels the old one', async () => {
    uid = 'sp_agent';
    const a = await J(await preview.POST(req(ORG, 'POST'), ctx(S1))); token = new URL(a.url).searchParams.get('preview')!;
    expect(token.length).toBeGreaterThan(20);
    const row = await prisma.campaignPage.findFirstOrThrow({ where: { studioId: S1 } });
    expect(row.previewTokenHash).not.toContain(token); // only a hash is stored
    expect((await loadPublicPage(slug1, token))?.mode).toBe('preview');
    expect(await loadPublicPage(slug1, token + 'x')).toBeNull();
    const b = await J(await preview.POST(req(ORG, 'POST'), ctx(S1))); const t2 = new URL(b.url).searchParams.get('preview')!;
    expect(await loadPublicPage(slug1, token)).toBeNull(); expect((await loadPublicPage(slug1, t2))?.mode).toBe('preview');
    await prisma.campaignPage.update({ where: { id: row.id }, data: { previewExpiresAt: new Date(Date.now() - 1000) } });
    expect(await loadPublicPage(slug1, t2)).toBeNull(); // expired
  });
  it('cannot publish without a way to be reached; edits are sanitised', async () => {
    uid = 'sp_manager';
    await pageRoute.PATCH(req(ORG, 'PATCH', { content: { headline: 'Brighter teeth', show: { form: false } } }), ctx(S1));
    const r = await publish.POST(req(ORG, 'POST'), ctx(S1)); expect(r.status).toBe(422);
    expect((await J(r)).error).toMatch(/enquiry form or add a phone/i);
    const e = await J(await pageRoute.PATCH(req(ORG, 'PATCH', { layout: 'split', content: { headline: 'Brighter <i>teeth</i>', brandColor: '#112233', heroImage: { url: 'javascript:alert(1)' }, contact: { phone: '+234 803 123 4567' } } }), ctx(S1)));
    expect(e.page.layout).toBe('split'); expect(e.page.content.headline).toBe('Brighter teeth'); expect(e.page.content.heroImage).toBeNull();
    expect((await pageRoute.PATCH(req(ORG, 'PATCH', { layout: 'fancy' }), ctx(S1))).status).toBe(400);
  });
  it('a manager publishes; the live page is the published snapshot, later edits stay private until published again', async () => {
    uid = 'sp_manager';
    const r = await publish.POST(req(ORG, 'POST'), ctx(S1)); expect(r.status).toBe(200); expect((await J(r)).url).toMatch(/\/c\/teeth-whitening-lagos$/);
    expect((await loadPublicPage(slug1))?.mode).toBe('live');
    const ed = await J(await pageRoute.PATCH(req(ORG, 'PATCH', { content: { headline: 'DRAFT EDIT', contact: { phone: '+234 803 123 4567' } } }), ctx(S1)));
    expect(ed.page.hasUnpublishedChanges).toBe(true);
    expect((await loadPublicPage(slug1))?.content.headline).toBe('Brighter teeth');
    await publish.POST(req(ORG, 'POST'), ctx(S1)); expect((await loadPublicPage(slug1))?.content.headline).toBe('DRAFT EDIT');
  });
  it('the address cannot change while published; duplicates and reserved words are refused', async () => {
    uid = 'sp_agent'; expect((await pageRoute.PATCH(req(ORG, 'PATCH', { slug: 'new-address' }), ctx(S1))).status).toBe(409);
    uid = 'sp_manager'; await unpublish.POST(req(ORG, 'POST'), ctx(S1));
    expect(await loadPublicPage(slug1)).toBeNull();
    expect((await pageRoute.PATCH(req(ORG, 'PATCH', { slug: 'admin' }), ctx(S1))).status).toBe(400);
    const other = (await prisma.campaignPage.findFirstOrThrow({ where: { studioId: S2 } })).slug;
    expect((await pageRoute.PATCH(req(ORG, 'PATCH', { slug: other }), ctx(S1))).status).toBe(409);
    expect((await pageRoute.PATCH(req(ORG, 'PATCH', { slug: 'Whitening Offer' }), ctx(S1))).status).toBe(200);
    expect(await prisma.campaignPage.findFirst({ where: { slug: 'whitening-offer', status: 'unpublished' } })).not.toBeNull();
  });
  it('unpublishing removes the public copy and any preview link', async () => {
    const row = await prisma.campaignPage.findFirstOrThrow({ where: { studioId: S1 } });
    expect(row.publishedContent).toBeNull(); expect(row.previewTokenHash).toBeNull();
  });
  it('another organization cannot read, edit, preview, publish or unpublish this page, nor create one for this campaign', async () => {
    uid = 'sp_other';
    expect((await J(await pageRoute.GET(req(OTHER), ctx(S1)))).page).toBeNull();
    expect((await pageRoute.POST(req(OTHER, 'POST'), ctx(S1))).status).toBe(404);
    for (const f of [() => pageRoute.PATCH(req(OTHER, 'PATCH', { layout: 'minimal' }), ctx(S1)), () => preview.POST(req(OTHER, 'POST'), ctx(S1)), () => publish.POST(req(OTHER, 'POST'), ctx(S1)), () => unpublish.POST(req(OTHER, 'POST'), ctx(S1))]) expect((await f()).status).toBe(404);
  });
  it('a suspended organization\'s published page stops resolving', async () => {
    uid = 'sp_manager'; await pageRoute.PATCH(req(ORG, 'PATCH', { slug: 'whitening-offer', content: { headline: 'H', contact: { email: 'a@b.test' } } }), ctx(S1));
    await publish.POST(req(ORG, 'POST'), ctx(S1)); expect(await loadPublicPage('whitening-offer')).not.toBeNull();
    await prisma.organization.update({ where: { id: ORG }, data: { status: 'suspended' } });
    expect(await loadPublicPage('whitening-offer')).toBeNull();
    await prisma.organization.update({ where: { id: ORG }, data: { status: 'active' } });
  });
  it('deleting a campaign deletes its page', async () => {
    await prisma.campaignStudio.delete({ where: { id: S2 } });
    expect(await prisma.campaignPage.count({ where: { studioId: S2 } })).toBe(0);
  });
});
