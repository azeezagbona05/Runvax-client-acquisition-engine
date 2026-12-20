import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

let uid = 'st_owner';
vi.mock('@/lib/requireUser', () => {
  const f = async () => (uid ? { ok: true, userId: uid } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) });
  return { requireVerifiedUser: f, requireUser: f };
});
vi.mock('@/lib/usage', () => ({ checkAndIncrementAI: async () => ({ ok: true }) }));

import { prisma } from '@/lib/prisma';
import * as list from '@/app/api/studio/campaigns/route';
import * as one from '@/app/api/studio/campaigns/[id]/route';

const USERS = ['st_owner', 'st_manager', 'st_agent', 'st_viewer', 'st_other'];
let ORG = '', OTHER = '';
const hdr = (org: string) => ({ 'content-type': 'application/json', 'x-org-id': org });
const req = (org: string, method = 'GET', body?: unknown) => new NextRequest('http://x/api/studio/campaigns', { method, headers: hdr(org), body: body === undefined ? undefined : JSON.stringify(body) } as never);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const PROMPT = "I want to promote my dental clinic's teeth whitening service in Lagos. My target customers are adults who want brighter teeth. I want to generate appointment enquiries.";
const create = async (as: string, org = ORG) => { uid = as; return list.POST(req(org, 'POST', { prompt: PROMPT })); };

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['st-main', 'st-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: USERS } } });
  for (const id of USERS) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date() } });
  const mk = async (slug: string, members: [string, string][]) => {
    const o = await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: members[0][0] } });
    for (const [userId, role] of members) await prisma.membership.create({ data: { orgId: o.id, userId, role } });
    return o.id;
  };
  ORG = await mk('st-main', [['st_owner', 'owner'], ['st_manager', 'manager'], ['st_agent', 'agent'], ['st_viewer', 'viewer']]);
  OTHER = await mk('st-other', [['st_other', 'owner']]);
});
afterAll(async () => { process.env.CAMPAIGN_STUDIO = undefined as never; delete process.env.CAMPAIGN_STUDIO; });

describe('campaign studio routes', () => {
  let id = '';
  it('rejects signed-out callers', async () => {
    uid = '';
    expect((await list.GET(req(ORG))).status).toBe(401);
    expect((await list.POST(req(ORG, 'POST', { prompt: PROMPT }))).status).toBe(401);
  });
  it('an agent plans a campaign; the built-in planner answers when no AI is available; it is saved to the org', async () => {
    const r = await create('st_agent'); const j = await r.json();
    expect(r.status).toBe(201); id = j.id;
    expect(j.source).toBe('rules');
    const row = await prisma.campaignStudio.findUniqueOrThrow({ where: { id } });
    expect(row.orgId).toBe(ORG); expect(row.createdById).toBe('st_agent');
    expect((row.brief as { location: string }).location).toBe('Lagos');
  });
  it('rejects a too-short description and a viewer creating', async () => {
    uid = 'st_agent';
    expect((await list.POST(req(ORG, 'POST', { prompt: 'hi' }))).status).toBe(400);
    expect((await create('st_viewer')).status).toBe(403);
  });
  it('a viewer can read the list and one campaign', async () => {
    uid = 'st_viewer';
    const l = await (await list.GET(req(ORG))).json();
    expect(l.campaigns.map((c: { id: string }) => c.id)).toContain(id);
    const g = await one.GET(req(ORG), ctx(id)); const j = await g.json();
    expect(g.status).toBe(200); expect(j.campaign.strategy.cta).toBe('Book an appointment'); expect(j.missing).toContain('Business name');
  });
  it('another organization sees nothing: list empty, read/edit/regenerate/archive are 404 even with the right id', async () => {
    uid = 'st_other';
    expect((await (await list.GET(req(OTHER))).json()).campaigns).toEqual([]);
    expect((await one.GET(req(OTHER), ctx(id))).status).toBe(404);
    expect((await one.PATCH(req(OTHER, 'PATCH', { name: 'hijack' }), ctx(id))).status).toBe(404);
    expect((await one.POST(req(OTHER, 'POST', { prompt: PROMPT }), ctx(id))).status).toBe(404);
    expect((await one.DELETE(req(OTHER, 'DELETE'), ctx(id))).status).toBe(404);
  });
  it('a caller cannot reach an org they do not belong to by naming it', async () => {
    uid = 'st_other';
    const r = await list.GET(req(ORG));
    const j = await r.json();
    expect(j.campaigns ?? []).toEqual([]); // falls back to their own org, never ORG
  });
  it('an agent edits; markup is stripped, unknown status ignored, a viewer cannot edit', async () => {
    uid = 'st_agent';
    const r = await one.PATCH(req(ORG, 'PATCH', { name: 'Whitening <b>Lagos</b>', status: 'bogus', strategy: { valueProposition: 'Brighter teeth', cta: 'Book now', channels: [{ channel: 'x', why: 'y' }] }, adContent: { headlines: ['Smile <script>x</script>brighter'] } }), ctx(id));
    const j = await r.json(); expect(r.status).toBe(200);
    expect(j.campaign.name).toBe('Whitening Lagos'); expect(j.campaign.status).toBe('draft');
    expect(j.campaign.strategy.channels).toEqual([]); expect(j.campaign.adContent.headlines).toEqual(['Smile xbrighter']);
    uid = 'st_viewer';
    expect((await one.PATCH(req(ORG, 'PATCH', { name: 'no' }), ctx(id))).status).toBe(403);
  });
  it('writing the plan again keeps the saved prompt and replaces the content', async () => {
    uid = 'st_agent';
    const r = await one.POST(req(ORG, 'POST', {}), ctx(id)); const j = await r.json();
    expect(r.status).toBe(200); expect(j.campaign.strategy.valueProposition).toMatch(/teeth whitening/i);
  });
  it('only a manager can archive; archived campaigns leave the list but the row stays', async () => {
    uid = 'st_agent'; expect((await one.DELETE(req(ORG, 'DELETE'), ctx(id))).status).toBe(403);
    uid = 'st_manager'; expect((await one.DELETE(req(ORG, 'DELETE'), ctx(id))).status).toBe(200);
    expect((await (await list.GET(req(ORG))).json()).campaigns).toEqual([]);
    expect((await prisma.campaignStudio.findUniqueOrThrow({ where: { id } })).status).toBe('archived');
  });
  it('is dark (404) when the flag is off', async () => {
    process.env.CAMPAIGN_STUDIO = '0'; uid = 'st_owner';
    expect((await list.GET(req(ORG))).status).toBe(404);
    delete process.env.CAMPAIGN_STUDIO;
  });
  it('deleting the organization removes its campaigns', async () => {
    await create('st_other', OTHER);
    expect(await prisma.campaignStudio.count({ where: { orgId: OTHER } })).toBe(1);
    await prisma.organization.delete({ where: { id: OTHER } });
    expect(await prisma.campaignStudio.count({ where: { orgId: OTHER } })).toBe(0);
  });
});
