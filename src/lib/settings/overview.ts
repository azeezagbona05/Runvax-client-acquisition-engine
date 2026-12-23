import { prisma } from '@/lib/prisma';
import { DEFAULT_WINDOW } from '@/lib/automation';

/**
 * Read-only summaries for the AI and Outreach settings pages. Both describe what is ACTUALLY in force for one organization today.
 * Nothing here stores a new setting: the controls live where they act (each agent, each campaign, Integrations), and these pages say so.
 * Only counts and labels leave this file: never secrets, agent config bodies, message text or contact details.
 */
const str = (v: unknown, max = 60) => (typeof v === 'string' ? v.slice(0, max) : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export async function aiOverview(orgId: string) {
  const rows = await prisma.customAgent.findMany({ where: { orgId }, select: { id: true, name: true, kind: true, status: true, config: true, lastRunAt: true, nextRunAt: true }, orderBy: { createdAt: 'desc' }, take: 100 });
  const agents = rows.map((r) => {
    const c = obj(r.config);
    const isVis = r.kind === 'visibility';
    return {
      id: r.id, name: r.name, kind: r.kind, status: r.status, lastRunAt: r.lastRunAt?.toISOString() ?? null, nextRunAt: r.nextRunAt?.toISOString() ?? null,
      tone: str(c.tone),
      ...(isVis ? { publishMode: str(c.publishMode) ?? (c.approval === 'auto' ? 'autopilot' : 'manual'), autopilotPaused: c.autopilotPaused === true, weeklyCap: typeof c.weeklyCap === 'number' ? c.weeklyCap : null } : {}),
    };
  });
  const autopilot = agents.filter((a) => a.kind === 'visibility' && a.publishMode === 'autopilot' && a.status === 'active' && !a.autopilotPaused).length;
  return {
    agents,
    totals: { agents: agents.length, active: agents.filter((a) => a.status === 'active').length, autopilot, awaitingApproval: await prisma.customAgentPost.count({ where: { agent: { orgId }, status: 'draft' } }).catch(() => 0) },
  };
}

export async function outreachOverview(orgId: string) {
  const integrations = await prisma.orgIntegration.findMany({ where: { orgId, provider: { in: ['mailbox', 'wa'] } }, select: { provider: true, status: true, updatedAt: true, lastCheckedAt: true } });
  const by = (p: string) => { const r = integrations.find((i) => i.provider === p); return { state: !r ? 'not_connected' : r.status === 'connected' ? 'connected' : 'error', checkedAt: r?.lastCheckedAt?.toISOString() ?? null }; };
  const [byStatus, bySender, unsubscribed, replied] = await Promise.all([
    prisma.outreachCampaign.groupBy({ by: ['status'], where: { orgId }, _count: { _all: true } }),
    prisma.outreachCampaign.groupBy({ by: ['senderKind'], where: { orgId, status: { in: ['running', 'paused', 'draft'] } }, _count: { _all: true } }),
    prisma.outreachLead.count({ where: { orgId, unsubscribedAt: { not: null } } }),
    prisma.outreachLead.count({ where: { orgId, repliedAt: { not: null } } }),
  ]);
  const n = (rows: Array<{ _count: { _all: number } } & Record<string, unknown>>, key: string, v: string) => rows.find((r) => r[key] === v)?._count._all ?? 0;
  return {
    mailbox: by('mailbox'), whatsapp: by('wa'),
    campaigns: { running: n(byStatus, 'status', 'running'), paused: n(byStatus, 'status', 'paused'), draft: n(byStatus, 'status', 'draft'), completed: n(byStatus, 'status', 'completed'), sendingFromShared: n(bySender, 'senderKind', 'org'), sendingFromPersonal: n(bySender, 'senderKind', 'personal') },
    people: { unsubscribed, replied },
    defaults: { windowStart: DEFAULT_WINDOW.windowStart, windowEnd: DEFAULT_WINDOW.windowEnd, weekdaysOnly: DEFAULT_WINDOW.weekdaysOnly, timezone: DEFAULT_WINDOW.timezone },
  };
}
