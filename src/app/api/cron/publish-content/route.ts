import { NextRequest, NextResponse } from 'next/server';
import { guardCron } from '@/lib/cron';
import { runContentTick } from '@/lib/content/schedule';
import { recoverStuck } from '@/lib/content/engine';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * The whole run is held to 25 seconds, because the external scheduler (cron-job.org) gives up on a request after about 30.
 * It publishes scheduled articles whose time has come, runs the autopilot sweep and delivers due webhooks, and it never starts a
 * delivery that could not finish inside the budget. It does NOT write articles: writing is one AI call that can take longer than
 * the whole budget, so waiting article jobs are worked by /api/cron/run-agents (which has minutes) and by "run now" in Content Studio.
 * Idempotent and safe to call as often as you like.
 */
const PUBLISH_BUDGET_MS = 25_000; // not exported: a Next.js route file may only export its handlers and config

export async function GET(req: NextRequest) {
  if (!guardCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const tick = await runContentTick(new Date(), { budgetMs: PUBLISH_BUDGET_MS });
  await recoverStuck().catch(() => 0);
  return NextResponse.json(tick);
}
