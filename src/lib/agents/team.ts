/**
 * The AI Workforce view: every agent of the selected workspace seen as an employee. It only READS what the existing agents already
 * record (articles, reviews, conversations, audits, campaign log); it runs nothing and stores nothing.
 */
import type { CustomAgent } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { autoFollowUpsOn } from '@/lib/automation';
import { entitled } from '@/lib/content/context';
import type { OwnerScope } from '@/lib/org/scope';
import { WORKFORCE } from '@/lib/workforce';
import { agentLabel, sanitizeConfig, type AgentKind, type AssistantConfig, type VisibilityConfig } from './kinds';
import { SKILLS } from './skills';

export type TaskState = 'completed' | 'running' | 'failed' | 'approval';
export interface Task { id: string; employeeId: string; title: string; detail: string; state: TaskState; at: string; href: string | null; outcome?: Outcome }
export type Outcome = 'lead' | 'conversation' | 'article';
export interface Duty { id: string; employeeId: string; what: string; when: string; next: string | null; on: boolean; href: string }
export interface Employee {
  id: string; kind: AgentKind | 'campaign'; name: string; role: string; href: string; status: 'Working' | 'Paused' | 'Being set up' | 'Idle';
  responsibilities: string[]; schedule: string; last: { title: string; at: string } | null; performance: Array<{ label: string; value: number }>;
}
export interface Team {
  days: number; employees: Employee[]; tasks: Task[]; duties: Duty[];
  totals: { employees: number; builtIn: number; active: number; completed: number; running: number; attention: number; approval: number };
  outcomes: { leads: number; conversations: number; articles: number; replies: number };
  /** True when a source had more rows than are read at once, so the counts are a floor. */
  capped: boolean;
}

const APP = '/client-acquisition';
const CAP = 500;
const BASE: Record<AgentKind, string> = { visibility: `${APP}/visibility`, assistant: `${APP}/receptionist` };
const EVERY = { daily: 'Every day', weekly: 'Every week', biweekly: 'Every two weeks', monthly: 'Every month' } as const;
const campaignId = (id: string) => `campaign:${id}`;

/** Newest first; only completed work inside the window, but everything still open however old. */
export function sortTasks(tasks: Task[], since: Date): Task[] {
  return tasks.filter((t) => t.state !== 'completed' || new Date(t.at) >= since).sort((a, b) => b.at.localeCompare(a.at));
}

export function totalsOf(employees: Employee[], tasks: Task[]): Team['totals'] {
  const n = (s: TaskState) => tasks.filter((t) => t.state === s).length;
  const mine = employees.filter((e) => e.kind !== 'campaign');
  return { employees: mine.length, builtIn: employees.length - mine.length, active: mine.filter((e) => e.status === 'Working').length, completed: n('completed'), running: n('running'), attention: n('failed'), approval: n('approval') };
}

export function responsibilitiesOf(kind: AgentKind, raw: unknown): string[] {
  if (kind === 'assistant') return (sanitizeConfig(kind, raw) as AssistantConfig).skills.map((s) => SKILLS[s]?.label ?? s);
  const c = sanitizeConfig(kind, raw) as VisibilityConfig;
  return ['Review your website so buyers can find you', 'Find topics and draft articles', c.publishMode === 'autopilot' ? 'Publish articles that pass quality checks' : 'Publish articles after you approve them'];
}

/** What one agent does by itself, in plain words. `paid` mirrors the scheduled job, which only runs for paid plans. */
export function agentDuties(a: Pick<CustomAgent, 'id' | 'kind' | 'status' | 'config' | 'nextRunAt'>, paid: boolean): Duty[] {
  const kind = a.kind as AgentKind; const href = `${BASE[kind]}/agents/${a.id}?tab=settings`; const active = a.status === 'active';
  if (kind === 'assistant') return [{ id: `${a.id}:answer`, employeeId: a.id, what: 'Answers visitors and collects their details', when: active ? 'Any time a visitor writes' : 'When switched on', next: null, on: active, href }];
  const c = sanitizeConfig('visibility', a.config) as VisibilityConfig;
  const on = active && paid; const next = on ? a.nextRunAt?.toISOString() ?? null : null;
  const when = !active ? 'When switched on' : !paid ? 'Needs a Professional plan to run by itself' : EVERY[c.cadence];
  const duties: Duty[] = [
    { id: `${a.id}:review`, employeeId: a.id, what: 'Reviews your website for search visibility', when, next, on, href },
    { id: `${a.id}:write`, employeeId: a.id, what: `Drafts up to ${c.postsPerRun} article${c.postsPerRun === 1 ? '' : 's'} each time`, when, next, on, href },
  ];
  if (c.publishMode === 'autopilot') duties.push({ id: `${a.id}:publish`, employeeId: a.id, what: `Publishes checked articles, up to ${c.weeklyCap} a week`, when: c.autopilotPaused ? 'Paused by you' : on ? 'Every day, when one is ready' : when, next: null, on: on && !c.autopilotPaused, href });
  return duties;
}

