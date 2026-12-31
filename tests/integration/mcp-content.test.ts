/** Visibility and Content Studio through a connected AI app, on a real disposable MySQL with the model mocked. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
const { who, ai } = vi.hoisted(() => ({ who: { id: '' }, ai: { on: true, allowance: true, uses: 0 } }));
const guard = vi.hoisted(() => async () => ({ ok: true, userId: who.id }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: guard, requireUser: guard }));
vi.mock('@/lib/usage', async (o) => ({ ...(await o<object>()), checkAndIncrementAIForUser: vi.fn(async () => { ai.uses++; return { ok: ai.allowance }; }) }));
vi.mock('@/lib/ai', async (o) => ({ ...(await o<object>()), hasProvider: () => ai.on, generate: vi.fn(async (x: { system?: string; prompt: string }) => ({ provider: 'openai', text: JSON.stringify(/article brief/.test(x.system ?? '')
  ? { title: 'Planned', secondaryKeywords: ['care'], angle: 'Practical', outline: [{ heading: 'Short answer', points: ['a'] }, { heading: 'First week', points: ['b'] }, { heading: 'Frequently asked questions', points: [] }], faqs: ['How long?'], avoid: ['statistics'] }
  : goodArticle(`s${ai.uses}`, /Primary keyword: (.+)/.exec(x.prompt)?.[1] ?? 'x')) })) }));
vi.mock('@/lib/rateLimiter', async (o) => { const real = await o<typeof import('@/lib/rateLimiter')>(); return { ...real, rateLimit: (...x: Parameters<typeof real.rateLimit>) => (x[0].startsWith('mcp-content:') ? { ok: true } : real.rateLimit(...x)) }; });
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { POST as moveRoute } from '@/app/api/client-acquisition/content/posts/[id]/transition/route';
import { ORG_HEADER } from '@/lib/org/context';
import { setPublishSettings } from '@/lib/content/mode';
import { transitionPost, updatePost } from '@/lib/content/posts';
import { reviewPost } from '@/lib/content/reviewPost';
import { autopilotSweep } from '@/lib/content/schedule';
import { allScopes } from '@/lib/mcp/scopes';
import { goodArticle, goodHtml } from '../helpers/articleFixture';
import { APP, call, connect, person, run } from '../helpers/mcp';

type P = { id: string; org: string }; let a: P, b: P, access: string, other: string, viewer: string, agentRole: string, noPublish: string, agentId: string, conn: string;
const post = (id: string) => prisma.blogPost.findUniqueOrThrow({ where: { id } });
const approve = (id: string, org = a.org) => transitionPost(org, id, 'approve', { type: 'user', id: a.id }, 'manual');
let n = 0; const article = (o: object = {}) => ({ title: `Guide ${run} ${++n}`, body_html: goodHtml(`x${n}`, 'root canal care'), summary: 'What to know.', keyword: 'root canal care', ...o });
const make = async (o: object = {}, t = access) => (await call(t, 'create_content_draft', article(o))).data.article.content_id as string;
const visibility = (p: P) => prisma.customAgent.create({ data: { userId: p.id, orgId: p.org, publicKey: `vis-${p.id}`, name: 'Vis', kind: 'visibility', status: 'active', config: { business: { name: 'Bright', about: 'A clinic', url: 'https://bright.test', audience: 'patients' }, topics: [], keywords: ['root canal care'] } } as never });
beforeAll(async () => {
  Object.assign(process.env, { MCP_CONNECTIONS: '1', NEXTAUTH_URL: APP, ORG_SCOPED_READS: '1' }); process.env.NEXTAUTH_SECRET ??= 'x'.repeat(40);
  a = await person('va'); b = await person('vb'); const v = await person('vv', a.org, 'viewer'), g = await person('vg', a.org, 'agent');
  await prisma.user.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { plan: 'pro' } }); agentId = (await visibility(a)).id;
  const link = async (id: string, org: string, s?: string[]) => { who.id = id; return connect([org], s); };
  other = (await link(b.id, b.org)).access; viewer = (await link(v.id, a.org)).access; agentRole = (await link(g.id, a.org)).access; noPublish = (await link(a.id, a.org, allScopes().filter((s) => s !== 'content:execute'))).access;
  const c = await link(a.id, a.org); access = c.access; conn = c.id;
});
beforeEach(async () => { ai.on = true; ai.allowance = true; await setPublishSettings(a.org, a.id, { publishMode: 'scheduled', autopilotPaused: false, weeklyCap: 14 }); });

describe('approval stays with a person', () => {
  it('draft, submit, a person approves, then publish: and nothing earlier can go live', async () => {
    const r = (await call(access, 'create_content_draft', article({ title: 'Once only' }))).data, id = r.article.content_id;
    expect(r).toMatchObject({ article: { status: 'draft', written_by: 'ai' }, still_needed: [], repeated: false }); expect(r.quality.score).toBeGreaterThan(0); expect(r.open_in_runvax).toBe(`${APP}/client-acquisition/visibility/studio?tab=articles`); expect(r.notes[0]).toMatch(/Nothing was published/);
    expect(await post(id)).toMatchObject({ orgId: a.org, createdById: a.id, agentId: null, source: 'ai', qualityReport: null });
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    for (const step of [async () => {}, async () => { expect((await call(access, 'submit_content_for_approval', { content_id: id })).data.article.status).toBe('in_review'); }]) { await step(); expect((await call(access, 'publish_approved_content', { content_id: id })).category).toBe('conflict'); expect((await call(access, 'schedule_approved_content', { content_id: id, publish_at: soon })).category).toBe('conflict'); }
    expect((await post(id)).publishedAt).toBeNull(); expect(await approve(id)).toHaveProperty('post');
    expect((await call(access, 'update_content_draft', { content_id: id, seo_title: 'Sneaky' })).category).toBe('conflict'); expect((await post(id))).toMatchObject({ status: 'approved', seoTitle: null });
    const p = (await call(access, 'publish_approved_content', { content_id: id })).data; expect(p).toMatchObject({ article: { status: 'published' }, live_on: [] }); expect(p.note).toMatch(/no record of a connected website/);
    expect((await call(access, 'publish_approved_content', { content_id: id })).category).toBe('conflict'); expect((await call(access, 'update_content_draft', { content_id: id, title: 'Changed live' })).category).toBe('conflict'); expect((await post(id)).title).toBe('Once only');
    const h = (await call(access, 'get_publishing_history', { content_id: id })).data; expect(h.events.map((e: { action: string }) => e.action)).toEqual(['Published an article', 'Approved an article']); expect(h.events[0]).toMatchObject({ title: 'Once only', by: 'va via Claude' }); expect(h.events[1].by).toBe('va');
  });
  it('scheduling follows the team’s mode and needs a future time', async () => {
    const id = await make(); await approve(id); const at = new Date(Date.now() + 3_600_000).toISOString(), go = (publish_at = at) => call(access, 'schedule_approved_content', { content_id: id, publish_at });
    await setPublishSettings(a.org, a.id, { publishMode: 'manual' }); expect((await go()).text).toMatch(/Scheduling is switched off/); await setPublishSettings(a.org, a.id, { publishMode: 'scheduled' });
    expect((await go('2020-01-01T00:00:00Z')).category).toBe('invalid_input'); expect((await go('2027-01-01')).category).toBe('invalid_input'); expect((await post(id)).status).toBe('approved');
    expect((await go()).data.article).toMatchObject({ status: 'scheduled', scheduled_for: at }); expect((await go()).category).toBe('conflict');
    expect((await call(access, 'get_content_publishing_status')).data).toMatchObject({ publishing_mode: 'scheduled', visibility_agent_set_up: true, scheduled: [{ content_id: id }] });
  });
  it('autopilot never publishes what an assistant wrote or edited', async () => {
    await setPublishSettings(a.org, a.id, { publishMode: 'autopilot' });
    const m = goodArticle('m', 'root canal care'), mine = await make({ title: m.title, body_html: m.contentHtml, seo_title: m.seoTitle, meta_description: m.metaDescription }); expect((await reviewPost(a.org, mine, a.id))?.checks.filter((c) => c.status === 'fail')).toEqual([]); expect((await post(mine)).qualityReport).toMatchObject({ passed: true }); await call(access, 'submit_content_for_approval', { content_id: mine });
    const g = goodArticle('agent1', 'root canal care'); const agents = await prisma.blogPost.create({ data: { orgId: a.org, agentId, slug: `ag-${run}`, title: g.title, excerpt: g.excerpt, contentHtml: g.contentHtml, status: 'in_review', source: 'ai', qualityReport: { passed: true, score: 90, checks: [] } } });
    const e = (await call(access, 'update_content_draft', { content_id: agents.id, body_html: goodHtml('edited', 'root canal care') })).data; expect(e.article.status).toBe('draft'); expect(e.notes.join()).toMatch(/draft again/);
    await autopilotSweep(); expect((await post(mine)).status).toBe('in_review'); expect((await post(agents.id)).status).toBe('draft');
    // Asking RUNVAX to write is different: on autopilot that can go live, so it needs the permission to publish.
    const before = await prisma.contentOpportunity.count({ where: { orgId: a.org } }); expect((await call(noPublish, 'generate_article_draft', { topic: 'Whitening after braces explained' })).category).toBe('forbidden'); expect(await prisma.contentOpportunity.count({ where: { orgId: a.org } })).toBe(before);
  });
  it('an approval covers the words that were read', async () => {
    const id = await make(), old = (await post(id)).updatedAt, real = prisma.blogPost.findFirst.bind(prisma.blogPost);
    // Someone approves between the assistant's read and its save.
    const spy = vi.spyOn(prisma.blogPost, 'findFirst').mockImplementationOnce(((q: never) => real(q).then(async (p) => { spy.mockRestore(); await approve(id); return p; })) as never);
    expect(await updatePost(a.org, id, a.id, { contentHtml: goodHtml('late', 'x') })).toMatchObject({ status: 409 }); expect((await post(id)).status).toBe('approved');
    await transitionPost(a.org, id, 'request_changes', { type: 'user', id: a.id }, 'manual'); await call(access, 'update_content_draft', { content_id: id, title: 'New words' });
    const press = (seenAt: Date) => { who.id = a.id; return moveRoute(new NextRequest('http://localhost/x', { method: 'POST', headers: { [ORG_HEADER]: a.org, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'approve', seenAt: seenAt.toISOString() }) }), { params: Promise.resolve({ id }) }); };
    expect((await press(old)).status).toBe(409); expect((await post(id)).status).toBe('draft'); expect((await press((await post(id)).updatedAt)).status).toBe(200); expect((await post(id)).status).toBe('approved');
  });
});

describe('writing', () => {
  it('a brief is planned once, and RUNVAX writes the article from it', async () => {
    const r = (await call(access, 'generate_content_brief', { topic: 'Root canal recovery week by week', keyword: 'root canal recovery' })).data; expect(r).toMatchObject({ planned_by: 'ai', note: null, brief: { keyword: 'root canal recovery', questions: ['How long?'] } });
    const uses = ai.uses; expect((await call(access, 'generate_content_brief', { topic_id: r.topic_id })).data.note).toMatch(/already had a brief/); expect(ai.uses).toBe(uses); expect((await call(access, 'generate_content_brief', { topic: 'Root canal recovery, week by week' })).category).toBe('conflict');
    const w = (await call(access, 'generate_article_draft', { topic_id: r.topic_id })).data; expect(w.state).toBe('written'); expect(['draft', 'in_review']).toContain(w.article.status); expect(w.quality).not.toBeNull();
    expect((await call(access, 'generate_article_draft', { topic_id: r.topic_id, idempotency_key: 'another-one' })).text).toContain(w.article.content_id); expect(await prisma.orgAuditLog.count({ where: { orgId: a.org, action: 'content.post.queued', targetId: r.topic_id } })).toBe(1);
  });
  it('says so when there is no AI, no allowance, no plan or no agent', async () => {
    ai.allowance = false; const r = (await call(access, 'generate_content_brief', { topic: 'Choosing a children’s dentist nearby' })).data; expect(r).toMatchObject({ planned_by: 'plain_outline' }); expect(r.note).toMatch(/allowance/); expect((await prisma.contentOpportunity.findUniqueOrThrow({ where: { id: r.topic_id } })).brief).toBeNull();
    const w = (await call(access, 'generate_article_draft', { topic_id: r.topic_id })).data; expect(w).toMatchObject({ state: 'not_written', article: null }); expect(w.note).toMatch(/allowance/);
    ai.on = false; expect((await call(access, 'generate_article_draft', { topic_id: r.topic_id })).category).toBe('unavailable'); ai.on = true; ai.allowance = true;
    expect((await call(other, 'generate_content_brief', { topic: 'Anything at all here' })).category).toBe('not_connected');
    await prisma.user.update({ where: { id: a.id }, data: { plan: 'free' } }); expect((await call(access, 'generate_content_brief', { topic_id: r.topic_id })).category).toBe('plan_restricted'); await prisma.user.update({ where: { id: a.id }, data: { plan: 'pro' } });
    expect((await call(access, 'generate_content_brief', {})).category).toBe('invalid_input'); expect((await call(access, 'generate_content_brief', { topic_id: r.topic_id, topic: 'Both at once here' })).category).toBe('invalid_input');
  });
  it('cleans unsafe HTML, flags invented figures, and takes a topic off the list', async () => {
    const t = (await call(access, 'generate_content_brief', { topic: 'How often to replace a toothbrush' })).data.topic_id;
    const r = (await call(access, 'create_content_draft', article({ topic_id: t, body_html: `${goodHtml('bad', 'brush')}<script>alert(1)</script><p>We cut pain by 83% and are award-winning.</p>` }))).data;
    expect(r.notes.join()).toMatch(/tidied the HTML/); expect(r.quality.passed).toBe(false); expect(JSON.stringify(r.quality.problems)).toContain('83%');
    const d = (await call(access, 'get_content_details', { content_id: r.article.content_id })).data; expect(d.body_html).not.toContain('script'); expect(d).toMatchObject({ can_edit_here: true, quality: null, live_on: [] });
    expect(await prisma.contentOpportunity.findUniqueOrThrow({ where: { id: t } })).toMatchObject({ status: 'written', postId: r.article.content_id }); expect((await call(access, 'generate_article_draft', { topic_id: t })).category).toBe('conflict');
  });
  it('edits only what is sent, tags included, and an unfinished draft can’t be submitted', async () => {
    const id = await make({ tags: ['one'] }); expect((await call(access, 'update_content_draft', { content_id: id, tags: ['two'] })).failed).toBe(false); expect((await call(access, 'get_content_details', { content_id: id })).data).toMatchObject({ tags: ['two'], seo_title: null });
    await prisma.blogPost.update({ where: { id }, data: { contentMarkdown: 'old words' } }); await call(access, 'update_content_draft', { content_id: id, body_html: goodHtml('fresh', 'y') }); expect((await post(id)).contentMarkdown).toBeNull();
    expect((await call(access, 'update_content_draft', { content_id: id })).category).toBe('invalid_input'); const thin = await make({ body_html: '<p>Short.</p>', summary: undefined }); const s = await call(access, 'submit_content_for_approval', { content_id: thin }); expect(s.category).toBe('invalid_input'); expect(s.text).toMatch(/too short/); expect((await post(thin)).status).toBe('draft');
  });
});

describe('who may do what', () => {
  it('roles, permissions and organizations', async () => {
    const id = await make(); await approve(id); const publish = { content_id: id };
    for (const t of [viewer, agentRole]) { expect((await call(t, 'publish_approved_content', publish)).category).toBe('forbidden'); expect((await call(t, 'create_content_draft', article())).category).toBe('forbidden'); expect((await call(t, 'get_publishing_history')).category).toBe('forbidden'); expect((await call(t, 'list_content')).failed).toBe(false); }
    expect((await call(noPublish, 'publish_approved_content', publish)).http).toBe(403); expect((await post(id)).status).toBe('approved');
    const t = (await call(access, 'generate_content_brief', { topic: 'Sensitive teeth and cold drinks' })).data.topic_id; await visibility(b);
    for (const [name, args] of [['get_content_details', publish], ['update_content_draft', { ...publish, title: 'x' }], ['submit_content_for_approval', publish], ['publish_approved_content', publish], ['schedule_approved_content', { ...publish, publish_at: '2027-06-01T00:00:00Z' }], ['get_publishing_history', publish], ['generate_content_brief', { topic_id: t }], ['generate_article_draft', { topic_id: t }], ['create_content_draft', article({ topic_id: t })]] as const) expect((await call(other, name, args)).category, name).toBe('not_found');
    expect((await call(other, 'list_content')).data).toMatchObject({ total: 0, topics: [] }); expect((await post(id)).status).toBe('approved');
    expect(JSON.stringify(await prisma.mcpCallLog.findMany({ where: { connectionId: conn }, select: { tool: true, refs: true, error: true } }))).not.toContain('root canal');
  });
});

describe('visibility', () => {
  it('shows checks and keywords as recorded, and never claims Google figures', async () => {
    expect((await call(access, 'get_website_visibility')).data).toMatchObject({ website: null, score: null, latest_check: null, problems: [] });
    const audit = (o: object) => prisma.seoAudit.create({ data: { orgId: a.org, siteUrl: 'https://bright.test', status: 'done', pagesChecked: 4, ...o } }), day = 86_400_000;
    await audit({ score: 60, startedAt: new Date(Date.now() - 2 * day), finishedAt: new Date(Date.now() - 2 * day) }); await audit({ score: 72, startedAt: new Date(Date.now() - day), finishedAt: new Date(Date.now() - day) }); await audit({ status: 'running' });
    for (const [i, severity] of (['low', 'high', 'medium'].map((s, i) => [i, s] as const))) await prisma.seoIssue.create({ data: { orgId: a.org, fingerprint: `f${i}${run}`, code: 'c', severity, detail: `${severity} thing`, fix: 'Fix it' } });
    const v = (await call(viewer, 'get_website_visibility', { limit: 2 })).data; expect(v).toMatchObject({ score: 72, latest_check: { status: 'running' }, open_problems: { high: 1, medium: 1, low: 1 } }); expect(v.problems.map((p: { severity: string }) => p.severity)).toEqual(['high', 'medium']); expect(v.cannot_see[0]).toMatch(/Rankings/);
    expect((await call(access, 'get_seo_performance', { days: '7' })).data).toMatchObject({ days: 7, website_score: { now: 72, change: 12 }, what_this_cannot_show: expect.stringMatching(/not a visitor/) });
    const made = await make({ title: 'Mapped' }); await prisma.keyword.createMany({ data: [{ orgId: a.org, phrase: 'gap phrase', phraseKey: `g${run}`, source: 'ai', coverage: 'gap' }, { orgId: a.org, phrase: 'covered', phraseKey: `c${run}`, source: 'manual', status: 'tracked', coverage: 'article', mappedPostId: made }, { orgId: a.org, phrase: 'no', phraseKey: `d${run}`, source: 'ai', status: 'dismissed' }] });
    const k = (await call(access, 'get_tracked_keywords')).data; expect(k.total).toBe(2); expect(k.keywords.find((x: { keyword: string }) => x.keyword === 'covered')).toMatchObject({ covered_by: 'Mapped', added_by: 'team' }); expect((await call(access, 'get_tracked_keywords', { coverage: 'gap' })).data.keywords).toHaveLength(1); expect((await call(other, 'get_tracked_keywords')).data.total).toBe(0);
  });
});
