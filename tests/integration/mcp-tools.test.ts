/** What a connected AI app can and cannot do, on a real disposable MySQL: every tool, permissions, roles, and two organizations that must never meet. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
const { who } = vi.hoisted(() => ({ who: { id: '' } }));
const guard = vi.hoisted(() => async () => ({ ok: true, userId: who.id }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: guard, requireUser: guard }));
const fired = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/crm/automation/engine', async (o) => ({ ...(await o<object>()), fireTrigger: async (_: string, t: string) => { fired.push(t); } }));
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { recordEnquiry } from '@/lib/crm/core/service';
import { allTools, findTool } from '@/lib/mcp/tools';
import { runTool } from '@/lib/mcp/run';
import { authenticate } from '@/lib/mcp/oauth/tokens';
import { APP, call, connect, person, post } from '../helpers/mcp';

type P = { id: string; org: string }; let a: P, b: P, access: string, conn: string, access2: string;
const own: Record<string, string> = {}, secret: Record<string, string> = {};
beforeAll(async () => {
  process.env.MCP_CONNECTIONS = '1'; process.env.NEXTAUTH_URL = APP; a = await person('ta'); b = await person('tb');
  who.id = b.id; access2 = (await connect([b.org])).access;
  const l = (await call(access2, 'create_lead', { name: 'SECRETB Person', email: 'secretb@x.test', interest: 'SECRETB' })).data; Object.assign(secret, { lead_id: l.lead_id, customer_id: l.customer_id });
  secret.opportunity_id = (await call(access2, 'create_opportunity', { lead_id: l.lead_id, title: 'SECRETB deal', value: 9 })).data.opportunity_id;
  secret.task_id = (await call(access2, 'create_crm_task', { customer_id: l.customer_id, title: 'SECRETB task' })).data.task_id;
  secret.list_id = (await call(access2, 'create_lead_list', { name: 'SECRETB list' })).data.list_id;
  secret.stage_id = (await prisma.crmStage.findFirstOrThrow({ where: { orgId: b.org } })).id;
  who.id = a.id; const c = await connect([a.org]); access = c.access; conn = c.id;
});

describe('the tool list', () => {
  it('describes every tool fully, and only lists what was allowed', async () => {
    const tools = (await (await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, access)).json()).result.tools; expect(tools.length).toBe(allTools().length); expect(tools.length).toBeGreaterThanOrEqual(16);
    for (const t of tools) { expect(t.name).toMatch(/^[a-z_]{3,64}$/); expect(t.description.length).toBeGreaterThan(40); expect(t.inputSchema.type).toBe('object'); expect(t.inputSchema.additionalProperties).toBe(false); expect(t.outputSchema.type).toBe('object'); for (const k of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) expect(typeof t.annotations[k]).toBe('boolean'); }
    expect(tools.map((t: { name: string }) => t.name).filter((n: string) => /delete|send|launch|publish|approve_|^approve|reply_|^reply/.test(n)).sort()).toEqual(['get_content_publishing_status', 'get_publishing_history', 'publish_approved_content']); // publishing takes only what a person approved
    const ro = await connect([a.org], ['crm:read']); const seen = (await (await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ro.access)).json()).result.tools; expect(seen.every((t: { annotations: { readOnlyHint: boolean } }) => t.annotations.readOnlyHint)).toBe(true);
    const no = await call(ro.access, 'create_lead', { name: 'X' }); expect(no.http).toBe(403); expect(no.headers.get('www-authenticate')).toMatch(/insufficient_scope.*crm:create/); expect(await prisma.mcpCallLog.count({ where: { connectionId: ro.id, status: 'denied' } })).toBe(1);
  });
});

describe('a working day', () => {
  it('goes from a new lead to a won deal, through every tool', async () => {
    const empty = (await call(access, 'get_pipeline')).data; expect(empty.pipelines).toEqual([]); expect(await prisma.crmPipeline.count({ where: { orgId: a.org } })).toBe(0); // looking changes nothing
    const me = (await call(access, 'list_team_members')).data.members[0]; expect(me).toMatchObject({ user_id: a.id, is_me: true, role: 'owner' });
    const made = await call(access, 'create_lead', { name: 'Ada', email: 'ada@x.test', company: 'Bright', interest: 'Website' }); expect(made.data).toMatchObject({ result: 'created', new_customer: true, repeated: false, organization: { id: a.org } }); Object.assign(own, made.data);
    expect(fired).not.toContain('lead_created'); // nobody is emailed because an assistant typed them in
    expect((await call(access, 'create_lead', { email: 'ADA@x.test', name: 'Ada O' })).data).toMatchObject({ result: 'already_open', customer_id: own.customer_id });
    expect((await call(access, 'search_leads', { query: 'ada', status: 'open' })).data).toMatchObject({ total: 1, leads: [{ lead_id: own.lead_id, company: 'Bright', source: 'integration' }] });
    expect((await call(access, 'search_customers', { query: 'ada' })).data.customers[0].customer_id).toBe(own.customer_id);
    expect((await call(access, 'update_lead', { lead_id: own.lead_id, status: 'contacted', next_action: 'Call', next_action_at: '2027-01-15T10:00:00+01:00' })).data).toMatchObject({ status: 'contacted', next_action_at: '2027-01-15T09:00:00.000Z' });
    expect((await call(access, 'assign_lead', { lead_id: own.lead_id, assign_to: 'me' })).data.assigned_to.user_id).toBe(a.id);
    const o = (await call(access, 'create_opportunity', { lead_id: own.lead_id, value: 5000, title: 'Site' })).data; expect((await call(access, 'create_opportunity', { lead_id: own.lead_id })).data).toMatchObject({ opportunity_id: o.opportunity_id, already_existed: true });
    const t = (await call(access, 'create_crm_task', { customer_id: own.customer_id, title: 'Quote', due_at: '2020-01-01' })).data; expect((await call(access, 'list_crm_tasks', { view: 'overdue' })).data.tasks[0].task_id).toBe(t.task_id); expect((await call(access, 'update_crm_task', { task_id: t.task_id, done: true })).data.done).toBe(true);
    const p = (await call(access, 'get_pipeline')).data; expect(p.totals.open).toEqual({ count: 1, value: 5000 }); expect(p.totals.win_rate_percent).toBeNull();
    const stage = (k: string) => p.stages.find((s: { kind: string }) => s.kind === k).stage_id;
    expect((await call(access, 'update_opportunity', { opportunity_id: o.opportunity_id, stage_id: stage('lost') })).text).toMatch(/why it was lost/);
    expect((await call(access, 'update_opportunity', { opportunity_id: o.opportunity_id, stage_id: stage('won') })).data.status).toBe('won'); expect((await call(access, 'get_pipeline')).data.totals.win_rate_percent).toBe(100);
    const d = (await call(access, 'get_lead_details', { lead_id: own.lead_id })).data; expect(d).toMatchObject({ customer_status: 'customer', lead: { status: 'converted' } }); expect(d.opportunities[0].value).toBe(5000);
    expect((await call(access, 'get_customer_timeline', { customer_id: own.customer_id })).data.timeline.length).toBeGreaterThan(3); expect((await call(access, 'get_crm_activities')).data.activities.length).toBeGreaterThan(3);
  });
  it('a batch reports each lead truthfully, and the failed ones can be sent again', async () => {
    const leads = [{ name: 'N1', email: 'n1@x.test' }, { email: 'n1@x.test' }, { name: 'Bad', email: 'not-an-email' }, {}, { company: 'Only Co' }];
    const r = (await call(access, 'create_leads', { leads, source: 'prospecting' })).data; expect(r).toMatchObject({ created: 2, already_open: 1, failed: 2, not_processed: 0 }); expect(r.results[2]).toMatchObject({ result: 'failed', lead_id: null }); expect(r.results[2].reason).toMatch(/not a valid email/);
    expect((await prisma.mcpCallLog.findFirstOrThrow({ where: { connectionId: conn, tool: 'create_leads' }, orderBy: { id: 'desc' } })).status).toBe('partial');
    expect((await call(access, 'create_leads', { leads, source: 'prospecting' })).data).toMatchObject({ created: 1, already_open: 2, repeated: false }); // 'Only Co' has nothing to match on
  });
  it('a repeated create gives the first answer, even all at once', async () => {
    const args = { customer_id: own.customer_id, title: 'Once', idempotency_key: 'key-00000001' }; const x = await Promise.all([1, 2, 3, 4].map(() => call(access, 'create_crm_task', args)));
    expect(await prisma.crmContactTask.count({ where: { orgId: a.org, title: 'Once' } })).toBe(1); for (const r of x.filter((y) => y.failed)) expect(r.category).toBe('conflict');
    expect((await call(access, 'create_crm_task', args)).data.repeated).toBe(true); expect((await call(access, 'create_crm_task', { ...args, title: 'Other' })).category).toBe('conflict');
    const plain = { customer_id: own.customer_id, title: 'Twice' }; await call(access, 'create_crm_task', plain); expect((await call(access, 'create_crm_task', plain)).data.repeated).toBe(true); expect(await prisma.crmContactTask.count({ where: { orgId: a.org, title: 'Twice' } })).toBe(1);
  });
});

describe('two organizations never meet', () => {
  it('another organization’s ids find and change nothing, in every tool that takes an id', async () => {
    const snap = async () => JSON.stringify([await prisma.crmLead.findMany({ where: { orgId: b.org } }), await prisma.crmContact.findMany({ where: { orgId: b.org } }), await prisma.crmOpportunity.findMany({ where: { orgId: b.org } }), await prisma.crmContactTask.findMany({ where: { orgId: b.org } }), await prisma.crmInteraction.count({ where: { orgId: b.org } }), await prisma.leadList.findMany({ where: { orgId: b.org } })]);
    const before = await snap(); let tried = 0;
    const fill: Record<string, unknown> = { ...secret, title: 'hacked', status: 'lost', done: true, assign_to: 'me', next_action: 'hacked' };
    for (const t of allTools().filter((x) => x.run)) {
      const shape = t.input.shape as Record<string, z.ZodType>; const ids = Object.keys(shape).filter((k) => k in secret); if (!ids.length) continue; tried++;
      const args = Object.fromEntries(Object.keys(shape).filter((k) => k in fill && (k in secret || !shape[k].safeParse(undefined).success || ['title', 'done', 'next_action'].includes(k))).map((k) => [k, fill[k]]));
      for (const org of [undefined, b.org]) { const r = await call(access, t.name, { ...args, ...(org ? { organization_id: org } : {}) }); expect(JSON.stringify(r.data ?? '') + r.text, t.name).not.toContain('SECRETB'); if (t.name !== 'list_crm_tasks' || org) expect(r.failed, `${t.name} ${org}`).toBe(true); }
    }
    expect(tried).toBeGreaterThanOrEqual(8);
    const mine = (await call(access, 'create_lead', { name: 'Mix', email: 'mix@x.test' })).data; for (const x of [{ lead_id: secret.lead_id }, { opportunity_id: secret.opportunity_id }, { assign_to: b.id }]) expect((await call(access, 'create_crm_task', { customer_id: mine.customer_id, title: 'x', ...x })).failed).toBe(true);
    expect((await call(access, 'assign_lead', { lead_id: mine.lead_id, assign_to: b.id })).failed).toBe(true);
    for (const t of ['search_leads', 'search_customers', 'get_crm_activities', 'get_pipeline', 'list_crm_tasks', 'list_team_members', 'get_lead_lists']) expect((await call(access, t, { organization_id: b.org })).category, t).toBe('org_unavailable');
    expect(await snap()).toBe(before);
  });
  it('several organizations: asks which one, and leaving a team ends access at once', async () => {
    const u = await person('tm'), second = await prisma.organization.create({ data: { name: 'Two', slug: `two-${u.id}`, kind: 'business' } }); await prisma.membership.create({ data: { orgId: second.id, userId: u.id, role: 'agent' } });
    const acc = await prisma.businessAccount.create({ data: { name: 'Acc', ownerUserId: u.id } }); await prisma.organization.updateMany({ where: { id: { in: [u.org, second.id] } }, data: { businessAccountId: acc.id } });
    who.id = u.id; const c = await connect([u.org, second.id]); who.id = a.id;
    const q = await call(c.access, 'search_leads'); expect(q.category).toBe('org_required'); expect(q.text).toContain(second.id); expect((await call(c.access, 'search_leads', { organization_id: second.id })).data.organization.name).toBe('Two');
    await prisma.membership.deleteMany({ where: { orgId: second.id, userId: u.id } }); expect((await call(c.access, 'search_leads', { organization_id: second.id })).category).toBe('org_unavailable');
    await prisma.organization.update({ where: { id: u.org }, data: { status: 'suspended' } }); expect((await call(c.access, 'search_leads')).category).toBe('org_unavailable');
  });
});

describe('roles still apply', () => {
  it('a viewer cannot write; an agent sees no colleague’s customers and cannot assign to others; a new role counts at once', async () => {
    const v = await person('tv', a.org, 'viewer'), g = await person('tg', a.org, 'agent'); const hidden = await recordEnquiry(a.org, { name: 'HIDDEN', email: 'hidden@x.test', quiet: true, actorId: a.id }); await prisma.crmContact.update({ where: { id: hidden.contactId }, data: { assigneeId: a.id } }); await prisma.crmLead.update({ where: { id: hidden.leadId }, data: { assigneeId: a.id } });
    who.id = v.id; const cv = await connect([a.org]); who.id = g.id; const cg = await connect([a.org]); who.id = a.id;
    expect((await call(cv.access, 'search_leads')).failed).toBe(false); expect((await call(cv.access, 'create_lead', { name: 'No' })).category).toBe('forbidden');
    expect((await call(cg.access, 'search_leads', { query: 'HIDDEN' })).data.total).toBe(0); expect((await call(cg.access, 'get_lead_details', { lead_id: hidden.leadId })).category).toBe('not_found'); expect(JSON.stringify((await call(cg.access, 'get_crm_activities')).data)).not.toContain('HIDDEN');
    const l = (await call(cg.access, 'create_lead', { name: 'G', email: 'g@x.test' })).data; expect((await call(cg.access, 'assign_lead', { lead_id: l.lead_id, assign_to: a.id })).category).toBe('forbidden');
    await prisma.membership.updateMany({ where: { orgId: a.org, userId: g.id }, data: { role: 'viewer' } }); expect((await call(cg.access, 'create_lead', { name: 'Late' })).category).toBe('forbidden');
  });
  it('an organization made read-only by billing can be read but not changed', async () => {
    process.env.BUSINESS_BILLING = '1'; await prisma.organization.update({ where: { id: a.org }, data: { planRestricted: true } });
    try { expect((await call(access, 'search_leads')).failed).toBe(false); expect((await call(access, 'create_lead', { name: 'Paid' })).category).toBe('plan_restricted'); } finally { delete process.env.BUSINESS_BILLING; await prisma.organization.update({ where: { id: a.org }, data: { planRestricted: false } }); }
  });
});

describe('when things go wrong', () => {
  it('bad input says what to fix; an unknown tool is a protocol error', async () => {
    const r = await call(access, 'search_leads', { limit: 9999, made_up: 1 }); expect(r.category).toBe('invalid_input'); expect(r.text).toMatch(/limit/);
    expect((await call(access, 'create_crm_task', { customer_id: own.customer_id, title: 'x', due_at: 'next Friday' })).text).toMatch(/ISO date/); expect((await call(access, 'drop_tables')).error.code).toBe(-32602);
  });
  it('a slow or broken service is reported without its internals', async () => {
    const s = (await authenticate(access))!, base = findTool('search_leads')!;
    const slow = await runTool(s, { ...base, run: () => new Promise((r) => setTimeout(() => r({}), 500)) }, {}, { timeoutMs: 50 }); expect(slow._meta?.['runvax/error']).toBe('timeout');
    const boom = await runTool(s, { ...base, run: async () => { throw new Error('SELECT secret FROM x'); } }, {}); expect(boom.isError).toBe(true); expect(JSON.stringify(boom)).not.toContain('secret');
    const leak = await runTool(s, { ...base, output: z.object({ ok: z.boolean() }), run: async () => ({ ok: true, passwordHash: 'x' }) }, {}); expect(leak.structuredContent).toEqual({ ok: true });
  });
  it('the log says who did what where, and holds no customer content; changes are in the organization’s own log too', async () => {
    const rows = await prisma.mcpCallLog.findMany({ where: { connectionId: conn } }); const made = rows.find((r) => r.tool === 'create_lead' && r.status === 'success')!; expect(made).toMatchObject({ userId: a.id, orgId: a.org, clientName: 'Claude', action: 'create' }); expect(made.refs).toMatchObject({ lead: [own.lead_id] });
    expect(JSON.stringify(rows, (_, v) => (typeof v === 'bigint' ? String(v) : v))).not.toMatch(/@x\.test|"Ada|Ada O|Bright|Website|rvx_mcp/);
    expect(await prisma.orgAuditLog.findFirst({ where: { orgId: a.org, action: 'crm.lead.created', targetId: own.lead_id } })).toMatchObject({ actorId: a.id, actorLabel: 'via Claude' });
  });
  it('too many calls are refused, with how long to wait', async () => {
    who.id = b.id; const c = await connect([b.org], ['crm:read']); who.id = a.id; let r; for (let i = 0; i < 13; i++) r = (await Promise.all(Array.from({ length: 10 }, () => call(c.access, 'list_organizations')))).pop(); expect(r.category).toBe('rate_limited'); expect(r.text).toMatch(/Wait \d+ seconds/);
  });
});
