import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { guardCron } from '@/lib/cron';
import { runVisibilityAgent } from '@/lib/agents/run';
import { runContentTick } from '@/lib/content/schedule';
import { drain, planAudit, planRun, recoverStuck } from '@/lib/content/engine';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Daily tick: every ACTIVE visibility agent whose next run is due writes its articles. Paid plans (and trials) only, suspended users never.
export async function GET(req: NextRequest) {
  if (!guardCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const content = await runContentTick().catch((e) => { console.error('[run-agents] content tick', e instanceof Error ? e.message : e); return null; });
  const due = await prisma.customAgent.findMany({ where: { kind: 'visibility', status: 'active', nextRunAt: { lte: new Date() }, user: { isSuspended: false, plan: { in: ['pro', 'agency'] } } }, include: { user: { select: { id: true, plan: true } } }, orderBy: { nextRunAt: 'asc' }, take: 10 });
  let written = 0, failed = 0;
  for (const a of due) {
    try { written += (await runVisibilityAgent(a, a.user)).created.length; await planAudit(a).catch((e) => console.error('[run-agents] audit', a.id, e instanceof Error ? e.message : e)); await planRun(a).catch((e) => console.error('[run-agents] plan', a.id, e instanceof Error ? e.message : e)); } catch (e) { failed++; console.error('[run-agents]', a.id, e instanceof Error ? e.message : e); }
  }
  // Article writing runs here, in the background, with the time left: never inside a page request.
  await recoverStuck().catch(() => 0);
  const jobs = await drain({ budgetMs: 200_000 }).catch(() => null);
  return NextResponse.json({ agents: due.length, written, failed, content, jobs });
}
