import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/email', () => ({ createTransporter: () => ({ sendMail: async () => {} }) }));

import { prisma } from '@/lib/prisma';
import * as cfg from '@/app/api/forms/[key]/config/route';
import * as sub from '@/app/api/forms/[key]/submit/route';
import * as ev from '@/app/api/forms/[key]/event/route';
import * as frame from '@/app/embed/frame/[key]/route';
import { campaignResults } from '@/lib/studio/results/load';
import { visitorHash } from '@/lib/studio/tracking/record';
import { createForm, disableForm, publishForm, updateForm } from '@/lib/studio/forms/store';

let ORG = '', STUDIO = '', KEY = '';
const ctx = (key: string) => ({ params: Promise.resolve({ key }) });
let n = 0;
const req = (url: string, body?: unknown, h: Record<string, string> = {}) => new NextRequest(url, { method: body === undefined ? 'GET' : 'POST', headers: { origin: 'https://customer-site.example', 'user-agent': 'Mozilla/5.0 (iPhone) Safari/604.1', 'x-forwarded-for': `10.9.${Math.floor(++n / 250)}.${n % 250}`, ...h }, body: body === undefined ? undefined : JSON.stringify(body) } as never);
const getCfg = (key: string) => cfg.GET(req(`http://app.test/api/forms/${key}/config`), ctx(key));
const send = (key: string, body: Record<string, unknown>) => sub.POST(req(`http://app.test/api/forms/${key}/submit`, body), ctx(key));
const person = (o: Record<string, unknown> = {}) => ({ name: 'Tobi Ade', email: `tobi${Math.random().toString(36).slice(2)}@example.test`, consent: true, website: '', submissionId: `sub_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`, ...o });

beforeAll(async () => {
  process.env.NEXTAUTH_SECRET = 'integration-secret';
  await prisma.organization.deleteMany({ where: { slug: 'ee-a' } }); await prisma.user.deleteMany({ where: { id: 'ee_a' } });
  await prisma.user.create({ data: { id: 'ee_a', email: 'ee_a@t.test', name: 'ee', emailVerified: new Date() } });
  ORG = (await prisma.organization.create({ data: { name: 'ee-a', slug: 'ee-a', kind: 'business', createdById: 'ee_a' } })).id;
  STUDIO = (await prisma.campaignStudio.create({ data: { orgId: ORG, name: 'Site only' } })).id;
  const f = (await createForm(ORG, STUDIO, 'Contact'))!; KEY = (await publishForm(ORG, f.id))!.publicKey;
});

