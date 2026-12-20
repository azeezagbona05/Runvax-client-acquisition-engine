import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';

let uid = 'rs_owner';
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: uid }), requireUser: async () => ({ ok: true, userId: uid }) }));

import { prisma } from '@/lib/prisma';
import * as results from '@/app/api/studio/campaigns/[id]/results/route';
import * as spend from '@/app/api/studio/campaigns/[id]/spend/route';

const USERS = ['rs_owner', 'rs_viewer', 'rs_other'];
let ORG = '', OTHER = '', S = '', EMPTY = '';
const req = (org: string, q = '', method = 'GET', body?: unknown) => new NextRequest(`http://x/api${q}`, { method, headers: { 'content-type': 'application/json', 'x-org-id': org }, body: body === undefined ? undefined : JSON.stringify(body) } as never);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const get = async (days = 'all', id = S, org = ORG) => (await results.GET(req(org, `?days=${days}`), ctx(id))).json();
const DAY = 86_400_000; const ago = (d: number) => new Date(Date.now() - d * DAY);

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['rs-main', 'rs-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: USERS } } });
  for (const id of USERS) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date() } });
  const mk = async (slug: string, m: [string, string][]) => { const o = await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: m[0][0] } }); for (const [userId, role] of m) await prisma.membership.create({ data: { orgId: o.id, userId, role } }); return o.id; };
  ORG = await mk('rs-main', [['rs_owner', 'owner'], ['rs_viewer', 'viewer']]); OTHER = await mk('rs-other', [['rs_other', 'owner']]);
  S = (await prisma.campaignStudio.create({ data: { orgId: ORG, name: 'Results campaign' } })).id;
  EMPTY = (await prisma.campaignStudio.create({ data: { orgId: ORG, name: 'Empty' } })).id;
  const page = await prisma.campaignPage.create({ data: { orgId: ORG, studioId: S, slug: 'rs-page', status: 'published', content: {} } });
  let e = 0;
  const ev = (visitor: string, kind: string, at = new Date(), utmSource: string | null = null) => prisma.campaignEvent.create({ data: { orgId: ORG, studioId: S, pageId: page.id, eventId: `ev-${++e}-000000`, kind, visitor, utmSource, createdAt: at } });
  // v1: two views today and submits; v2: views only; v3: 40 days ago; v4: submitted without a recorded view (must not inflate the rate).
  await ev('v1', 'page_viewed', new Date(), 'facebook'); await ev('v1', 'page_viewed', new Date(), 'facebook'); await ev('v1', 'form_viewed'); await ev('v1', 'form_submitted'); await ev('v1', 'whatsapp_clicked'); await ev('v1', 'appointment_requested');
  await ev('v2', 'page_viewed'); await ev('v3', 'page_viewed', ago(40)); await ev('v4', 'form_submitted');

  const contact = (name: string, extra: Record<string, unknown> = {}) => prisma.crmContact.create({ data: { orgId: ORG, name, ...extra } });
  const ada = await contact('Ada', { status: 'customer', convertedAt: new Date(Date.now() + 1000) });
  const old = await contact('Old customer', { status: 'customer', convertedAt: ago(100) }); // a customer before this campaign: not credited
  const lead = await prisma.crmLead.create({ data: { orgId: ORG, contactId: ada.id, source: 'campaign' } });
  let s = 0;
  const sub = (contactId: string, leadId: string, o: Record<string, unknown> = {}) => prisma.campaignSubmission.create({ data: { orgId: ORG, studioId: S, pageId: page.id, submissionId: `rs-sub-${++s}-00000000`, contactId, leadId, campaignName: 'Results campaign', landingPath: '/c/rs-page', consentText: 'ok', consentAt: new Date(), ...o } });
  await sub(ada.id, lead.id, { createdContact: true, createdLead: true, utmSource: 'facebook', utmCampaign: 'dec', createdAt: ago(1) });
  await sub(ada.id, lead.id, { utmSource: 'facebook', utmCampaign: 'dec' });
  await sub(old.id, 'none', { createdAt: ago(1) });
  await sub(old.id, 'none', { createdAt: ago(60) });
  await prisma.crmAppointment.create({ data: { orgId: ORG, contactId: ada.id, status: 'confirmed', createdAt: new Date() } });
  await prisma.crmAppointment.create({ data: { orgId: ORG, contactId: ada.id, status: 'pending_confirmation', createdAt: new Date() } });
  await prisma.crmAppointment.create({ data: { orgId: ORG, contactId: ada.id, status: 'completed', createdAt: ago(30) } }); // before she enquired
  const auto = await prisma.crmAutomation.create({ data: { orgId: ORG, kind: 'followup', name: 'f', trigger: 'lead_created', status: 'active', stopOn: [] } });
  const run = await prisma.crmAutomationRun.create({ data: { orgId: ORG, automationId: auto.id, contactId: ada.id, leadId: lead.id, refKey: lead.id } });
  for (const [i, status] of Array.from(['sent', 'pending_approval', 'skipped'].entries())) await prisma.crmAutomationSend.create({ data: { orgId: ORG, runId: run.id, contactId: ada.id, stepPosition: i + 1, status, toEmail: 'a@t.test', subject: 's', body: 'b' } });
});

