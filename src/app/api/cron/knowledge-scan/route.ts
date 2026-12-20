import { NextRequest, NextResponse } from 'next/server';
import { guardCron } from '@/lib/cron';
import { runTick } from '@/lib/knowledge/discovery/scheduler';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Website knowledge scanner. Queues the scans that are due (daily by default) and works through queued scans for about 50 seconds.
 * A scan that does not finish carries on at the next call, so a scheduler that calls this more often than once a day (every 10 minutes
 * works well) finishes big websites sooner. Safe to call at any frequency and from several places at once: jobs are leased.
 */
export async function GET(req: NextRequest) {
  if (!guardCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const r = await runTick({ budgetMs: Number(process.env.KNOWLEDGE_SCAN_BUDGET_MS) || undefined });
  return NextResponse.json({ queued: r.queued, ran: r.ran.length, continued: r.ran.filter((x) => x.state === 'continued').length, failed: r.ran.filter((x) => x.state === 'failed').length, errors: r.errors.length });
}
