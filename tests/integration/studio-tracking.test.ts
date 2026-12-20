import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';

let uid = 'tk_owner';
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: uid }), requireUser: async () => ({ ok: true, userId: uid }) }));
vi.mock('@/lib/email', () => ({ createTransporter: () => ({ sendMail: async () => {} }) }));

import { prisma } from '@/lib/prisma';
import * as orgRoute from '@/app/api/studio/tracking/route';
import * as campRoute from '@/app/api/studio/campaigns/[id]/tracking/route';
import * as eventRoute from '@/app/api/c/[slug]/event/route';
import * as leadRoute from '@/app/api/c/[slug]/lead/route';
import { sanitizePageContent } from '@/lib/studio/page/content';

const USERS = ['tk_owner', 'tk_agent', 'tk_other'];
let ORG = '', OTHER = '', S = '', PAGE = '';
const api = (org: string, method = 'GET', body?: unknown) => new NextRequest('http://x/api', { method, headers: { 'content-type': 'application/json', 'x-org-id': org }, body: body === undefined ? undefined : JSON.stringify(body) } as never);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const UA = 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Safari/604.1';
let ipN = 0;
const pub = (handler: typeof eventRoute.POST, slug: string, body: unknown, extra: Record<string, string> = {}) => handler(new NextRequest(`http://app.test/api/c/${slug}`, { method: 'POST', headers: { 'content-type': 'application/json', host: 'app.test', origin: 'http://app.test', 'user-agent': UA, 'x-forwarded-for': `10.9.0.${++ipN}`, ...extra }, body: JSON.stringify(body) } as never), { params: Promise.resolve({ slug }) });
const events = () => prisma.campaignEvent.findMany({ where: { pageId: PAGE }, orderBy: { createdAt: 'asc' } });

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['tk-main', 'tk-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: USERS } } });
  for (const id of USERS) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date() } });
  const mk = async (slug: string, m: [string, string][]) => { const o = await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: m[0][0] } }); for (const [userId, role] of m) await prisma.membership.create({ data: { orgId: o.id, userId, role } }); return o.id; };
  ORG = await mk('tk-main', [['tk_owner', 'owner'], ['tk_agent', 'agent']]); OTHER = await mk('tk-other', [['tk_other', 'owner']]);
  S = (await prisma.campaignStudio.create({ data: { orgId: ORG, name: 'Tracked', brief: { offer: 'Whitening', objective: 'appointments' } } })).id;
  const content = sanitizePageContent({ headline: 'Hi' }) as object;
  PAGE = (await prisma.campaignPage.create({ data: { orgId: ORG, studioId: S, slug: 'tk-page', status: 'published', content, publishedContent: content } })).id;
  await prisma.campaignPage.create({ data: { orgId: ORG, studioId: (await prisma.campaignStudio.create({ data: { orgId: ORG, name: 'd' } })).id, slug: 'tk-draft', content } });
});

describe('tracking settings', () => {
  it('a manager or above saves the organization default; an agent cannot', async () => {
    uid = 'tk_agent'; expect((await orgRoute.PUT(api(ORG, 'PUT', { metaPixelId: '111111111111' }))).status).toBe(403);
    uid = 'tk_owner'; expect((await orgRoute.PUT(api(ORG, 'PUT', { metaPixelId: '111111111111', ga4Id: 'G-AB12CD34EF' }))).status).toBe(200);
    expect((await orgRoute.PUT(api(ORG, 'PUT', { metaPixelId: '<script>' }))).status).toBe(400);
    expect((await (await orgRoute.GET(api(ORG))).json()).tracking.metaPixelId).toBe('111111111111');
  });
  it('saving again updates the one row; a campaign override applies only where filled in', async () => {
    uid = 'tk_owner';
    await orgRoute.PUT(api(ORG, 'PUT', { metaPixelId: '222222222222', ga4Id: 'G-AB12CD34EF' }));
    expect(await prisma.campaignTracking.count({ where: { orgId: ORG, scopeKey: 'org' } })).toBe(1);
    expect((await campRoute.PUT(api(ORG, 'PUT', { metaPixelId: '333333333333', consentMode: 'off' }), ctx(S))).status).toBe(200);
    const j = await (await campRoute.GET(api(ORG), ctx(S))).json();
    expect(j.effective).toEqual({ consentMode: 'off', metaPixelId: '333333333333', ga4Id: 'G-AB12CD34EF' });
  });
  it('another organization sees none of it and cannot write to this campaign', async () => {
    uid = 'tk_other';
    expect((await (await orgRoute.GET(api(OTHER))).json()).tracking).toBeNull();
    expect((await campRoute.GET(api(OTHER), ctx(S))).status).toBe(404);
    expect((await campRoute.PUT(api(OTHER, 'PUT', { metaPixelId: '999999999999' }), ctx(S))).status).toBe(404);
  });
});

