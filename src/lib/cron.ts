import { NextRequest } from 'next/server';

/**
 * True when the request carries the Vercel Cron bearer secret. If CRON_SECRET is not configured
 * nothing is authorised (comparing against "Bearer undefined" would let anyone in).
 *
 * An authorised call also records when the job last ran, which /api/health reports.
 */
export function guardCron(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const authHeader = req.headers.get('authorization');
  if (authHeader !== `Bearer ${secret}`) return false;
  void recordJobRun(req);
  return true;
}

async function recordJobRun(req: NextRequest): Promise<void> {
  try {
    const name = new URL(req.url).pathname.replace(/^\/api\/cron\//, '').slice(0, 80);
    const { prisma } = await import('@/lib/prisma');
    const lastRunAt = new Date();
    await prisma.jobRun.upsert({ where: { name }, create: { name, lastRunAt }, update: { lastRunAt } });
  } catch { /* the job matters more than the record of it */ }
}
