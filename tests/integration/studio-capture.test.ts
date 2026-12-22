import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';

const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: unknown; subject: string }> }));
vi.mock('@/lib/email', () => ({ createTransporter: () => ({ sendMail: async (m: { to: unknown; subject: string }) => { mail.sent.push(m); } }) }));

import { prisma } from '@/lib/prisma';
import * as lead from '@/app/api/c/[slug]/lead/route';
import { cleanAttribution, hostOfReferrer } from '@/lib/studio/page/capture';
import { sanitizePageContent } from '@/lib/studio/page/content';

process.env.SMTP_FROM = 'noreply@test.test';
let A = '', B = '', SA = '', SB = '';
const content = (over: Record<string, unknown> = {}) => sanitizePageContent({ business: 'Smile Co', headline: 'Brighter teeth', contact: { phone: '+234 803 123 4567' }, ...over });
const post = (slug: string, body: unknown, o: { origin?: string | null; raw?: string } = {}) => {
  const headers: Record<string, string> = { 'content-type': 'application/json', host: 'app.test', 'x-forwarded-for': `10.1.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
  if (o.origin !== null) headers.origin = o.origin ?? 'http://app.test';
  return lead.POST(new NextRequest(`http://app.test/api/c/${slug}/lead`, { method: 'POST', headers, body: o.raw ?? JSON.stringify(body) } as never), { params: Promise.resolve({ slug }) });
};
const id = () => `sub_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
const ok = { name: 'Ada Obi', email: 'Ada@Example.test', phone: '', message: 'Do you whiten on Saturdays?', consent: true, website: '' };

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['sc-a', 'sc-b'] } } });
  await prisma.user.deleteMany({ where: { id: { in: ['sc_owner_a', 'sc_owner_b'] } } });
  for (const u of ['sc_owner_a', 'sc_owner_b']) await prisma.user.create({ data: { id: u, email: `${u}@t.test`, name: u, emailVerified: new Date() } });
  const mk = async (slug: string, u: string) => { const o = await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: u } }); await prisma.membership.create({ data: { orgId: o.id, userId: u, role: 'owner' } }); return o.id; };
  A = await mk('sc-a', 'sc_owner_a'); B = await mk('sc-b', 'sc_owner_b');
  const mkPage = async (orgId: string, slug: string, status = 'published') => {
    const s = await prisma.campaignStudio.create({ data: { orgId, name: `Whitening ${slug}`, brief: { offer: 'Teeth whitening' } } });
    const c = content();
    await prisma.campaignPage.create({ data: { orgId, studioId: s.id, slug, status, content: c as object, publishedContent: status === 'published' ? (c as object) : undefined } });
    return s.id;
  };
  SA = await mkPage(A, 'sc-page-a'); SB = await mkPage(B, 'sc-page-b'); await mkPage(A, 'sc-draft', 'draft'); await mkPage(A, 'sc-unpub', 'unpublished');
});

describe('attribution helpers', () => {
  it('keeps only a referrer hostname and short, clean utm values', () => {
    expect(hostOfReferrer('https://www.facebook.com/some/path?token=secret')).toBe('facebook.com');
    expect(hostOfReferrer('javascript:alert(1)')).toBeNull();
    const a = cleanAttribution({ referrer: 'https://l.instagram.com/x', utm_source: 'meta<script>', utm_medium: 'cpc', utm_campaign: 'x'.repeat(300), bogus: 1 });
    expect(a.referrerHost).toBe('l.instagram.com'); expect(a.utmSource).toBe('metascript'); expect(a.utmCampaign).toHaveLength(100); expect(a.utmTerm).toBeNull();
  });
});

describe('public landing-page enquiries', () => {
  it('records the person in the CRM as a campaign lead, with attribution and consent, and notifies the owner', async () => {
    const sid = id();
    const r = await post('sc-page-a', { ...ok, submissionId: sid, attribution: { referrer: 'https://www.facebook.com/ads/x', utm_source: 'facebook', utm_medium: 'paid', utm_campaign: 'whitening-dec', utm_content: 'video1', utm_term: 'teeth' } });
    expect(r.status).toBe(200); expect((await r.json()).message).toMatch(/Thank you/);
    const contact = await prisma.crmContact.findFirstOrThrow({ where: { orgId: A, emailNorm: 'ada@example.test' } });
    const l = await prisma.crmLead.findFirstOrThrow({ where: { orgId: A, contactId: contact.id } });
    expect(l.source).toBe('campaign'); expect(l.sourceRef).toBe(`${SA}:${sid}`); expect(l.service).toBe('Teeth whitening'); expect(l.summary).toBe('Do you whiten on Saturdays?');
    const sub = await prisma.campaignSubmission.findFirstOrThrow({ where: { orgId: A, submissionId: sid } });
    expect(sub).toMatchObject({ studioId: SA, contactId: contact.id, leadId: l.id, createdLead: true, referrerHost: 'facebook.com', utmSource: 'facebook', utmMedium: 'paid', utmCampaign: 'whitening-dec', utmContent: 'video1', utmTerm: 'teeth', landingPath: '/c/sc-page-a' });
    expect(sub.consentText).toMatch(/agree to be contacted/); expect(sub.consentAt).toBeInstanceOf(Date);
    const tl = await prisma.crmInteraction.findFirstOrThrow({ where: { orgId: A, contactId: contact.id, refType: 'campaign' } });
    expect(tl.body).toContain('utm_source: facebook'); expect(tl.body).toContain('Page: /c/sc-page-a');
    await new Promise((r2) => setTimeout(r2, 300));
    const note = mail.sent.find((m) => /New enquiry/.test(m.subject));
    expect(note?.to).toEqual(['sc_owner_a@t.test']); expect(note?.subject).toContain('Ada Obi');
  });
  it('sending the same submission twice (double click, retry) changes nothing', async () => {
    const sid = id(); const before = await prisma.crmLead.count({ where: { orgId: A } });
    const a = await post('sc-page-a', { ...ok, name: 'Bola Ade', email: 'bola@example.test', submissionId: sid });
    const b = await post('sc-page-a', { ...ok, name: 'Bola Ade', email: 'bola@example.test', submissionId: sid });
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await prisma.crmLead.count({ where: { orgId: A } })).toBe(before + 1);
    expect(await prisma.campaignSubmission.count({ where: { submissionId: sid } })).toBe(1);
  });
  it('the same person enquiring again (new submission, different spelling/phone) is one contact and one open lead, history kept', async () => {
    await post('sc-page-a', { ...ok, name: 'Cee Eze', email: 'cee@example.test', phone: '0803 555 0101', submissionId: id() });
    await post('sc-page-a', { ...ok, name: 'cee eze', email: ' CEE@example.test ', phone: '', message: 'Following up', submissionId: id() });
    await post('sc-page-a', { name: 'Cee', email: 'cee@example.test', phone: '+234 803 555 0101', message: 'Third', consent: true, submissionId: id() });
    const before = mail.sent.length; await new Promise((r) => setTimeout(r, 300)); expect(mail.sent.filter((m) => /Cee/.test(m.subject)).length).toBe(1); expect(before).toBeGreaterThan(0); // owner told once per new lead, not per repeat
    const contacts = await prisma.crmContact.findMany({ where: { orgId: A, emailNorm: 'cee@example.test' } });
    expect(contacts).toHaveLength(1);
    expect(await prisma.crmLead.count({ where: { orgId: A, contactId: contacts[0].id } })).toBe(1);
    const subs = await prisma.campaignSubmission.findMany({ where: { orgId: A, contactId: contacts[0].id } });
    expect(subs).toHaveLength(3); expect(subs.filter((s) => s.createdLead)).toHaveLength(1);
    expect(await prisma.crmInteraction.count({ where: { orgId: A, contactId: contacts[0].id, refType: 'campaign' } })).toBe(3);
  });
  it('a lead already known from another source keeps its history and gains the campaign touchpoint', async () => {
    const c = await prisma.crmContact.create({ data: { orgId: A, name: 'Dee', email: 'dee@example.test', emailNorm: 'dee@example.test', source: 'manual' } });
    const old = await prisma.crmLead.create({ data: { orgId: A, contactId: c.id, source: 'manual' } });
    await post('sc-page-a', { ...ok, name: 'Dee', email: 'dee@example.test', submissionId: id() });
    expect(await prisma.crmLead.count({ where: { orgId: A, contactId: c.id } })).toBe(1);
    expect((await prisma.crmLead.findUniqueOrThrow({ where: { id: old.id } })).source).toBe('manual');
    expect((await prisma.campaignSubmission.findFirstOrThrow({ where: { contactId: c.id } })).createdLead).toBe(false);
  });
  it('tenant isolation: a submission lands only in the organization that owns the page', async () => {
    await post('sc-page-b', { ...ok, name: 'Eve', email: 'eve@example.test', submissionId: id() });
    expect(await prisma.crmContact.count({ where: { orgId: B, emailNorm: 'eve@example.test' } })).toBe(1);
    expect(await prisma.crmContact.count({ where: { orgId: A, emailNorm: 'eve@example.test' } })).toBe(0);
    expect((await prisma.campaignSubmission.findFirstOrThrow({ where: { studioId: SB } })).orgId).toBe(B);
    // an org id or studio id in the body is ignored
    await post('sc-page-b', { ...ok, name: 'Fay', email: 'fay@example.test', orgId: A, studioId: SA, submissionId: id() });
    expect(await prisma.crmContact.count({ where: { orgId: A, emailNorm: 'fay@example.test' } })).toBe(0);
  });
  it('draft, unpublished, unknown and reserved addresses accept nothing', async () => {
    for (const s of ['sc-draft', 'sc-unpub', 'no-such-page', 'admin']) expect((await post(s, { ...ok, email: 'x@example.test', submissionId: id() })).status, s).toBe(404);
    expect(await prisma.crmContact.count({ where: { emailNorm: 'x@example.test' } })).toBe(0);
  });
  it('validates server-side: consent, contact route, bad email/phone, required fields', async () => {
    const n = () => prisma.crmContact.count({ where: { orgId: A } }); const before = await n();
    const bad = async (over: Record<string, unknown>) => (await post('sc-page-a', { ...ok, submissionId: id(), ...over })).status;
    expect(await bad({ consent: false })).toBe(400);
    expect(await bad({ consent: 'yes' })).toBe(400);
    expect(await bad({ email: 'not-an-email' })).toBe(400);
    expect(await bad({ email: '', phone: '' })).toBe(400);
    expect(await bad({ name: '' })).toBe(400);
    expect(await bad({ email: '', phone: '12' })).toBe(400);
    expect(await n()).toBe(before);
  });
  it('fields the form does not offer are ignored; bot honeypot stores nothing but looks like success', async () => {
    await prisma.campaignPage.update({ where: { slug: 'sc-page-b' }, data: { publishedContent: content({ form: { fields: [{ key: 'email', label: 'Email', required: true }] } }) as object } });
    await post('sc-page-b', { email: 'only@example.test', name: 'Should Be Ignored', phone: '0803 000 0000', consent: true, submissionId: id() });
    const c = await prisma.crmContact.findFirstOrThrow({ where: { orgId: B, emailNorm: 'only@example.test' } });
    expect(c.name).toBeNull(); expect(c.phoneNorm).toBeNull();
    const bot = await post('sc-page-a', { ...ok, email: 'bot@example.test', website: 'http://spam', submissionId: id() });
    expect(bot.status).toBe(200); expect(await prisma.crmContact.count({ where: { emailNorm: 'bot@example.test' } })).toBe(0);
  });
  it('a phone-only visitor is accepted when the form does not require email', async () => {
    await prisma.campaignPage.update({ where: { slug: 'sc-page-b' }, data: { publishedContent: content({ form: { fields: [{ key: 'phone', label: 'Phone', required: true }] } }) as object } });
    expect((await post('sc-page-b', { phone: '0803 777 0000', consent: true, submissionId: id() })).status).toBe(200);
    expect(await prisma.crmContact.count({ where: { orgId: B, phoneNorm: '2348037770000' } })).toBe(1);
    expect((await post('sc-page-b', { phone: '', consent: true, submissionId: id() })).status).toBe(400);
  });
  it('refuses cross-origin and missing-origin posts, bad JSON and oversized bodies', async () => {
    expect((await post('sc-page-a', ok, { origin: 'https://evil.test' })).status).toBe(403);
    expect((await post('sc-page-a', ok, { origin: null })).status).toBe(403);
    expect((await post('sc-page-a', null, { raw: '{not json' })).status).toBe(400);
    expect((await post('sc-page-a', null, { raw: JSON.stringify({ message: 'x'.repeat(17000) }) })).status).toBe(413);
  });
  it('rate limits one visitor', async () => {
    const h = () => ({ 'content-type': 'application/json', host: 'app.test', origin: 'http://app.test', 'x-forwarded-for': '203.0.113.9' });
    const codes: number[] = [];
    for (let i = 0; i < 8; i++) codes.push((await lead.POST(new NextRequest('http://app.test/api/c/sc-page-b/lead', { method: 'POST', headers: h(), body: JSON.stringify({ phone: '0803 888 0000', consent: true, submissionId: id() }) } as never), { params: Promise.resolve({ slug: 'sc-page-b' }) })).status);
    expect(codes.slice(0, 6).every((c) => c === 200)).toBe(true); expect(codes.slice(6)).toEqual([429, 429]);
  });
  it('a suspended organization takes no enquiries', async () => {
    await prisma.organization.update({ where: { id: B }, data: { status: 'suspended' } });
    expect((await post('sc-page-b', { ...ok, email: 's@example.test', submissionId: id() })).status).toBe(404);
    await prisma.organization.update({ where: { id: B }, data: { status: 'active' } });
  });
  it('starts the CRM follow-up automation for campaign leads (held for approval), once, and skips people who opted out', async () => {
    const auto = await prisma.crmAutomation.create({ data: { orgId: A, kind: 'followup', name: 'Campaign follow-up', trigger: 'lead_created', conditions: { sources: ['campaign'] }, status: 'active', requireApproval: true, stopOn: ['replied'], steps: { create: [{ orgId: A, position: 1, delayMinutes: 0, subject: 'Thanks {{firstName}}', body: 'Hello {{firstName}}' }] } } });
    await post('sc-page-a', { ...ok, name: 'Gus', email: 'gus@example.test', submissionId: id() });
    await post('sc-page-a', { ...ok, name: 'Gus', email: 'gus@example.test', submissionId: id() });
    await new Promise((r) => setTimeout(r, 500));
    const gus = await prisma.crmContact.findFirstOrThrow({ where: { orgId: A, emailNorm: 'gus@example.test' } });
    expect(await prisma.crmAutomationRun.count({ where: { automationId: auto.id, contactId: gus.id } })).toBe(1);
    await prisma.crmContact.create({ data: { orgId: A, name: 'Opt', email: 'opt@example.test', emailNorm: 'opt@example.test', emailOptOutAt: new Date() } });
    await post('sc-page-a', { ...ok, name: 'Opt', email: 'opt@example.test', submissionId: id() });
    await new Promise((r) => setTimeout(r, 400));
    const opt = await prisma.crmContact.findFirstOrThrow({ where: { orgId: A, emailNorm: 'opt@example.test' } });
    expect(await prisma.crmAutomationRun.count({ where: { automationId: auto.id, contactId: opt.id } })).toBe(0);
  });
});
