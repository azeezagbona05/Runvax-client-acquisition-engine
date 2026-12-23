import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { guardCron } from '@/lib/cron';
import { runVisibilityAgent } from '@/lib/agents/run';
import { recordAgentAudit } from '@/lib/audit/service';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Daily tick: every ACTIVE visibility agent whose next run is due writes its articles. Paid plans (and trials) only, suspended users never.
export async function GET(req: NextRequest) {
  if (!guardCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const due = await prisma.customAgent.findMany({ where: { kind: 'visibility', status: 'active', nextRunAt: { lte: new Date() }, user: { isSuspended: false, plan: { in: ['pro', 'agency'] } } }, include: { user: { select: { id: true, plan: true } } }, orderBy: { nextRunAt: 'asc' }, take: 10 });
  let written = 0, failed = 0;
  for (const a of due) {
    const bucket = new Date().toISOString().slice(0, 13); // one event per agent per hour even if the cron fires twice
    try { const out = await runVisibilityAgent(a, a.user); written += out.created.length; await recordAgentAudit(prisma, a, { action: 'agent.task.completed', targetType: 'agent', targetId: a.id, targetName: a.name, description: `Wrote ${out.created.length} article${out.created.length === 1 ? '' : 's'}`, meta: { articles: out.created.length }, run: { id: `run:${a.id}:${bucket}`, initiated: 'automated', approval: 'not_required' }, dedupeKey: `agentrun:${a.id}:${bucket}` });  } catch (e) { failed++; await recordAgentAudit(prisma, a, { action: 'agent.task.failed', outcome: 'failure', targetType: 'agent', targetId: a.id, targetName: a.name, meta: { error: e instanceof Error ? e.message.slice(0, 160) : 'failed' }, run: { initiated: 'automated' }, dedupeKey: `agentfail:${a.id}:${bucket}` }); console.error('[run-agents]', a.id, e instanceof Error ? e.message : e); }
  }
  return NextResponse.json({ agents: due.length, written, failed });
}