describe('page events', () => {
  it('records a view with attribution and no identifying data; the same event id counts once', async () => {
    const body = { kind: 'page_viewed', eventId: 'view-0001-abcd', attribution: { utm_source: 'facebook', referrer: 'https://l.facebook.com/x?q=1' } };
    expect((await pub(eventRoute.POST, 'tk-page', body)).status).toBe(204);
    await pub(eventRoute.POST, 'tk-page', body);
    const e = await events(); expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ orgId: ORG, studioId: S, kind: 'page_viewed', utmSource: 'facebook', referrerHost: 'l.facebook.com' });
    expect(e[0].visitor).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(e[0])).not.toMatch(/10\.9\.0|iPhone/);
  });
  it('stores nothing for server-only kinds, unknown kinds, bad ids, DNT/GPC, bots, cross-origin or drafts', async () => {
    const before = (await events()).length;
    for (const kind of ['form_submitted', 'appointment_requested', 'appointment_confirmed', 'nonsense']) await pub(eventRoute.POST, 'tk-page', { kind, eventId: `x-${kind}-000` });
    await pub(eventRoute.POST, 'tk-page', { kind: 'cta_clicked', eventId: 'short' });
    await pub(eventRoute.POST, 'tk-page', { kind: 'cta_clicked', eventId: 'dnt-000000001' }, { dnt: '1' });
    await pub(eventRoute.POST, 'tk-page', { kind: 'cta_clicked', eventId: 'gpc-000000001' }, { 'sec-gpc': '1' });
    await pub(eventRoute.POST, 'tk-page', { kind: 'cta_clicked', eventId: 'bot-000000001' }, { 'user-agent': 'Googlebot/2.1' });
    await pub(eventRoute.POST, 'tk-page', { kind: 'cta_clicked', eventId: 'xorigin-00001' }, { origin: 'http://evil.test' });
    await pub(eventRoute.POST, 'tk-draft', { kind: 'page_viewed', eventId: 'draft-00000001' });
    expect((await events()).length).toBe(before);
    expect(await prisma.campaignEvent.count({ where: { eventId: 'draft-00000001' } })).toBe(0);
  });
  it('an accepted form on an appointments campaign records one submission and one REQUEST, never a confirmation, even if retried', async () => {
    const body = { name: 'T', email: 'tk@example.test', consent: true, submissionId: 'sub_tracking_000000001' };
    expect((await pub(leadRoute.POST, 'tk-page', body)).status).toBe(200);
    await pub(leadRoute.POST, 'tk-page', body);
    const e = await events();
    expect(e.filter((x) => x.kind === 'form_submitted')).toHaveLength(1);
    expect(e.filter((x) => x.kind === 'appointment_requested')).toHaveLength(1);
    expect(e.filter((x) => x.kind === 'appointment_confirmed')).toHaveLength(0);
  });
  it('a visitor who sends GPC is still a lead, but is not counted in analytics', async () => {
    const before = (await events()).length;
    expect((await pub(leadRoute.POST, 'tk-page', { name: 'P', email: 'private@example.test', consent: true, submissionId: 'sub_tracking_000000002' }, { 'sec-gpc': '1' })).status).toBe(200);
    expect(await prisma.crmContact.count({ where: { orgId: ORG, emailNorm: 'private@example.test' } })).toBe(1);
    expect((await events()).length).toBe(before);
  });
});
