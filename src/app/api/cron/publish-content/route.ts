import { NextRequest, NextResponse } from 'next/server';
import { guardCron } from '@/lib/cron';
import { runContentTick } from '@/lib/content/schedule';
import { drain, recoverStuck } from '@/lib/content/engine';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Also works through waiting article-writing jobs. Publishes scheduled articles whose time has come, and (autopilot organizations only) one quality-passed article each within their weekly limit.
// Idempotent and safe to call as often as you like, from the daily cron or an external scheduler.
export async function GET(req: NextRequest) {
  if (!guardCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const tick = await runContentTick();
  await recoverStuck().catch(() => 0);
  return NextResponse.json({ ...tick, jobs: await drain({ budgetMs: 40_000 }).catch(() => null) });
}
