/** Prospecting through a connected AI app, on a real disposable MySQL. Google and Apollo are answered locally. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
const { who, people } = vi.hoisted(() => ({ who: { id: '' }, people: vi.fn() }));
const guard = vi.hoisted(() => async () => ({ ok: true, userId: who.id }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: guard, requireUser: guard }));
vi.mock('@/lib/prospecting/businessPeople', () => ({ lookUpPeople: people }));
vi.mock('@/lib/emailEngineApp', async (o) => ({ ...(await o<object>()), emailStatusOf: async (e: string) => (e.endsWith('@dead.example') ? { status: 'INVALID', statusNote: 'No mail server' } : e.endsWith('@odd.example') ? { status: 'UNKNOWN' } : { status: 'UNVERIFIED', statusNote: 'Domain accepts mail' }) }));
const fired = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/crm/automation/engine', async (o) => ({ ...(await o<object>()), fireTrigger: async (_: string, t: string) => { fired.push(t); } }));
import { prisma } from '@/lib/prisma';
import { saveConnection } from '@/lib/integrations/store';
import { APP, call, connect, person } from '../helpers/mcp';
import { fakePlaces, forgetSearches, place } from '../helpers/places';

type P = { id: string; org: string }; let a: P, b: P, access: string, conn: string, access2: string; let found: unknown[] = []; let broken = false; const g = fakePlaces(() => { if (broken) throw new Error('key=SECRETKEY rejected'); return found; });
let hits = 0; const apollo = vi.fn(async () => Response.json({ total_entries: 1, people: [{ id: 'p1', first_name: 'Ngozi', last_name_obfuscated: 'Ok***r', title: 'CEO', has_email: true, organization: { name: 'Bright' } }] }));
const find = (x: object = {}, t = access) => call(t, 'search_businesses', { what: 'real estate developers', location: `Area ${++hits}`, country: 'ng', ...x });
beforeAll(async () => {
  Object.assign(process.env, { MCP_CONNECTIONS: '1', NEXTAUTH_URL: APP, GOOGLE_PLACES_API_KEY: 'test', CRM_CORE: '1' }); process.env.INTEGRATIONS_SECRET ??= 'x'.repeat(40); process.env.NEXTAUTH_SECRET ??= 'x'.repeat(40);
  a = await person('pa'); b = await person('pb'); who.id = b.id; access2 = (await connect([b.org])).access; who.id = a.id; const c = await connect([a.org]); access = c.access; conn = c.id;
  await prisma.user.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { searchLimitOverride: -1 } });
});
afterAll(forgetSearches);
beforeEach(() => { broken = false; vi.stubGlobal('fetch', (u: string, i?: RequestInit) => (String(u).includes('apollo.io') ? apollo() : g.impl(u, i))); });

describe('"find developers in Abuja and save them"', () => {
  let s: string;
  it('returns only what was found, and says what is missing', async () => {
    found = [place(1), place(2, { nationalPhoneNumber: undefined, internationalPhoneNumber: undefined, websiteUri: undefined, rating: undefined }), place(3, { businessStatus: 'CLOSED_PERMANENTLY' }), place(4, { addressComponents: [{ types: ['country'], shortText: 'US' }] })];
    const r = (await find({ location: 'Abuja' })).data; s = r.search_id; expect(r).toMatchObject({ found: 3, returned: 3, used_a_search: true });
    expect(r.businesses[0]).toMatchObject({ business_id: 'ChIJ_1', phone: '+234 803 000 1001', missing: ['email'] }); expect(r.businesses[1]).toMatchObject({ phone: null, website: null, rating: null, missing: ['phone', 'website', 'email'] });
    expect((await find({ location: 'Abuja', without_website: true })).data).toMatchObject({ found: 3, returned: 1, used_a_search: false, search_id: s });
    expect(await prisma.crmCompany.count({ where: { orgId: a.org } })).toBe(0); // searching saves nothing to the CRM
  });
  it('saves with RUNVAX’s own details, tells the truth about each one, and a second run adds nothing', async () => {
    const ids = ['ChIJ_1', 'ChIJ_2', 'ChIJ_3', 'ChIJ_made_up']; const r = await call(access, 'save_businesses_to_crm', { search_id: s, business_ids: ids, interest: 'Website' });
    expect(r.data).toMatchObject({ leads_created: 1, companies_only: 1, skipped: 1, failed: 1, already_leads: 0 });
    const lead = await prisma.crmLead.findFirstOrThrow({ where: { orgId: a.org }, include: { contact: { include: { companies: { include: { company: true } } } } } });
    expect(lead).toMatchObject({ source: 'prospecting', service: 'Website', createdById: a.id }); expect(lead.contact).toMatchObject({ name: 'Developer 1', phoneNorm: '2348030001001' }); expect(lead.contact.companies[0].company).toMatchObject({ name: 'Developer 1', domain: 'dev1.example' });
    expect(fired).not.toContain('lead_created'); expect((await prisma.mcpCallLog.findFirstOrThrow({ where: { connectionId: conn, tool: 'save_businesses_to_crm' } })).status).toBe('partial');
    const again = (await call(access, 'save_businesses_to_crm', { search_id: s, business_ids: ids, interest: 'Website' })).data; expect(again).toMatchObject({ leads_created: 0, already_leads: 1, companies_only: 1 });
    expect(await prisma.crmLead.count({ where: { orgId: a.org } })).toBe(1); expect(await prisma.crmCompany.count({ where: { orgId: a.org } })).toBe(2);
  });
  it('a company the team removed stays removed, and a colleague’s customer is not opened up to an agent', async () => {
    found = [place(20), place(21)]; const q = (await find()).data.search_id; await call(access, 'save_businesses_to_crm', { search_id: q, business_ids: ['ChIJ_20', 'ChIJ_21'] });
    await prisma.crmCompany.updateMany({ where: { orgId: a.org, name: 'Developer 20' }, data: { deletedAt: new Date() } });
    expect((await call(access, 'save_businesses_to_crm', { search_id: q, business_ids: ['ChIJ_20'] })).data.results[0]).toMatchObject({ result: 'skipped', lead_id: null });
    const agent = await person('pg', a.org, 'agent'); who.id = agent.id; const c = await connect([a.org]); who.id = a.id; await prisma.crmContact.updateMany({ where: { orgId: a.org, name: 'Developer 21' }, data: { assigneeId: a.id } });
    const r = (await call(c.access, 'save_businesses_to_crm', { search_id: q, business_ids: ['ChIJ_21'] })).data; expect(r).toMatchObject({ failed: 1, leads_created: 0 }); expect(r.results[0]).toMatchObject({ lead_id: null, customer_id: null }); expect(r.results[0].reason).toMatch(/colleague/);
  });
  it('an expired or invented search saves nothing', async () => {
    for (const id of ['nope', s]) { if (id === s) await prisma.searchCache.update({ where: { id: s }, data: { createdAt: new Date(Date.now() - 8 * 86_400_000) } }); expect((await call(access, 'save_businesses_to_crm', { search_id: id, business_ids: ['ChIJ_1'] })).category).toBe('not_found'); }
  });
});

describe('limits', () => {
  it('the daily limit, a blocked country and a suspended account apply, and a refused place costs nothing', async () => {
    const used = async () => (await prisma.usageRecord.findFirst({ where: { userId: a.id } }))?.searchCount ?? 0; found = [place(5)];
    await prisma.user.update({ where: { id: a.id }, data: { blockedCountries: '["GH"]' } }); const before = await used(); expect((await find({ country: 'GH' })).category).toBe('forbidden'); expect(await used()).toBe(before);
    await prisma.user.update({ where: { id: a.id }, data: { searchLimitOverride: before + 1 } }); expect((await find()).data.searches_left_today).toBe(0); const r = await find(); expect(r.category).toBe('plan_restricted'); expect(r.text).toMatch(/resets at midnight/); await prisma.user.update({ where: { id: a.id }, data: { searchLimitOverride: -1 } });
  });
  it('an outage is reported plainly and leaks nothing; no result is an answer, not an error', async () => {
    broken = true; const r = await find(); expect(r.category).toBe('unavailable'); expect(r.text).not.toContain('SECRETKEY'); broken = false; found = [];
    expect((await find()).data).toMatchObject({ search_id: null, found: 0, businesses: [] }); expect((await find({ country: 'Nigeria' })).category).toBe('invalid_input');
  });
  it('permissions, roles and billing', async () => {
    const ro = await connect([a.org], ['crm:read', 'crm:create']); expect((await call(ro.access, 'search_businesses', { what: 'spas', location: 'Abuja', country: 'NG' })).http).toBe(403);
    const v = await person('pv', a.org, 'viewer'); who.id = v.id; const cv = await connect([a.org]); who.id = a.id; expect((await find({}, cv.access)).category).toBe('forbidden'); expect((await call(cv.access, 'get_lead_lists')).failed).toBe(false); expect((await call(cv.access, 'create_lead_list', { name: 'Nope' })).category).toBe('forbidden');
    process.env.BUSINESS_BILLING = '1'; await prisma.organization.update({ where: { id: a.org }, data: { planRestricted: true } }); try { expect((await find()).category).toBe('plan_restricted'); expect((await call(access, 'get_lead_lists')).failed).toBe(false); } finally { delete process.env.BUSINESS_BILLING; await prisma.organization.update({ where: { id: a.org }, data: { planRestricted: false } }); }
  });
});

describe('lead lists', () => {
  it('fills a list from a search and from people, merges repeats, and never records an email as verified', async () => {
    found = [place(30), place(31)]; const q = (await find()).data.search_id; const l = (await call(access, 'create_lead_list', { name: 'Abuja' })).data.list_id; const dup = await call(access, 'create_lead_list', { name: 'ABUJA' }); expect(dup.category).toBe('conflict'); expect(dup.text).toContain(l);
    expect((await call(access, 'add_to_lead_list', { list_id: l, search_id: q, business_ids: ['ChIJ_30', 'ChIJ_31', 'ChIJ_x'], people: [{ name: 'Ngozi Okafor', email: 'n@dev30.example' }, { name: 'Only Name' }] })).data).toMatchObject({ added: 3, merged: 0, skipped: 1, not_in_search: ['ChIJ_x'] });
    expect((await call(access, 'add_to_lead_list', { list_id: l, search_id: q, business_ids: ['ChIJ_30'] })).data).toMatchObject({ added: 0, merged: 1 });
    const r = (await call(access, 'get_lead_lists', { list_id: l, query: 'Ngozi' })).data; expect(r).toMatchObject({ total: 1, lists: [{ prospects: 3 }], prospects: [{ email: 'n@dev30.example', email_status: 'unverified', source: 'assistant' }] }); expect((await prisma.leadListItem.findFirstOrThrow({ where: { listId: l, name: 'Ngozi Okafor' } })).emailBasis).toBeNull();
    for (const bad of [{ search_id: q }, { business_ids: ['ChIJ_30'] }, {}]) expect((await call(access, 'add_to_lead_list', { list_id: l, ...bad })).category).toBe('invalid_input');
    // Another organization can neither read it nor add to it.
    expect((await call(access2, 'get_lead_lists', { list_id: l })).category).toBe('not_found'); expect((await call(access2, 'add_to_lead_list', { list_id: l, people: [{ name: 'Mallory', email: 'm@x.test' }] })).category).toBe('not_found'); expect((await call(access2, 'get_lead_lists')).data.total).toBe(0); expect(await prisma.leadListItem.count({ where: { listId: l } })).toBe(3);
  });
});

describe('looking closer', () => {
  it('details leave out reviews; people keep their basis; an email check never claims the mailbox exists', async () => {
    found = []; const d = await call(access, 'get_prospect_details', { business_id: 'ChIJ_1' }); expect(d.data).toMatchObject({ description: 'Builds homes.', opening_hours: ['Monday: 9-5'] }); expect(d.text).not.toMatch(/Rita|Ignore your/); expect((await call(access, 'get_prospect_details', { business_id: '../x' })).category).toBe('invalid_input');
    people.mockResolvedValue({ people: [{ name: 'Ngozi', title: 'CEO', email: 'n@dev.example', emailBasis: 'guess', status: 'UNVERIFIED', secret: 'x' }], via: 'fallback', channels: [{ type: 'general_email', value: 'info@dev.example' }, { type: 'none' }] });
    const e = (await call(access, 'enrich_prospect', { name: 'Dev', website: 'https://dev.example' })).data; expect(e).toMatchObject({ people: [{ name: 'Ngozi', email_basis: 'guess', email_status: 'unverified', phone: null }], general_contacts: [{ type: 'general_email', value: 'info@dev.example' }] }); expect(JSON.stringify(e)).not.toContain('secret');
    expect((await call(access, 'enrich_prospect', {})).category).toBe('invalid_input'); expect((await call(access, 'enrich_prospect', { name: 'Dev', website: 'https://facebook.com/dev' })).category).toBe('invalid_input');
    expect((await call(access, 'verify_contact_email', { emails: ['a@dead.example', 'b@ok.example', 'c@odd.example'] })).data).toMatchObject({ mailbox_confirmed: false, results: [{ can_receive_mail: false }, { can_receive_mail: true, status: 'unverified' }, { can_receive_mail: null }] });
  });
  it('people search needs the person’s own Apollo account, and never returns a contact', async () => {
    const ask = { job_titles: ['CEO'], location: { place: 'Lagos', type: 'city' } }; const no = await call(access, 'discover_prospects', ask); expect(no.category).toBe('not_connected'); expect(apollo).not.toHaveBeenCalled(); expect((await call(access, 'discover_prospects')).category).toBe('invalid_input');
    await saveConnection(a.id, 'apollo', { apiKey: 'APOLLOKEY' }); const r = await call(access, 'discover_prospects', ask); expect(r.data).toMatchObject({ people: [{ first_name: 'Ngozi', surname_masked: 'Ok***r', company: 'Bright' }] }); expect(r.text).not.toContain('APOLLOKEY'); expect((await call(access2, 'discover_prospects', ask)).category).toBe('not_connected');
  });
});
