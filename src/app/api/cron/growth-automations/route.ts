import { NextRequest, NextResponse } from 'next/server';
import { guardCron } from '@/lib/cron';
import { runDue } from '@/lib/growth/automations';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Call once a day (cron-job.org, with the CRON_SECRET bearer header). Runs at most one switched-on automation that is due.
export async function GET(req: NextRequest) {
  if (!guardCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const run = await runDue();
    return NextResponse.json(run ? { ran: run.automation, status: run.status, summary: run.summary } : { ran: null });
  } catch (e) {
    console.error('[/api/cron/growth-automations]', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'The automations could not run.' }, { status: 500 });
  }
}