export async function loadTeam(sc: OwnerScope, userId: string, days = 30, now = new Date()): Promise<Team> {
  const since = new Date(now.getTime() - days * 86_400_000);
  const where = sc.agentWhere;
  const [agents, user] = await Promise.all([
    prisma.customAgent.findMany({ where, orderBy: { createdAt: 'asc' }, take: 50 }),
    prisma.user.findUnique({ where: { id: userId }, select: { plan: true, isSuspended: true } }),
  ]);
  const paid = !!user && entitled(user);
  const ids = agents.map((a) => a.id);
  const byId = new Map(agents.map((a) => [a.id, a]));
  const agentHref = (id: string, tab = 'work') => `${BASE[byId.get(id)!.kind as AgentKind]}/agents/${id}?tab=${tab}`;
  const vis = agents.find((a) => a.kind === 'visibility');
  const tasks: Task[] = []; const duties: Duty[] = agents.flatMap((a) => agentDuties(a, paid));
  const push = (t: Omit<Task, 'at'> & { at: Date }) => tasks.push({ ...t, at: t.at.toISOString() });
  // Campaign rows with no campaign belong to the account: never shown inside a business organization.
  const accountRows = 'OR' in where || 'userId' in where;

  const [posts, blogs, chats, audits, jobs, failures, sources, logs, replies, campaigns] = await Promise.all([
    prisma.customAgentPost.findMany({ where: { agentId: { in: ids }, status: { not: 'rejected' }, OR: [{ createdAt: { gte: since } }, { publishedAt: { gte: since } }, { status: 'draft' }] }, orderBy: { createdAt: 'desc' }, take: CAP, select: { id: true, agentId: true, title: true, status: true, createdAt: true, publishedAt: true, pushed: true } }),
    // Articles copied from the older table are already counted above.
    prisma.blogPost.findMany({ where: { agentId: { in: ids }, legacyPostId: null, status: { not: 'archived' }, OR: [{ updatedAt: { gte: since } }, { status: { in: ['generating', 'researching', 'failed', 'draft', 'in_review'] } }] }, orderBy: { updatedAt: 'desc' }, take: CAP, select: { id: true, agentId: true, title: true, status: true, updatedAt: true, scheduledFor: true } }),
    prisma.customAgentChat.findMany({ where: { agentId: { in: ids }, OR: [{ updatedAt: { gte: since } }, { status: 'handoff' }] }, orderBy: { updatedAt: 'desc' }, take: CAP, select: { id: true, agentId: true, status: true, channel: true, visitor: true, updatedAt: true } }),
    vis && sc.orgId ? prisma.seoAudit.findMany({ where: { orgId: sc.orgId, startedAt: { gte: since } }, orderBy: { startedAt: 'desc' }, take: 20, select: { id: true, siteUrl: true, status: true, score: true, startedAt: true, finishedAt: true } }) : [],
    vis && sc.orgId ? prisma.contentJob.findMany({ where: { orgId: sc.orgId, type: 'discover', status: { in: ['running', 'failed'] }, updatedAt: { gte: since } }, orderBy: { updatedAt: 'desc' }, take: 5, select: { id: true, status: true, updatedAt: true } }) : [],
    sc.orgId && ids.length ? prisma.orgAuditLog.findMany({ where: { orgId: sc.orgId, action: 'agent.task.failed', actorId: { in: ids }, at: { gte: since } }, orderBy: { at: 'desc' }, take: 50, select: { id: true, actorId: true, at: true } }) : [],
    prisma.knowledgeSource.findMany({ where, select: { id: true, name: true, status: true, updatedAt: true, nextScanAt: true }, take: 100 }),
    prisma.campaignLog.findMany({ where: { OR: [{ campaign: where }, ...(accountRows ? [{ campaignId: null, userId }] : [])], createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: CAP, select: { id: true, agent: true, action: true, detail: true, createdAt: true, campaignId: true } }),
    prisma.campaignReply.findMany({ where: { campaign: where, receivedAt: { gte: since } }, orderBy: { receivedAt: 'desc' }, take: CAP, select: { id: true, campaignId: true, fromEmail: true, suggestion: true, respondedAt: true, receivedAt: true } }),
    prisma.outreachCampaign.findMany({ where: { ...where, status: { in: ['running', 'completed'] }, startedAt: { not: null } }, select: { id: true, name: true, status: true, dailyCap: true, automation: true }, take: 50 }),
  ]);

  for (const p of posts) {
    const base = { employeeId: p.agentId, detail: p.title, href: agentHref(p.agentId) };
    if (p.status === 'report') push({ ...base, id: `post:${p.id}`, title: 'Reviewed your website', state: 'completed', at: p.createdAt });
    else if (p.status === 'draft') push({ ...base, id: `post:${p.id}`, title: 'Article waiting for your approval', state: 'approval', at: p.createdAt });
    else push({ ...base, id: `post:${p.id}`, title: 'Published an article', state: 'completed', at: p.publishedAt ?? p.createdAt, outcome: 'article' });
    const failed = Array.isArray(p.pushed) ? (p.pushed as Array<{ ok?: boolean; dest?: string }>).filter((x) => x && x.ok === false) : [];
    if (failed.length) push({ id: `push:${p.id}`, employeeId: p.agentId, title: `Could not send an article to ${failed.map((x) => x.dest).filter(Boolean).join(', ') || 'your website'}`, detail: p.title, state: 'failed', at: p.publishedAt ?? p.createdAt, href: agentHref(p.agentId, 'settings') });
  }
  const studio = `${APP}/visibility/studio`;
  for (const b of blogs) {
    const [title, state]: [string, TaskState] = b.status === 'generating' || b.status === 'researching' ? ['Writing an article', 'running']
      : b.status === 'failed' ? ['Could not finish an article', 'failed']
      : b.status === 'draft' || b.status === 'in_review' ? ['Article waiting for your approval', 'approval']
      : b.status === 'published' ? ['Published an article', 'completed']
      : b.status === 'scheduled' ? ['Scheduled an article', 'completed'] : ['Article approved', 'completed'];
    push({ id: `blog:${b.id}`, employeeId: b.agentId!, title, detail: b.title, state, at: b.updatedAt, href: studio, ...(b.status === 'published' ? { outcome: 'article' as const } : {}) });
    if (b.status === 'scheduled' && b.scheduledFor) duties.push({ id: `blog:${b.id}`, employeeId: b.agentId!, what: `Publishes “${b.title}”`, when: 'Once, on the date you chose', next: b.scheduledFor.toISOString(), on: true, href: studio });
  }
  for (const c of chats) {
    const v = (c.visitor ?? {}) as { name?: string; company?: string };
    const detail = [v.name, v.company].filter(Boolean).join(' · ') || (c.channel === 'telegram' ? 'Telegram visitor' : 'Website visitor');
    const [title, state]: [string, TaskState] = c.status === 'handoff' ? ['A visitor is waiting for a person', 'approval'] : c.status === 'lead' ? ['Captured a lead', 'completed'] : ['Answered a visitor', 'completed'];
    push({ id: `chat:${c.id}`, employeeId: c.agentId, title, detail, state, at: c.updatedAt, href: agentHref(c.agentId), outcome: c.status === 'lead' || c.status === 'handoff' ? 'lead' : 'conversation' });
  }
  for (const a of audits) push({ id: `audit:${a.id}`, employeeId: vis!.id, title: a.status === 'done' ? 'Checked your website for search problems' : a.status === 'running' ? 'Checking your website' : 'Website check failed', detail: a.score != null ? `${a.siteUrl} · score ${a.score}/100` : a.siteUrl, state: a.status === 'done' ? 'completed' : a.status === 'running' ? 'running' : 'failed', at: a.finishedAt ?? a.startedAt, href: `${APP}/visibility/performance` });
  for (const j of jobs) push({ id: `job:${j.id}`, employeeId: vis!.id, title: j.status === 'running' ? 'Looking for article topics' : 'Could not find article topics', detail: '', state: j.status === 'running' ? 'running' : 'failed', at: j.updatedAt, href: studio });
  for (const f of failures) {
    const a = byId.get(f.actorId!)!;
    // A later successful run means there is nothing left to fix.
    if (a.lastRunAt && a.lastRunAt > f.at) continue;
    push({ id: `fail:${f.id}`, employeeId: a.id, title: 'A scheduled run did not finish', detail: 'It will be tried again. Check the settings if this keeps happening.', state: 'failed', at: f.at, href: agentHref(a.id, 'settings') });
  }
  for (const a of agents.filter((x) => x.kind === 'assistant')) {
    const used = new Set((sanitizeConfig('assistant', a.config) as AssistantConfig).knowledgeIds);
    for (const s of sources.filter((x) => used.has(x.id))) {
      if (s.status === 'error') push({ id: `src:${a.id}:${s.id}`, employeeId: a.id, title: 'Could not read a knowledge source', detail: s.name, state: 'failed', at: s.updatedAt, href: `${APP}/receptionist/knowledge` });
      if (s.nextScanAt) duties.push({ id: `scan:${a.id}:${s.id}`, employeeId: a.id, what: `Re-reads ${s.name}`, when: 'On a regular schedule', next: s.nextScanAt.toISOString(), on: true, href: `${APP}/receptionist/knowledge` });
    }
  }
  for (const l of logs) push({ id: `log:${l.id}`, employeeId: campaignId(l.agent), title: l.action, detail: l.detail ?? '', state: /fail|could not|error/i.test(l.action) ? 'failed' : 'completed', at: l.createdAt, href: l.campaignId ? `${APP}/campaigns/${l.campaignId}` : null });
  for (const r of replies.filter((x) => x.suggestion && !x.respondedAt)) push({ id: `reply:${r.id}`, employeeId: campaignId('reply'), title: 'Suggested reply waiting for you', detail: r.fromEmail, state: 'approval', at: r.receivedAt, href: `${APP}/campaigns/${r.campaignId}` });

  for (const c of campaigns) {
    const href = `${APP}/campaigns/${c.id}`;
    if (c.status === 'running') duties.push({ id: `send:${c.id}`, employeeId: campaignId('outreach'), what: `Sends “${c.name}”, up to ${c.dailyCap} a day`, when: 'Every day, inside your sending hours', next: null, on: paid, href });
    const auto = autoFollowUpsOn(c.automation);
    if (auto || c.status === 'running') duties.push({ id: `follow:${c.id}`, employeeId: campaignId('followup'), what: `Follows up “${c.name}”`, when: auto ? 'Every day, when a follow-up is due' : 'Waits for your click', next: null, on: auto && paid, href });
  }
  if (campaigns.length) duties.push({ id: 'replies', employeeId: campaignId('reply'), what: 'Checks your mailbox for replies', when: 'Every day', next: null, on: true, href: `${APP}/inbox` });

  const all = sortTasks(tasks, since);
  const mine = (id: string) => all.filter((t) => t.employeeId === id);
  const lastOf = (id: string) => { const t = mine(id).find((x) => x.state === 'completed'); return t ? { title: t.title, at: t.at } : null; };
  const count = (id: string, f: (t: Task) => boolean) => mine(id).filter(f).length;

  const employees: Employee[] = [
    ...agents.map((a): Employee => {
      const kind = a.kind as AgentKind; const own = duties.filter((d) => d.employeeId === a.id && d.on);
      return {
        id: a.id, kind, name: a.name, role: agentLabel(kind, sanitizeConfig(kind, a.config)), href: agentHref(a.id),
        status: a.status === 'active' ? 'Working' : a.status === 'paused' ? 'Paused' : 'Being set up',
        responsibilities: responsibilitiesOf(kind, a.config), schedule: own[0]?.when ?? 'Nothing scheduled', last: lastOf(a.id),
        performance: kind === 'assistant'
          ? [{ label: 'Conversations', value: count(a.id, (t) => !!t.outcome) }, { label: 'Leads', value: count(a.id, (t) => t.outcome === 'lead') }]
          : [{ label: 'Tasks done', value: count(a.id, (t) => t.state === 'completed') }, { label: 'Articles published', value: count(a.id, (t) => t.outcome === 'article') }],
      };
    }),
    ...WORKFORCE.map((w): Employee => {
      const id = campaignId(w.id); const last = lastOf(id); const own = duties.filter((d) => d.employeeId === id && d.on);
      return {
        id, kind: 'campaign', name: w.name, role: w.role, href: `${APP}/campaign-agents`,
        status: own.length || (last && now.getTime() - new Date(last.at).getTime() < 86_400_000) ? 'Working' : 'Idle',
        responsibilities: [w.does], schedule: own[0]?.when ?? 'When a campaign needs it', last, performance: [{ label: 'Tasks done', value: count(id, (t) => t.state === 'completed') }],
      };
    }),
  ];

  const inWindow = (o: Outcome[]) => all.filter((t) => t.outcome && o.includes(t.outcome) && new Date(t.at) >= since).length;
  return {
    days, employees, tasks: all, duties, totals: totalsOf(employees, all),
    outcomes: { leads: inWindow(['lead']), conversations: inWindow(['lead', 'conversation']), articles: inWindow(['article']), replies: replies.length },
    capped: [posts, blogs, chats, logs, replies].some((r) => r.length >= CAP),
  };
}
