/**
 * One owner, two businesses: with organization reads on, no read route may show business A's records while acting in business B.
 * Calls every GET under /api (bar cron, admin, webhooks, auth). On a REAL disposable MySQL.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { readdirSync, readFileSync } from 'node:fs';
const st = vi.hoisted(() => ({ uid: 'zz_owner' }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: st.uid }), requireUser: async () => ({ ok: true, userId: st.uid }) }));
vi.mock('next-auth/jwt', () => ({ getToken: async () => ({ id: st.uid, sub: st.uid, plan: 'agency' }) }));
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: st.uid, plan: 'agency' } }) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
import { prisma } from '@/lib/prisma';

const M = 'ZZLEAK';
vi.mock('@/lib/google-places', async (orig) => ({ ...(await orig<object>()), searchPlaces: async () => ({ places: [{ id: 'zz_place', displayName: { text: 'Import Co' } }] }) }));

async function wipe() {
  await prisma.leadList.deleteMany({ where: { createdById: 'zz_owner' } });
  await prisma.crmCompany.deleteMany({ where: { nameNorm: 'zz' } });
  await prisma.demoSite.deleteMany({ where: { userId: 'zz_owner' } });
  await prisma.outreachCampaign.deleteMany({ where: { userId: 'zz_owner' } });
  await prisma.campaignTemplate.deleteMany({ where: { userId: 'zz_owner' } });
  await prisma.customAgent.deleteMany({ where: { userId: 'zz_owner' } });
  for (const t of ['LeadListItem', 'KnowledgeSource']) await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\` WHERE orgId IN (SELECT id FROM Organization WHERE slug LIKE 'zz-%')`);
  await prisma.$executeRawUnsafe(`DELETE FROM OrgAuditLog WHERE orgId IN (SELECT id FROM Organization WHERE slug LIKE 'zz-%')`);
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'zz-' } } });
  await prisma.user.deleteMany({ where: { id: 'zz_owner' } });
}
let A = '', B = '', P = '';
beforeAll(async () => { process.env.ORG_SCOPED_READS = '1'; await wipe(); });
afterAll(async () => { delete process.env.ORG_SCOPED_READS; await wipe(); await prisma.$disconnect(); });

describe('one owner, two businesses', () => {
it('no read route shows business A from business B', async () => {
  const u = 'zz_owner';
  await prisma.user.create({ data: { id: u, email: 'zz@t.test', emailVerified: new Date(), plan: 'agency' } });
  const org = async (n: string, kind = 'business') => { const o = await prisma.organization.create({ data: { name: n, slug: 'zz-' + n, kind, ...(kind === 'personal' ? { legacyOwnerUserId: u } : {}) } }); await prisma.membership.create({ data: { userId: u, orgId: o.id, role: 'owner' } }); return o.id; };
  A = await org('a'); B = await org('b'); P = await org('p', 'personal');
  const x = prisma as any; const ids: Record<string, string> = {}; const failed: string[] = [];
  const add = async (k: string, data: object) => { try { const r = await x[k].create({ data }); ids[k] = r.id; return r; } catch (e) { failed.push(k + ': ' + String((e as Error).message).split('\n').pop()); return { id: 'none' }; } };
  const o = { userId: u, orgId: A };
  const own = { userId: u, orgId: A };
  const p = await add('prospect', { ...o, businessId: M + 'biz', businessName: M + ' prospect', businessData: { id: M + 'biz', name: M }, stage: 'interested' });
  const c = await add('outreachCampaign', { ...o, name: M + ' campaign', subject: M, body: M });
  const l = await add('outreachLead', { ...o, campaignId: c.id, email: M + '@lead.test', name: M + ' lead', token: 'zztok', sentAt: new Date(), stage: 'demo_booked', demoAt: new Date() });
  await add('campaignTemplate', { ...o, name: M + ' tpl', industry: M, data: {} });
  await add('outreachDraft', { userId: u, prospectId: p.id, channel: 'email' });
  await add('agentTask', { userId: u, type: M, status: 'done', prospectId: p.id });
  await add('searchHistory', { ...own, industry: M, location: M });
  await add('agentActivity', { ...own, agentKey: 'scout', action: 'x', title: M + ' activity' });
  await add('campaign', { ...own, name: M + ' classic', industry: M, location: M });
  await add('prospectMemory', { userId: u, prospectId: p.id, kind: 'note', content: M, source: 'user' });
  await add('demoSite', { slug: 'zz', userId: u, businessId: M + 'biz', businessName: M, data: {} });
  const list = await add('leadList', { orgId: A, createdById: u, name: M + ' list', nameKey: 'zz' });
  await add('leadListItem', { listId: list.id, orgId: A, addedById: u, kind: 'business', dedupeKey: 'zz', name: M, source: 'x' });
  await add('leadAppointment', { userId: u, leadId: l.id, outcome: 'missed' });
  await add('crmTask', { ownerId: u, orgId: A, leadId: l.id, title: M + ' task', createdBy: u });
  await add('crmNote', { ownerId: u, orgId: A, leadId: l.id, authorId: u, body: M });
  await add('campaignLog', { userId: u, campaignId: c.id, agent: 'strategist', action: M + ' log' });
  await add('campaignLog', { userId: u, agent: 'strategist', action: M + ' account log' });
  await add('campaignReply', { userId: u, campaignId: c.id, leadId: l.id, fromEmail: M + '@lead.test', text: M + ' reply', receivedAt: new Date(), replyClass: 'interested' });
  const today = new Date().toISOString().slice(0, 10);
  await add('dailyLog', { userId: u, date: today });
  await add('atlasBrief', { userId: u, date: today, summary: M + ' brief', recommendations: [] });
  await add('customAgent', { ...o, name: M + ' agent', publicKey: 'zzkey', config: {} });
  await add('crmCompany', { orgId: A, name: M + ' co', nameNorm: 'zz' });
  expect(failed).toEqual([]);

  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(d + '/' + e.name) : e.name === 'route.ts' ? [d + '/' + e.name] : []);
  const files = walk('src/app/api').filter((f) => !/\/(cron|admin|webhook|oc|auth)\//.test(f) && /export (async function GET|const GET|\{[^}]*GET)/.test(readFileSync(f, 'utf8')));
  const idFor = (f: string) => ids[/outreach-campaigns|campaigns\/\[/.test(f) ? (f.includes('outreach') ? 'outreachCampaign' : 'campaign') : /prospect/.test(f) ? 'prospect' : /lead-lists/.test(f) ? 'leadList' : /agents/.test(f) ? 'customAgent' : /compan/.test(f) ? 'crmCompany' : 'outreachLead'] ?? 'none';
  const leaks: string[] = []; let ok = 0;
  for (const f of files) {
    let mod: any;
    mod = await import(/* @vite-ignore */ process.cwd() + '/' + f);
    for (const [label, oid] of [['B', B]]) {
      const params = Object.fromEntries((f.match(/\[[^\]]+\]/g) ?? []).map((m) => [m.replace(/[[\].]/g, ''), idFor(f)]));
      const qs = `?prospectId=${p.id}&campaignId=${c.id}&leadId=${l.id}&businessId=${M}biz&id=${l.id}`;
      for (const q of ['', qs]) {
        try {
          const res: Response = await mod.GET(new NextRequest('http://x' + f.slice(7, -9) + q, { headers: { 'x-org-id': oid, cookie: 'rvx_org=' + oid } }), { params: Promise.resolve(params) });
          const body = await res.text();
          if (res.status < 300) ok++;
          // our own query string echoed back is not a leak
          if (res.status < 300 && body.replaceAll(M + 'biz', '').includes(M)) { const i = body.replaceAll(M + 'biz', '').indexOf(M); leaks.push(`${f.slice(12, -9)} [${label}${q ? ' +ids' : ''}] ${body.replaceAll(M + 'biz', '').slice(Math.max(0, i - 80), i + 30)}`); }
        } catch { /* a route that needs a live service: it returned no data */ }
      }
    }
  }
  expect(ok).toBeGreaterThan(100);
  expect(Array.from(new Set(leaks))).toEqual([]);
}, 300_000);