describe('campaign results', () => {
  it('counts traffic, daily unique visitors and a conversion rate that only counts people who were also seen', async () => {
    const r = await get('all');
    expect(r.traffic).toEqual({ views: 4, dailyVisitors: 3, formViews: 1, ctaClicks: 0, whatsappClicks: 1, phoneClicks: 0, emailClicks: 0 });
    expect(r.enquiries).toEqual({ submissions: 4, people: 2, newContacts: 1, newLeads: 1, conversionRate: 1 / 3 });
  });
  it('the period filter applies', async () => {
    const r = await get('7');
    expect(r.traffic.views).toBe(3); expect(r.enquiries.submissions).toBe(3);
    expect((await get('90')).enquiries.submissions).toBe(4);
  });
  it('credits customers, bookings and follow-ups only when they happened after the enquiry; requested is not confirmed', async () => {
    const r = await get('all');
    expect(r.outcomes).toEqual({ appointmentRequests: 1, appointmentsBooked: 2, appointmentsConfirmed: 1, customers: 1 });
    expect(r.email).toEqual({ sent: 1, awaitingApproval: 1, scheduled: 0, skippedOrFailed: 1 });
  });
  it('shows sources and UTM groups, and no personal data', async () => {
    const r = await get('all');
    expect(r.sources.find((x: { source: string }) => x.source === 'facebook')).toMatchObject({ views: 2, enquiries: 2 });
    expect(r.utm[0]).toMatchObject({ source: 'facebook', campaign: 'dec', enquiries: 2 });
    expect(JSON.stringify(r)).not.toMatch(/Ada|a@t\.test|Old customer/);
  });
  it('an empty campaign is all zeros with no made-up rate or cost', async () => {
    const r = await get('all', EMPTY);
    expect(r.enquiries.conversionRate).toBeNull(); expect(r.traffic.views).toBe(0); expect(r.daily).toEqual([]); expect(r.spend).toMatchObject({ amount: null, costPerEnquirer: null, costPerCustomer: null });
  });
  it('spend: manager or above only; cost per person and per customer only for all time', async () => {
    uid = 'rs_viewer'; expect((await spend.PUT(req(ORG, '', 'PUT', { amount: '100', currency: 'NGN' }), ctx(S))).status).toBe(403);
    expect((await get('all')).name).toBe('Results campaign'); // a viewer can read results
    uid = 'rs_owner'; expect((await spend.PUT(req(ORG, '', 'PUT', { amount: 'lots', currency: 'NGN' }), ctx(S))).status).toBe(400);
    expect((await spend.PUT(req(ORG, '', 'PUT', { amount: '1000', currency: 'ngn' }), ctx(S))).status).toBe(200);
    expect((await get('all')).spend).toMatchObject({ amount: 1000, currency: 'NGN', costPerEnquirer: 500, costPerCustomer: 1000 });
    expect((await get('30')).spend).toMatchObject({ amount: 1000, costPerEnquirer: null, costPerCustomer: null });
  });
  it('another organization cannot read these results or set spend', async () => {
    uid = 'rs_other';
    expect((await results.GET(req(OTHER, '?days=all'), ctx(S))).status).toBe(404);
    expect((await spend.PUT(req(OTHER, '', 'PUT', { amount: '1', currency: 'NGN' }), ctx(S))).status).toBe(404);
    expect(Number((await prisma.campaignStudio.findUniqueOrThrow({ where: { id: S } })).adSpend)).toBe(1000);
  });
});
