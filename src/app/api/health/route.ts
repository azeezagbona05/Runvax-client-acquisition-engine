import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { jobHealth, needsLook } from '@/lib/jobWatch';

export const dynamic = 'force-dynamic';

/**
 * For an uptime monitor: 200 while the app can reach its database, 503 when it can't.
 * With the cron bearer secret it also lists the scheduled jobs and returns 503 if one has stopped or runs too rarely.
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
  const jobs = await jobHealth().catch(() => []);
  const stale = jobs.filter(needsLook).map((j) => j.name);
  return NextResponse.json({ ok: stale.length === 0, database: true, stale, jobs }, { status: stale.length ? 503 : 200, headers });
}