const ctx = (id: string) => ({ params: { id } });
const send = (org: string, method: string, body?: unknown) => new NextRequest('http://x/x', { method, headers: { 'content-type': 'application/json', 'x-org-id': org }, ...(body ? { body: JSON.stringify(body) } : {}) });

it('classic campaigns, searches and imports are kept per business', async () => {
  const campaigns = await import('@/app/api/campaigns/route');
  const one = await import('@/app/api/campaigns/[id]/route');
  const history = await import('@/app/api/user/search-history/route');
  const search = { industry: 'bakery', location: 'Lagos', totalCount: 3, noWebsiteCount: 1 };
  for (const org of [A, B, P]) expect((await history.POST(send(org, 'POST', search))).status).toBe(200);
  expect(await prisma.searchHistory.count({ where: { userId: 'zz_owner', industry: 'bakery' } })).toBe(3);
  expect((await (await history.GET(send(B, 'GET'))).json()).map((r: { industry: string }) => r.industry)).toEqual(['bakery']);

  const made = await (await campaigns.POST(send(B, 'POST', { industry: 'salon', location: 'Abuja' }))).json();
  expect(made.campaign.orgId).toBe(B);
  expect((await one.DELETE(send(A, 'DELETE'), ctx(made.campaign.id))).status).toBe(404);

  const { runAutoProspectSearch } = await import('@/lib/autoProspect');
  for (const orgId of [A, B, null]) expect((await runAutoProspectSearch({ userId: 'zz_owner', orgId, industry: 'x', location: 'y' })).found).toBe(1);
  expect((await prisma.prospect.findMany({ where: { businessId: 'zz_place' }, select: { orgId: true } })).map((r) => r.orgId).sort()).toEqual([A, B, P].sort());
  expect((await runAutoProspectSearch({ userId: 'zz_owner', orgId: B, industry: 'x', location: 'y' })).found).toBe(0);
});
});
