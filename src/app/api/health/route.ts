import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

/** Jobs that must run at least daily. Anything older than this has stopped. */
const STALE_MS = 48 * 3_600_000;

/**
 * For an uptime monitor: 200 while the app can reach its database, 503 when it can't.
 * With the cron bearer secret it also lists the scheduled jobs and returns 503 if one has gone quiet.
 */
export async function GET(req: NextRequest) {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    return NextResponse.json({ ok: false, database: false }, { status: 503, headers });
  }
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ ok: true }, { headers });
  const jobs = await prisma.jobRun.findMany({ orderBy: { name: 'asc' } }).catch(() => []);
  const stale = jobs.filter((j) => Date.now() - j.lastRunAt.getTime() > STALE_MS).map((j) => j.name);
  return NextResponse.json({ ok: stale.length === 0, database: true, stale, jobs }, { status: stale.length ? 503 : 200, headers });
}
