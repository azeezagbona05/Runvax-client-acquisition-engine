import { NextRequest, NextResponse } from 'next/server';
import { limitReached } from '@/lib/business/entitlements';
import { getSiteSettings, AGENTS_PAUSED_MESSAGE } from '@/lib/siteSettings';
import { prisma } from '@/lib/prisma';
import { auditUser } from '@/lib/audit/route';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { AGENT_KINDS, agentLabel, kindFilter, isKind, sanitizeConfig } from '@/lib/agents/kinds';
import { MAX_AGENTS, presentAgent } from '@/lib/agents/present';
import { newPublicKey, newSecret, sealSecrets } from '@/lib/agents/store';

export const dynamic = 'force-dynamic';

/** GET ?kind=visibility|assistant: the selected workspace's agents, with real activity figures. POST { kind, name, config }: save a new agent as a draft (switch it on from its page). */
export async function GET(req: NextRequest) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  const sc = await u.scope();
  const rows = await prisma.customAgent.findMany({ where: { ...sc.agentWhere, ...kindFilter(req) }, orderBy: { createdAt: 'desc' }, take: 50 });
  const ids = rows.map((a) => a.id);
  const drafts = await prisma.customAgentPost.groupBy({ by: ['agentId', 'status'], where: { agentId: { in: ids } }, _count: true });
  const chats = await prisma.customAgentChat.groupBy({ by: ['agentId', 'status'], where: { agentId: { in: ids } }, _count: true });
  const seen = await prisma.customAgentChat.groupBy({ by: ['agentId'], where: { agentId: { in: ids } }, _max: { updatedAt: true } });
  const wrote = await prisma.customAgentPost.groupBy({ by: ['agentId'], where: { agentId: { in: ids } }, _max: { createdAt: true, publishedAt: true } });
  const reports = await prisma.customAgentPost.findMany({ where: { agentId: { in: ids }, status: 'report' }, orderBy: { createdAt: 'desc' }, distinct: ['agentId'], select: { agentId: true, summary: true } });
  /** The latest thing the agent actually did: a run, a chat or an article. Null when it has done nothing. */
  const lastActivity = (a: (typeof rows)[number]) => {
    const w = wrote.find((x) => x.agentId === a.id)?._max;
    const times = [a.lastRunAt, seen.find((x) => x.agentId === a.id)?._max.updatedAt, w?.createdAt, w?.publishedAt].filter((t): t is Date => !!t).map((t) => t.getTime());
    return times.length ? new Date(Math.max(...times)).toISOString() : null;
  };
  const score = (id: string) => { const m = reports.find((r) => r.agentId === id)?.summary.match(/Score (\d+)\/100/); return m ? Number(m[1]) : null; };
  const n = (rows_: typeof drafts, id: string, st?: string) => rows_.filter((r) => r.agentId === id && (!st || r.status === st)).reduce((a, r) => a + r._count, 0);
  return NextResponse.json({ agents: rows.map((a) => ({ lastActivityAt: lastActivity(a), score: score(a.id), ...presentAgent(a, { posts: n(drafts, a.id, 'published'), drafts: n(drafts, a.id, 'draft'), chats: n(chats as typeof drafts, a.id), leads: n(chats as typeof drafts, a.id, 'lead') + n(chats as typeof drafts, a.id, 'handoff'), handoffs: n(chats as typeof drafts, a.id, 'handoff'), reviews: n(drafts, a.id, 'report') }) })), kinds: AGENT_KINDS });
}

export async function POST(req: NextRequest) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  if (!(await getSiteSettings()).agentBuilderOpen) return NextResponse.json({ error: AGENTS_PAUSED_MESSAGE, code: 'AGENTS_PAUSED' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { kind?: unknown; name?: unknown; config?: unknown };
  if (!isKind(body.kind)) return NextResponse.json({ error: 'Choose what kind of agent to build.' }, { status: 400 });
  const sc = await u.scope();
  if (sc.agentReadOnly) return NextResponse.json({ error: 'Viewers can look at agents but not change them.' }, { status: 403 });
  if ((await prisma.customAgent.count({ where: sc.where })) >= MAX_AGENTS) return NextResponse.json({ error: `You can have up to ${MAX_AGENTS} agents. Delete one to add another.` }, { status: 400 });
  const full = await limitReached(sc.create.orgId, 'agents');
  if (full) return NextResponse.json({ error: full, code: 'PLAN_LIMIT' }, { status: 402 });
  const config = sanitizeConfig(body.kind, body.config);
  const name = (typeof body.name === 'string' ? body.name.trim() : '').slice(0, 120) || agentLabel(body.kind, config);
  const agent = await prisma.customAgent.create({ data: { ...sc.create, kind: body.kind, name, status: 'draft', publicKey: newPublicKey(), config: config as unknown as object, secret: sealSecrets({ webhookSecret: newSecret() }) } });
  await auditUser(req, u, { action: 'agent.created', targetType: 'agent', targetId: agent.id, targetName: agent.name, meta: { kind: body.kind } });
  return NextResponse.json({ agent: presentAgent(agent) }, { status: 201 });
}