describe('website form endpoints', () => {
  it('serves a published form to any website, with CORS, and notes where it was seen', async () => {
    const r = await getCfg(KEY); const j = await r.json();
    expect(r.status).toBe(200); expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(j.form.fields.length).toBeGreaterThan(0); expect(j.token).toBeTruthy();
    expect(JSON.stringify(j)).not.toContain(ORG);
    await new Promise((x) => setTimeout(x, 200));
    expect((await prisma.campaignForm.findUniqueOrThrow({ where: { publicKey: KEY } })).lastSeenHost).toBe('customer-site.example');
  });
  it('answers the CORS preflight', async () => {
    const r = sub.OPTIONS(); expect(r.status).toBe(204); expect(r.headers.get('access-control-allow-origin')).toBe('*');
  });
  it('refuses a post that skipped loading the form, or came too fast', async () => {
    expect((await send(KEY, person())).status).toBe(400);
    const j = await (await getCfg(KEY)).json();
    expect((await send(KEY, person({ token: j.token }))).status).toBe(400);
  });
  it('accepts an enquiry once the token has aged, and records it in the CRM against the form', async () => {
    const j = await (await getCfg(KEY)).json(); const [ts, m] = j.token.split('.');
    const aged = `${Number(ts) - 5000}.${m}`; // a genuinely old token needs its own MAC
    const { loadToken } = await import('@/lib/studio/forms/guard');
    const token = loadToken(KEY, Date.now() - 5000); void aged;
    const p = person({ token }); const r = await send(KEY, p);
    expect(r.status).toBe(200); expect(r.headers.get('access-control-allow-origin')).toBe('*');
    const s = await prisma.campaignSubmission.findFirstOrThrow({ where: { submissionId: p.submissionId } });
    expect(s.orgId).toBe(ORG); expect(s.pageId).toBeNull();
  });
  it('treats a filled hidden field as a bot: thanks, nothing stored', async () => {
    const { loadToken } = await import('@/lib/studio/forms/guard');
    const p = person({ token: loadToken(KEY, Date.now() - 5000), website: 'http://spam.test' });
    expect((await send(KEY, p)).status).toBe(200);
    expect(await prisma.campaignSubmission.count({ where: { submissionId: p.submissionId } })).toBe(0);
  });
  it('counts form views once per event, ignores other kinds, bots and Do Not Track, and never blocks the site', async () => {
    const view = (body: unknown, h: Record<string, string> = {}) => ev.POST(req(`http://app.test/api/forms/${KEY}/event`, body, h), ctx(KEY));
    const before = await prisma.campaignEvent.count({ where: { formId: (await prisma.campaignForm.findUniqueOrThrow({ where: { publicKey: KEY } })).id } });
    const b = { kind: 'form_viewed', eventId: 'view:abc123456789', pageUrl: 'https://customer-site.example/contact?secret=1', attribution: { utm_source: 'google' } };
    expect((await view(b)).status).toBe(204); expect((await view(b)).status).toBe(204); // the same event twice counts once
    expect((await view({ ...b, eventId: 'view:dnt123456789' }, { dnt: '1' })).status).toBe(204);
    expect((await view({ ...b, eventId: 'view:bot123456789' }, { 'user-agent': 'Googlebot/2.1' })).status).toBe(204);
    expect((await view({ kind: 'form_submitted', eventId: 'sub:forged123456' })).status).toBe(204); // a browser cannot claim a submission
    const rows = await prisma.campaignEvent.findMany({ where: { formId: (await prisma.campaignForm.findUniqueOrThrow({ where: { publicKey: KEY } })).id } });
    expect(rows.length - before).toBe(1);
    const e = rows.find((r) => r.eventId === 'view:abc123456789')!;
    expect(e.pageId).toBeNull(); expect(e.pageUrl).toBe('https://customer-site.example/contact'); expect(e.utmSource).toBe('google');
  });
  it('reports website-form results apart from landing-page results, and never turns missing views into zero', async () => {
    const r = (await campaignResults(ORG, STUDIO, 'all'))!;
    expect(r.website.formViews).toBe(1); expect(r.website.submissions).toBeGreaterThanOrEqual(1);
    expect(r.traffic.formViews).toBe(0); // landing-page figure is not blended
    expect(r.website.pages.find((p) => p.url === 'https://customer-site.example/contact')?.views).toBe(1);
    // a person who saw the form and then sent it from the same browser is a conversion
    const f = await prisma.campaignForm.findUniqueOrThrow({ where: { publicKey: KEY } });
    const v = visitorHash('10.1.1.1', 'ua-x', KEY);
    await prisma.campaignEvent.createMany({ data: [{ orgId: ORG, studioId: STUDIO, formId: f.id, eventId: 'view:conv0000001', kind: 'form_viewed', visitor: v }, { orgId: ORG, studioId: STUDIO, formId: f.id, eventId: 'sub:conv0000001', kind: 'form_submitted', visitor: v }] });
    const r2 = (await campaignResults(ORG, STUDIO, 'all'))!;
    expect(r2.website.formViewers).toBe(2); expect(r2.website.conversionRate).toBe(0.5);
    const other = await prisma.organization.findFirstOrThrow({ where: { slug: { not: 'ee-a' } }, select: { id: true } });
    expect(await campaignResults(other.id, STUDIO, 'all')).toBeNull();
  });
  it('serves the frame page for a valid key only, with a safe document', async () => {
    const r = await frame.GET(req(`http://app.test/embed/frame/${KEY}?c=%237c3aed`), ctx(KEY));
    const html = await r.text();
    expect(r.status).toBe(200); expect(html).toContain(`data-runvax-form="${KEY}"`); expect(html).toContain('data-color="#7c3aed"'); expect(html).toContain('noindex');
    const evil = await frame.GET(req('http://app.test/embed/frame/x?c=red'), ctx('"><script>alert(1)</script>'));
    expect(evil.status).toBe(404);
    expect(await (await frame.GET(req('http://app.test/x?c=%22%3E%3Cscript%3E'), ctx(KEY))).text()).not.toContain('<script>alert');
  });
  it('records answers to the business\'s own questions with the enquiry, and refuses answers the question does not allow', async () => {
    const f2 = (await createForm(ORG, STUDIO, 'With questions'))!;
    await updateForm(ORG, f2.id, { config: { fields: [{ key: 'name', required: true }, { key: 'email', required: true },
      { key: 'q_svc001', label: 'Service wanted', type: 'select', options: ['Whitening', 'Braces'], required: true },
      { key: 'q_age001', label: 'Age', type: 'number' }, { key: 'q_opt001', label: 'Happy to get offers', type: 'checkbox' }] } });
    const k = (await publishForm(ORG, f2.id))!.publicKey;
    const { loadToken } = await import('@/lib/studio/forms/guard');
    const go = (body: Record<string, unknown>) => sub.POST(req(`http://app.test/api/forms/${k}/submit`, { ...person(), token: loadToken(k, Date.now() - 5000), ...body }), ctx(k));
    const cfgJson = await (await cfg.GET(req(`http://app.test/api/forms/${k}/config`), ctx(k))).json();
    expect(cfgJson.form.fields.map((x: { key: string; type: string }) => `${x.key}:${x.type}`)).toEqual(['name:text', 'email:email', 'q_svc001:select', 'q_age001:number', 'q_opt001:checkbox']);
    const bad = await go({ q_svc001: 'Haircut' }); expect(bad.status).toBe(400); expect((await bad.json()).fields).toContain('q_svc001');
    expect((await go({})).status).toBe(400); // a required question left blank
    expect((await go({ q_svc001: 'Braces', q_age001: 'abc' })).status).toBe(400);
    const email = `ans${Math.random().toString(36).slice(2)}@example.test`;
    const ok = await go({ email, q_svc001: 'Braces', q_age001: '34', q_opt001: true, q_ghost1: 'ignored', ssn: '123' });
    expect(ok.status).toBe(200);
    const contact = await prisma.crmContact.findFirstOrThrow({ where: { orgId: ORG, email } });
    const note = await prisma.crmInteraction.findFirstOrThrow({ where: { orgId: ORG, contactId: contact.id, kind: 'system' } });
    expect(note.body).toContain('Answers:'); expect(note.body).toContain('- Service wanted: Braces'); expect(note.body).toContain('- Age: 34'); expect(note.body).toContain('- Happy to get offers: Yes');
    expect(note.body).not.toContain('ignored'); expect(note.body).not.toContain('123');
  });
  it('shows nothing once the form is switched off, and for unknown keys', async () => {
    expect((await getCfg('rvf_does-not-exist-000000000')).status).toBe(404);
    const f = await prisma.campaignForm.findUniqueOrThrow({ where: { publicKey: KEY } });
    await disableForm(ORG, f.id);
    expect((await getCfg(KEY)).status).toBe(404);
    const { loadToken } = await import('@/lib/studio/forms/guard');
    expect((await send(KEY, person({ token: loadToken(KEY, Date.now() - 5000) }))).status).toBe(404);
  });
});
