import { NextRequest, NextResponse } from 'next/server';
import { guardCron } from '@/lib/cron';
import { tick } from '@/lib/prospecting/enrichJobs';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Works through queued list-enrichment jobs (the page also drives its own job while it is open). Jobs are leased, so it is safe to call at any frequency. */
export async function GET(req: NextRequest) {
  if (!guardCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const t0 = Date.now();
  const ran: string[] = [];
  while (Date.now() - t0 < 40_000) {
    const r = await tick({ budgetMs: 40_000 - (Date.now() - t0) });
    if (!r.ran) break;
    ran.push(`${r.jobId}:${r.state}`);
  }
  return NextResponse.json({ ran: ran.length, jobs: ran });
}
