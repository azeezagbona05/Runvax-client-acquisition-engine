/** The Find Prospects routes on a real disposable MySQL. Written to pass before and after their logic moved into shared services. */
import crypto from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
const { who } = vi.hoisted(() => ({ who: { id: '' } }));
vi.mock('next-auth/jwt', () => ({ getToken: async () => (who.id ? { id: who.id, sub: who.id, plan: 'free', emailVerified: new Date(), authAt: Date.now() } : null) }));
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { POST as search } from '@/app/api/search/route';
import { GET as details } from '@/app/api/details/route';
import { GET as lists, POST as makeList } from '@/app/api/client-acquisition/lead-lists/route';
import { GET as oneList } from '@/app/api/client-acquisition/lead-lists/[id]/route';
import { POST as addTo } from '@/app/api/client-acquisition/lead-lists/[id]/items/route';
import { crmFromProspects } from '@/lib/crm/core/feeds';
import { fakePlaces, forgetSearches, place } from '../helpers/places';

const run = crypto.randomBytes(4).toString('hex'); let found: unknown[] = []; const g = fakePlaces(() => found); let org = '';
const req = (path: string, body?: unknown) => new NextRequest(`http://localhost${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
beforeAll(async () => {
  process.env.GOOGLE_PLACES_API_KEY = 'test'; process.env.CRM_CORE = '1';
  const u = await prisma.user.create({ data: { email: `routes-${run}@x.test`, name: 'R', emailVerified: new Date() } }); who.id = u.id;
  org = (await prisma.organization.create({ data: { name: 'R', slug: `r-${run}`, kind: 'personal', legacyOwnerUserId: u.id } })).id; await prisma.membership.create({ data: { orgId: org, userId: u.id, role: 'owner' } });
});
afterAll(forgetSearches);
beforeEach(() => { vi.stubGlobal('fetch', g.impl); });

describe('/api/search', () => {
  const ask = { query: `Developers in Abuja ${run}`, country: 'NG', location: 'Abuja', radius: 5 };
  it('searches with the country, drops other countries, and stores the result', async () => {
    found = [place(1), place(2, { websiteUri: undefined, nationalPhoneNumber: undefined, internationalPhoneNumber: undefined }), place(3, { addressComponents: [{ types: ['country'], shortText: 'US' }] })];
    const r = await search(req('/api/search', ask)), j = await r.json(); expect(r.status).toBe(200);
    expect(g.calls[0].body).toMatchObject({ textQuery: `${ask.query}, Nigeria`, maxResultCount: 20 });
    expect(j).toMatchObject({ total: 2, cached: false, isGuest: false, searchesUsed: 1, plan: 'free' });
    expect(j.businesses[0]).toEqual({ id: 'ChIJ_1', name: 'Developer 1', address: '1 Aminu Kano Crescent, Abuja, Nigeria', phone: '0803 000 1001', phoneIntl: '+234 803 000 1001', website: 'https://dev1.example', hasWebsite: true, category: 'Real estate developer', rating: 4.5, reviewCount: 10, status: 'OPERATIONAL' });
    expect(j.businesses[1]).toMatchObject({ hasWebsite: false });
    await vi.waitFor(async () => { expect(await prisma.searchCache.count({ where: { query: ask.query } })).toBe(1); expect(await prisma.cachedBusiness.findUnique({ where: { placeId: 'ChIJ_1' } })).toMatchObject({ city: 'Abuja', country: 'NG', phone: '0803 000 1001' }); expect(await prisma.businessSnapshot.count({ where: { placeId: 'ChIJ_1' } })).toBe(1); });
  });
  it('answers a repeat from the store without using a search', async () => {
    const n = g.calls.length, j = await (await search(req('/api/search', ask))).json(); expect(j).toMatchObject({ cached: true, total: 2 }); expect(g.calls.length).toBe(n);
    expect((await prisma.usageRecord.findFirstOrThrow({ where: { userId: who.id } })).searchCount).toBe(1);
  });
  it('an empty answer is not stored', async () => { found = []; await search(req('/api/search', { ...ask, query: `none ${run}` })); await new Promise((r) => setTimeout(r, 100)); expect(await prisma.searchCache.count({ where: { query: `none ${run}` } })).toBe(0); });
  it('stops at the daily limit and in a blocked place', async () => {
    await prisma.user.update({ where: { id: who.id }, data: { searchLimitOverride: 2 } }); const r = await search(req('/api/search', { ...ask, query: `more ${run}` })); expect(r.status).toBe(402); expect((await r.json()).code).toBe('SEARCH_LIMIT');
    await prisma.user.update({ where: { id: who.id }, data: { searchLimitOverride: -1, blockedCountries: '["NG"]' } }); expect((await search(req('/api/search', ask))).status).toBe(403); await prisma.user.update({ where: { id: who.id }, data: { blockedCountries: null } });
  });
});
describe('/api/details', () => {
  it('looks up once, then answers from the store', async () => {
    found = [place(8), place(9, { websiteUri: undefined })];
    const a = await (await details(req('/api/details?id=ChIJ_d' + run))).json(); expect(a).toMatchObject({ cached: false, details: { name: 'Developer 1', description: 'Builds homes.', openingHours: ['Monday: 9-5'], hoursComplete: false, competitors: ['Developer 8'], reviews: [{ author: 'Rita', rating: 5, time: 'a week ago' }] } });
    await vi.waitFor(async () => expect((await (await details(req('/api/details?id=ChIJ_d' + run))).json()).cached).toBe(true));
    expect((await details(req('/api/details?id=..%2Fx'))).status).toBe(400); expect((await details(req('/api/details'))).status).toBe(400);
  });
});
describe('lead lists', () => {
  it('makes, refuses a second with the same name, fills, merges, pages and searches', async () => {
    const r = await makeList(req('/x', { name: '  Abuja   devs ', description: ' d ', items: [{ kind: 'business', name: 'A', website: 'a.example' }] })), j = await r.json(); expect(r.status).toBe(201); expect(j).toMatchObject({ name: 'Abuja devs', saved: { added: 1 } });
    const again = await makeList(req('/x', { name: 'ABUJA devs' })); expect(again.status).toBe(409); expect((await again.json()).existing).toEqual({ id: j.id, name: 'Abuja devs' });
    const p = { params: { id: j.id } }; expect(await (await addTo(req('/x', { items: [{ kind: 'business', name: 'A', website: 'a.example', phone: '1' }, { kind: 'business', name: 'B', website: 'b.example' }] }), p)).json()).toEqual({ added: 1, merged: 1, skipped: 0, overLimit: 0 });
    expect((await (await lists(req('/x'))).json()).lists).toMatchObject([{ id: j.id, count: 2, description: 'd' }]);
    expect(await (await oneList(req('/x?q=b'), p)).json()).toMatchObject({ total: 1, page: 1, pageSize: 50, items: [{ name: 'B' }] }); expect((await oneList(req('/x'), { params: { id: 'nope' } })).status).toBe(404);
  });
});
describe('a saved prospect in the CRM', () => {
  it('becomes one company, is never overwritten, and is not brought back once removed', async () => {
    const b = { name: 'Zed Homes', website: 'https://zed.example', phone: '1' }; await crmFromProspects(org, who.id, [b, { ...b, phone: '2' }, { name: 'Zed Homes Ltd', website: 'https://www.zed.example/x' }, {}]);
    const rows = await prisma.crmCompany.findMany({ where: { orgId: org } }); expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ phone: '1', domain: 'zed.example' });
    await prisma.crmCompany.update({ where: { id: rows[0].id }, data: { deletedAt: new Date() } }); await crmFromProspects(org, who.id, [b]); expect(await prisma.crmCompany.count({ where: { orgId: org, deletedAt: null } })).toBe(0);
  });
});
