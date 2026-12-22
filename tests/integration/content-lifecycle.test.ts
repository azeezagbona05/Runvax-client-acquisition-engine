/**
 * Content lifecycle on a REAL disposable MySQL: statuses and who may move them, the three publishing modes, approval that is
 * withdrawn by an edit, scheduled publishing (exact time, idempotent, concurrent), autopilot limits, legacy publish sync,
 * and that none of it leaks across organizations.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_cl_owner' as string | null }));
vi.mock('@/lib/requireUser', () => ({
  requireVerifiedUser: vi.fn(async () => (authed.userId ? { ok: true, userId: authed.userId } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })),
  requireUser: vi.fn(),
}));

import { prisma } from '@/lib/prisma';
import { ORG_HEADER } from '@/lib/org/context';
import { createKey } from '@/lib/content/keys';
import { promoteDue, autopilotSweep, runContentTick } from '@/lib/content/schedule';
import { setPublishSettings } from '@/lib/content/mode';
import { check, passedQuality, RULES, STATUSES, TRANSITIONS } from '@/lib/content/lifecycle';
import { publishPost } from '@/lib/agents/run';
import { GET as apiPosts } from '@/app/api/v1/content/posts/route';
import { GET as apiPost } from '@/app/api/v1/content/posts/[slug]/route';
import { GET as studioList, POST as studioCreate } from '@/app/api/client-acquisition/content/posts/route';
import { GET as studioGet, PATCH as studioPatch } from '@/app/api/client-acquisition/content/posts/[id]/route';
import { POST as studioMove } from '@/app/api/client-acquisition/content/posts/[id]/transition/route';
import { GET as modeGet, PATCH as modePatch } from '@/app/api/client-acquisition/content/settings/route';
import { PATCH as agentPatch } from '@/app/api/client-acquisition/agents/[id]/route';
import { GET as cron } from '@/app/api/cron/publish-content/route';

const U = { owner: 'u_cl_owner', admin: 'u_cl_admin', manager: 'u_cl_manager', agent: 'u_cl_agent', viewer: 'u_cl_viewer', other: 'u_cl_other' };
let orgA = '', orgB = '', agentA = '', apiKeyA = '';
const body = '<h2>Heading</h2><p>' + 'A useful paragraph about dental implants and aftercare. '.repeat(8) + '</p>';
const as = (userId: string, org: string, init: { method?: string; body?: unknown } = {}) => { authed.userId = userId; return new NextRequest('http://localhost/x', { method: init.method ?? 'GET', headers: { [ORG_HEADER]: org, 'content-type': 'application/json' }, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) }); };
type P = { params: Promise<{ id: string }> };
const withId = (id: string): P => ({ params: Promise.resolve({ id }) });
const j = async (r: Response) => r.json() as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const move = (user: string, org: string, id: string, action: string, scheduledFor?: string) => studioMove(as(user, org, { method: 'POST', body: { action, scheduledFor } }), withId(id));
const create = async (user = U.manager, org = orgA, over: Record<string, unknown> = {}) => (await j(await studioCreate(as(user, org, { method: 'POST', body: { title: 'Dental implant guide', excerpt: 'Everything about implants', contentHtml: body, ...over } })))).post;
const live = async (slug: string) => (await (apiPost as unknown as (r: NextRequest, c: { params: Promise<{ slug: string }> }) => Promise<Response>)(new NextRequest(`http://localhost/api/v1/content/posts/${slug}`, { headers: { authorization: `Bearer ${apiKeyA}` } }), { params: Promise.resolve({ slug }) })).status;
const setMode = (mode: string, extra: Record<string, unknown> = {}) => setPublishSettings(orgA, U.owner, { publishMode: mode, ...extra });
const hours = (h: number) => new Date(Date.now() + h * 3_600_000);

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'cl-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) { await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.customAgent.deleteMany({ where: { orgId: { in: orgs } } }); }
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'cl-' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_cl_' } } });
}

beforeAll(async () => {
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@cl.test`, name: id, emailVerified: new Date() } });
  const mk = async (slug: string, ms: Array<[string, string]>) => { const o = await prisma.organization.create({ data: { name: slug, slug: `cl-${slug}`, kind: 'business' } }); for (const [u, role] of ms) await prisma.membership.create({ data: { orgId: o.id, userId: u, role } }); return o.id; };
  orgA = await mk('a', [[U.owner, 'owner'], [U.admin, 'admin'], [U.manager, 'manager'], [U.agent, 'agent'], [U.viewer, 'viewer']]);
  orgB = await mk('b', [[U.other, 'owner']]);
  agentA = (await prisma.customAgent.create({ data: { userId: U.owner, orgId: orgA, kind: 'visibility', name: 'VA', status: 'active', publicKey: 'rva_cl000000000000000a1', config: { business: { name: 'A' } } } })).id;
  await prisma.customAgent.create({ data: { userId: U.other, orgId: orgB, kind: 'visibility', name: 'VB', status: 'active', publicKey: 'rva_cl000000000000000b1', config: {} } });
  const k = await createKey(orgA, U.owner, 'site'); if ('error' in k) throw new Error('key'); apiKeyA = k.key;
});
afterAll(wipe);

describe('the lifecycle table', () => {
  it('only allows documented moves, and every status is reachable', () => {
    for (const t of TRANSITIONS) for (const from of STATUSES) { const c = check(t, from, 'scheduled'); expect(c.ok).toBe(RULES[t].from.includes(from)); }
    expect(check('publish', 'draft', 'manual').ok).toBe(false);      // a draft cannot skip approval
    expect(check('publish', 'in_review', 'manual').ok).toBe(false);
    expect(check('schedule', 'approved', 'manual').ok).toBe(false);  // scheduling belongs to modes 2 and 3
    expect(check('schedule', 'approved', 'scheduled').ok).toBe(true);
    expect(passedQuality({ passed: true })).toBe(true); expect(passedQuality({ passed: 'yes' })).toBe(false); expect(passedQuality(null)).toBe(false);
  });
});

describe('manual approval mode', () => {
  it('walks draft -> review -> approved -> published, and only then the API serves it', async () => {
    await setMode('manual');
    const p = await create(); expect(p.status).toBe('draft'); expect(p.source).toBe('manual');
    expect((await move(U.manager, orgA, p.id, 'publish')).status).toBe(409);
    expect((await move(U.manager, orgA, p.id, 'submit_review')).status).toBe(200);
    expect(await live(p.slug)).toBe(404);
    expect((await move(U.manager, orgA, p.id, 'approve')).status).toBe(200);
    expect(await live(p.slug)).toBe(404); // approved is not published
    expect((await move(U.manager, orgA, p.id, 'schedule', hours(2).toISOString())).status).toBe(409); // manual mode: no scheduling
    expect((await move(U.manager, orgA, p.id, 'publish')).status).toBe(200);
    expect(await live(p.slug)).toBe(200);
    const list = await j(await apiPosts(new NextRequest('http://localhost/api/v1/content/posts', { headers: { authorization: `Bearer ${apiKeyA}` } })));
    expect(list.data.map((x: any) => x.slug)).toContain(p.slug); // eslint-disable-line @typescript-eslint/no-explicit-any
  });
  it('unpublish and archive take it off the API at once; restore brings it back as a draft', async () => {
    const p = await create(U.manager, orgA, { title: 'Take down' });
    await move(U.manager, orgA, p.id, 'approve'); await move(U.manager, orgA, p.id, 'publish'); expect(await live(p.slug)).toBe(200);
    await move(U.manager, orgA, p.id, 'unpublish'); expect(await live(p.slug)).toBe(404);
    await move(U.manager, orgA, p.id, 'approve'); await move(U.manager, orgA, p.id, 'publish'); expect(await live(p.slug)).toBe(200);
    expect((await move(U.manager, orgA, p.id, 'archive')).status).toBe(200); expect(await live(p.slug)).toBe(404);
    expect((await j(await move(U.manager, orgA, p.id, 'restore'))).post.status).toBe('draft');
  });
  it('editing an approved article withdraws the approval; editing a live one keeps it live', async () => {
    const p = await create(U.manager, orgA, { title: 'Edit me' });
    await move(U.manager, orgA, p.id, 'approve');
    const edited = await j(await studioPatch(as(U.manager, orgA, { method: 'PATCH', body: { contentHtml: body + '<p>Changed.</p>' } }), withId(p.id)));
    expect(edited.post.status).toBe('draft');
    await move(U.manager, orgA, p.id, 'approve'); await move(U.manager, orgA, p.id, 'publish');
    const live1 = await j(await studioPatch(as(U.manager, orgA, { method: 'PATCH', body: { excerpt: 'New summary' } }), withId(p.id)));
    expect(live1.post.status).toBe('published');
    expect((await studioPatch(as(U.manager, orgA, { method: 'PATCH', body: { slug: 'new-url' } }), withId(p.id))).status).toBe(409); // live URLs do not change
  });
  it('refuses to approve an article that is not ready, and cleans what people type', async () => {
    const empty = await create(U.manager, orgA, { title: 'Thin', excerpt: '', contentHtml: '<p>short</p>' });
    expect((await move(U.manager, orgA, empty.id, 'approve')).status).toBe(422);
    const dirty = await create(U.manager, orgA, { title: '<b>Bold</b> title', contentHtml: body + '<script>alert(1)</script><img src=x onerror=alert(1)>', featuredImageUrl: 'http://insecure.example/a.png' });
    expect((await studioCreate(as(U.manager, orgA, { method: 'POST', body: { title: 'x', slug: 'featured' } }))).status).toBe(400); // a typed slug that is a route name is refused
    expect((await create(U.manager, orgA, { title: 'Featured' })).slug).toBe('featured-article'); // one derived from a title is adjusted
    expect(dirty.title).toBe('Bold title'); expect(dirty.contentHtml).not.toMatch(/script|onerror|<img/i); expect(dirty.featuredImageUrl).toBeNull();
  });
  it('gives each article a unique slug inside the organization, but the same slug may exist in another', async () => {
    const a = await create(U.manager, orgA, { title: 'Same Title' }); const b = await create(U.manager, orgA, { title: 'Same Title' }); const o = await create(U.other, orgB, { title: 'Same Title' });
    expect(a.slug).toBe('same-title'); expect(b.slug).toBe('same-title-2'); expect(o.slug).toBe('same-title');
  });
});

describe('who may do what', () => {
  it('viewers read, managers edit and approve, agents cannot edit, admins set the mode', async () => {
    const p = await create();
    expect((await studioList(as(U.viewer, orgA))).status).toBe(200);
    expect((await studioCreate(as(U.viewer, orgA, { method: 'POST', body: { title: 'x' } }))).status).toBe(403);
    expect((await studioCreate(as(U.agent, orgA, { method: 'POST', body: { title: 'x' } }))).status).toBe(403);
    expect((await move(U.viewer, orgA, p.id, 'approve')).status).toBe(403);
    expect((await move(U.manager, orgA, p.id, 'approve')).status).toBe(200);
    expect((await modePatch(as(U.manager, orgA, { method: 'PATCH', body: { publishMode: 'autopilot' } }))).status).toBe(403);
    expect((await modePatch(as(U.admin, orgA, { method: 'PATCH', body: { publishMode: 'scheduled' } }))).status).toBe(200);
    expect((await j(await modeGet(as(U.viewer, orgA)))).mode).toBe('scheduled');
    expect((await modePatch(as(U.admin, orgA, { method: 'PATCH', body: { publishMode: 'bogus' } }))).status).toBe(400);
  });
  it("a manager cannot reach the autopilot switch through the older agent route, but can still edit other settings", async () => {
    const was = await j(await modeGet(as(U.admin, orgA)));
    const noChange = await agentPatch(as(U.manager, orgA, { method: 'PATCH', body: { config: { business: { name: 'A Co', about: 'x', url: 'https://a.example.com' } } } }), withId(agentA));
    expect(noChange.status).toBe(200);
    expect((await j(await modeGet(as(U.admin, orgA)))).mode).toBe(was.mode); // a form that does not send the mode does not reset it
    const sneaky = await agentPatch(as(U.manager, orgA, { method: 'PATCH', body: { config: { publishMode: 'autopilot', approval: 'auto' } } }), withId(agentA));
    expect(sneaky.status).toBe(403);
  });
  it('another organization cannot see, edit or move an article by id', async () => {
    const p = await create();
    expect((await studioGet(as(U.other, orgB), withId(p.id))).status).toBe(404);
    expect((await studioPatch(as(U.other, orgB, { method: 'PATCH', body: { title: 'hijack' } }), withId(p.id))).status).toBe(404);
    expect((await move(U.other, orgB, p.id, 'approve')).status).toBe(404);
    // asking for org A while only a member of B resolves to B, never A
    expect((await studioGet(as(U.other, orgA), withId(p.id))).status).toBe(404);
    expect((await prisma.blogPost.findUniqueOrThrow({ where: { id: p.id } })).title).toBe('Dental implant guide');
    const mine = await j(await studioList(as(U.other, orgB))); expect(mine.posts.every((x: any) => x.title === 'Same Title')).toBe(true); // eslint-disable-line @typescript-eslint/no-explicit-any
  });
});

describe('scheduled publishing', () => {
  async function scheduled(title: string, at: Date) {
    await setMode('scheduled');
    const p = await create(U.manager, orgA, { title }); await move(U.manager, orgA, p.id, 'approve');
    await prisma.blogPost.update({ where: { id: p.id }, data: { status: 'scheduled', scheduledFor: at } }); return p;
  }
  it('schedules only for a future time', async () => {
    await setMode('scheduled');
    const p = await create(U.manager, orgA, { title: 'Future only' }); await move(U.manager, orgA, p.id, 'approve');
    expect((await move(U.manager, orgA, p.id, 'schedule')).status).toBe(400);
    expect((await move(U.manager, orgA, p.id, 'schedule', hours(-1).toISOString())).status).toBe(400);
    expect((await move(U.manager, orgA, p.id, 'schedule', hours(5).toISOString())).status).toBe(200);
    expect(await live(p.slug)).toBe(404);
    expect((await j(await move(U.manager, orgA, p.id, 'unschedule'))).post.status).toBe('approved');
  });
  it('does not publish before the time, publishes at the time without any dashboard, and exactly once', async () => {
    const p = await scheduled('Later today', hours(1));
    expect((await promoteDue({ orgId: orgA })).published).toBe(0); expect(await live(p.slug)).toBe(404);
    const due = new Date(Date.now() + 2 * 3_600_000);
    const [a, b, c] = await Promise.all([promoteDue({ now: due }), promoteDue({ now: due }), promoteDue({ now: due })]); // three ticks at once
    expect(a.published + b.published + c.published).toBe(1);
    expect((await promoteDue({ now: due })).published).toBe(0);
    const row = await prisma.blogPost.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.status).toBe('published'); expect(row.scheduledFor).toBeNull();
    expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, targetId: p.id, action: 'content.post.publish' } })).toBe(1);
  });
  it('the API publishes a due article on the first request, with no cron having run', async () => {
    const p = await scheduled('Due now', new Date(Date.now() - 60_000));
    expect(await live(p.slug)).toBe(200);
  });
  it('the cron route needs the secret, and a tick on an empty queue is harmless', async () => {
    expect((await cron(new NextRequest('http://localhost/api/cron/publish-content'))).status).toBe(401);
    process.env.CRON_SECRET = 'cl-test-secret';
    const r = await cron(new NextRequest('http://localhost/api/cron/publish-content', { headers: { authorization: 'Bearer cl-test-secret' } }));
    expect(r.status).toBe(200); expect(await r.json()).toMatchObject({ scheduledFailed: 0 });
    delete process.env.CRON_SECRET;
  });
  it('an article that is not ready at its time fails visibly and can be retried', async () => {
    const p = await scheduled('Breaks later', new Date(Date.now() - 1000));
    await prisma.blogPost.update({ where: { id: p.id }, data: { contentHtml: '<p>x</p>' } });
    expect((await promoteDue({ orgId: orgA })).failed).toBe(1);
    expect(await live(p.slug)).toBe(404);
    expect((await prisma.blogPost.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('failed');
    expect((await j(await move(U.manager, orgA, p.id, 'retry'))).post.status).toBe('draft');
  });
  it("does not touch another organization's scheduled articles when asked for one", async () => {
    const mine = await scheduled('Mine due', new Date(Date.now() - 5000));
    const theirs = await create(U.other, orgB, { title: 'Theirs due' });
    await prisma.blogPost.update({ where: { id: theirs.id }, data: { status: 'scheduled', scheduledFor: new Date(Date.now() - 5000) } });
    await promoteDue({ orgId: orgA });
    expect((await prisma.blogPost.findUniqueOrThrow({ where: { id: mine.id } })).status).toBe('published');
    expect((await prisma.blogPost.findUniqueOrThrow({ where: { id: theirs.id } })).status).toBe('scheduled');
    await runContentTick(); expect((await prisma.blogPost.findUniqueOrThrow({ where: { id: theirs.id } })).status).toBe('published');
  });
});

describe('autopilot', () => {
  const qualified = (title: string, passed = true) => prisma.blogPost.create({ data: { orgId: orgA, agentId: agentA, slug: title.toLowerCase().replace(/\W+/g, '-'), title, excerpt: 'e', contentHtml: body, status: 'draft', source: 'ai', qualityReport: { passed } } });
  const reset = () => prisma.blogPost.deleteMany({ where: { orgId: orgA, agentId: agentA } });
  it('publishes only quality-passed articles, one per tick, within the weekly limit', async () => {
    await reset(); await prisma.blogPost.updateMany({ where: { orgId: orgA }, data: { publishedAt: new Date(Date.now() - 30 * 86_400_000) } }); // nothing counts against this week
    await setMode('autopilot', { weeklyCap: 2 });
    const fail = await qualified('Failed review', false); const a = await qualified('Passed one'); const b = await qualified('Passed two'); const c = await qualified('Passed three');
    expect((await autopilotSweep()).published).toBe(1); expect((await autopilotSweep()).published).toBe(1);
    expect((await autopilotSweep()).published).toBe(0); // weekly limit of 2 reached
    const st = async (id: string) => (await prisma.blogPost.findUniqueOrThrow({ where: { id } })).status;
    expect([await st(a.id), await st(b.id)]).toEqual(['published', 'published']); expect(await st(c.id)).toBe('draft'); expect(await st(fail.id)).toBe('draft');
    expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, action: 'content.post.publish', actorType: 'system' } })).toBeGreaterThanOrEqual(2);
  });
  it('can be paused at any time, and never runs in the other modes', async () => {
    await reset(); await setMode('autopilot', { weeklyCap: 14, autopilotPaused: true }); await qualified('While paused');
    expect((await autopilotSweep()).published).toBe(0);
    await setMode('autopilot', { autopilotPaused: false }); await setMode('manual');
    expect((await autopilotSweep()).published).toBe(0);
    await setMode('scheduled'); expect((await autopilotSweep()).published).toBe(0);
    await setMode('autopilot'); expect((await autopilotSweep()).published).toBe(1); // resumes
    await reset();
  });
  it('another organization in autopilot is not affected by this one being paused', async () => {
    const b = await prisma.customAgent.findFirstOrThrow({ where: { orgId: orgB, kind: 'visibility' } });
    await prisma.customAgent.update({ where: { id: b.id }, data: { config: { publishMode: 'autopilot', weeklyCap: 3 } } });
    const p = await prisma.blogPost.create({ data: { orgId: orgB, agentId: b.id, slug: 'b-auto', title: 'B auto', excerpt: 'e', contentHtml: body, status: 'draft', qualityReport: { passed: true } } });
    await setMode('autopilot', { autopilotPaused: true });
    await autopilotSweep(); expect((await prisma.blogPost.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('published');
  });
});

describe('the original Visibility Agent screens stay in step', () => {
  it('publishing there publishes here; unpublishing takes it off the API', async () => {
    const agent = await prisma.customAgent.findUniqueOrThrow({ where: { id: agentA } });
    const legacy = await prisma.customAgentPost.create({ data: { agentId: agentA, userId: U.owner, slug: 'old-route-post', title: 'Old route', summary: 'S', body, status: 'draft' } });
    expect(await live('old-route-post')).toBe(404);
    await publishPost(agent, legacy); expect(await live('old-route-post')).toBe(200);
    expect((await prisma.customAgentPost.findUniqueOrThrow({ where: { id: legacy.id } })).status).toBe('published'); // the old row is unchanged in meaning
    await prisma.customAgentPost.update({ where: { id: legacy.id }, data: { status: 'draft' } });
    const { syncLegacyPost } = await import('@/lib/content/backfill'); await syncLegacyPost(legacy.id);
    expect(await live('old-route-post')).toBe(404);
  });
});
