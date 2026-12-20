import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/email', () => ({ createTransporter: () => ({ sendMail: async () => {} }) }));

import { prisma } from '@/lib/prisma';
import * as lead from '@/app/api/c/[slug]/lead/route';
import * as event from '@/app/api/c/[slug]/event/route';
import { captureFormLead } from '@/lib/studio/forms/embed';
import { createForm, disableForm, listForms, publishForm, updateForm } from '@/lib/studio/forms/store';
import { createPage } from '@/lib/studio/page/store';
import { connectCampaign, linkableCampaigns, listLandingPages } from '@/lib/studio/store';
import { sanitizePageContent } from '@/lib/studio/page/content';
import { campaignResults } from '@/lib/studio/results/load';
import { GET as sitemap } from '@/app/c/sitemap.xml/route';

let A = '', B = '', SA = '', SB = '', PAGE = '';
const UA = 'Mozilla/5.0 (iPhone) Safari/604.1';
const id = () => `sub_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
const person = (o: Record<string, unknown> = {}) => ({ name: 'Ada Obi', email: 'ada@example.test', consent: true, website: '', submissionId: id(), ...o });
const pub = (h: (req: NextRequest, ctx: { params: Promise<{ slug: string }> }) => Promise<Response>, body: unknown) => h(new NextRequest('http://app.test/api/c/fm-page', { method: 'POST', headers: { host: 'app.test', origin: 'http://app.test', 'user-agent': UA, 'x-forwarded-for': `10.7.0.${Math.floor(Math.random() * 250)}` }, body: JSON.stringify(body) } as never), { params: Promise.resolve({ slug: 'fm-page' }) });
const embed = async (orgId: string, studioId: string) => { const f = (await createForm(orgId, studioId, 'Site form'))!; return (await publishForm(orgId, f.id))!; };

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['fm-a', 'fm-b'] } } });
  await prisma.user.deleteMany({ where: { id: { in: ['fm_a', 'fm_b'] } } });
  const mk = async (slug: string, u: string) => { await prisma.user.create({ data: { id: u, email: `${u}@t.test`, name: u, emailVerified: new Date() } }); return (await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: u } })).id; };
  A = await mk('fm-a', 'fm_a'); B = await mk('fm-b', 'fm_b');
  SA = (await prisma.campaignStudio.create({ data: { orgId: A, name: 'Whitening', brief: { offer: 'Teeth whitening' } } })).id;
  SB = (await prisma.campaignStudio.create({ data: { orgId: B, name: 'Other' } })).id;
  const content = sanitizePageContent({ business: 'Smile Co', headline: 'Brighter teeth', form: { buttonText: 'Book me', fields: [{ key: 'name', required: true }, { key: 'email', required: true }] } }) as object;
  PAGE = (await prisma.campaignPage.create({ data: { orgId: A, studioId: SA, slug: 'fm-page', status: 'published', content, publishedContent: content, publishedAt: new Date() } })).id;
});

describe('forms on another website', () => {
  it('works from any address, records the enquiry in the CRM with the form and page it came from', async () => {
    const f = await embed(A, SA); const sid = id();
    const r = await captureFormLead(f.publicKey, person({ submissionId: sid, pageUrl: 'https://any-site.example/offer?token=secret#x', attribution: { utm_source: 'facebook', referrer: 'https://l.facebook.com/a' } }));
    expect(r.status).toBe(200);
    const s = await prisma.campaignSubmission.findFirstOrThrow({ where: { submissionId: sid } });
    expect(s).toMatchObject({ orgId: A, studioId: SA, formId: f.id, pageId: null, landingPath: null, pageUrl: 'https://any-site.example/offer', utmSource: 'facebook', referrerHost: 'l.facebook.com' });
    const l = await prisma.crmLead.findUniqueOrThrow({ where: { id: s.leadId } });
    expect(l).toMatchObject({ orgId: A, source: 'campaign', service: 'Teeth whitening' });
    const tl = await prisma.crmInteraction.findFirstOrThrow({ where: { contactId: s.contactId, refType: 'campaign' } });
    expect(tl.summary).toContain('website form'); expect(tl.body).toContain('Sent from: https://any-site.example/offer'); expect(tl.body).not.toContain('secret');
  });
  it('counts a repeated submission and event once, though there is no page', async () => {
    const f = await embed(A, SA); const sid = id(); const body = person({ submissionId: sid, email: 'twice@example.test' });
    await Promise.all([captureFormLead(f.publicKey, body, 'v1'), captureFormLead(f.publicKey, body, 'v1')]);
    await captureFormLead(f.publicKey, body, 'v1');
    expect(await prisma.campaignSubmission.count({ where: { formId: f.id } })).toBe(1);
    expect(await prisma.campaignEvent.count({ where: { formId: f.id, kind: 'form_submitted' } })).toBe(1);
    expect(await prisma.crmContact.count({ where: { orgId: A, emailNorm: 'twice@example.test' } })).toBe(1);
  });
  it('one person using the page and a website form is one contact and one open lead', async () => {
    const f = await embed(A, SA);
    await pub(lead.POST, person({ email: 'both@example.test' }));
    await captureFormLead(f.publicKey, person({ email: 'BOTH@example.test' }));
    const c = await prisma.crmContact.findFirstOrThrow({ where: { orgId: A, emailNorm: 'both@example.test' } });
    expect(await prisma.crmLead.count({ where: { contactId: c.id } })).toBe(1);
    expect(await prisma.campaignSubmission.count({ where: { contactId: c.id } })).toBe(2);
  });
  it('is unavailable before publishing and after being switched off; draft edits stay private', async () => {
    const f = (await createForm(A, SA, 'Draft'))!;
    expect((await captureFormLead(f.publicKey, person())).status).toBe(404);
    await publishForm(A, f.id);
    await updateForm(A, f.id, { config: { fields: [{ key: 'phone', required: true }] } });
    expect((await captureFormLead(f.publicKey, person({ email: 'draft-edit@example.test' }))).status).toBe(200);
    await publishForm(A, f.id);
    expect((await captureFormLead(f.publicKey, person())).body.fields).toEqual(['phone']);
    await disableForm(A, f.id);
    expect((await captureFormLead(f.publicKey, person({ phone: '+2348031234567' }))).status).toBe(404);
    expect((await captureFormLead('rvf_not-a-real-key', person())).status).toBe(404);
  });
  it('keeps organizations apart', async () => {
    const f = await embed(A, SA);
    expect(await createForm(B, SA, 'x')).toBeNull();
    for (const r of [await updateForm(B, f.id, { name: 'taken' }), await publishForm(B, f.id), await disableForm(B, f.id)]) expect(r).toBeNull();
    expect(await listForms(B, SA)).toEqual([]);
    const g = await embed(B, SB); await captureFormLead(g.publicKey, person({ email: 'b@example.test', orgId: A, studioId: SA }));
    expect((await prisma.campaignSubmission.findFirstOrThrow({ where: { formId: g.id } })).orgId).toBe(B);
  });
});

describe('landing pages and forms together', () => {
  it('records a form id for page enquiries and events, and results keep page figures separate from website forms', async () => {
    const before = await campaignResults(A, SA, 'all');
    const sid = id();
    await pub(event.POST, { kind: 'page_viewed', eventId: `view-${sid}` });
    expect((await pub(lead.POST, person({ submissionId: sid, email: 'page@example.test' }))).status).toBe(200);
    const hosted = await prisma.campaignForm.findUniqueOrThrow({ where: { pageId: PAGE } });
    expect(hosted.kind).toBe('hosted');
    expect((await prisma.campaignSubmission.findFirstOrThrow({ where: { submissionId: sid } })).formId).toBe(hosted.id);
    expect(await prisma.campaignEvent.count({ where: { pageId: PAGE, formId: hosted.id } })).toBeGreaterThanOrEqual(2);
    expect((await listForms(A, SA)).some((f) => f.id === hosted.id)).toBe(false);
    expect((await campaignResults(A, SA, 'all'))!.traffic.views).toBe(before!.traffic.views + 1);
  });
  it('carries the form over in both directions', async () => {
    expect((await createForm(A, SA, 'From page'))!.config).toMatchObject({ buttonText: 'Book me' });
    const s = await prisma.campaignStudio.create({ data: { orgId: A, name: 'Form first', brief: { offer: 'x' } } });
    const f = (await createForm(A, s.id, 'first'))!; await updateForm(A, f.id, { config: { buttonText: 'Call me back' } });
    const page = await createPage(A, s.id);
    expect((page!.content as { form: { buttonText: string } }).form.buttonText).toBe('Call me back');
  });
  it('lists a page in the sitemap only when the business asked for it', async () => {
    const xml = async () => (await (await sitemap()).text());
    expect(await xml()).not.toContain('/c/fm-page');
    const set = (seo: object) => prisma.campaignPage.update({ where: { id: PAGE }, data: { publishedContent: sanitizePageContent({ headline: 'h', seo }) as object } });
    await set({ indexable: true }); expect(await xml()).toContain('/c/fm-page</loc>');
    await set({ indexable: true, canonicalUrl: 'https://smile.example/offer' }); expect(await xml()).not.toContain('/c/fm-page');
  });
});

describe('landing pages connected to email campaigns', () => {
  it('connects only a campaign the caller can open, of this organization, and lists it', async () => {
    const camp = (userId: string, orgId: string | null) => prisma.outreachCampaign.create({ data: { userId, orgId, name: `c ${userId} ${orgId}`, subject: 's', body: 'b' } });
    const mine = await camp('fm_a', null), theirs = await camp('fm_b', null), elsewhere = await camp('fm_a', B);
    const scope = { userId: 'fm_a' };
    expect((await linkableCampaigns(A, scope)).map((c) => c.id)).toEqual([mine.id]);
    for (const bad of [theirs.id, elsewhere.id, 'nope', 5]) expect(await connectCampaign(A, SA, bad, scope)).toBeNull();
    expect(await connectCampaign(B, SA, mine.id, scope)).toBeNull();
    expect((await connectCampaign(A, SA, mine.id, scope))!.outreachCampaignId).toBe(mine.id);
    expect((await listLandingPages(A)).find((p) => p.id === SA)).toMatchObject({ outreachCampaignId: mine.id, page: { slug: 'fm-page' } });
    expect((await connectCampaign(A, SA, null, scope))!.outreachCampaignId).toBeNull();
  });
});
