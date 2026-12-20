import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { prisma } from '@/lib/prisma';
import { analyticsByChannel, analyticsMissing, clearTokenCache, searchConsoleMissing, searchQuery, serviceAccount } from '@/lib/growth/google';
import { rateLimit } from '@/lib/rateLimiter';

export const dynamic = 'force-dynamic';

type State = 'connected' | 'configured' | 'not_configured' | 'error';
interface Connection { id: string; name: string; state: State; detail: string; missing: string[] }

/** What is set up. With ?test=1, each Google connection is proved by a real API call. */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const test = req.nextUrl.searchParams.get('test') === '1';
  if (test && !rateLimit(`growth-test:${admin.email}`, { maxRequests: 10, windowMs: 60_000 }).ok) {
    return NextResponse.json({ error: 'Too many tests. Wait a minute.' }, { status: 429 });
  }
  if (test) clearTokenCache();
  const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);

  async function google(id: string, name: string, missing: string[], probe: () => Promise<unknown>): Promise<Connection> {
    if (missing.length) return { id, name, state: 'not_configured', detail: 'Not set up yet.', missing };
    if (!test) return { id, name, state: 'configured', detail: 'Settings are present. Press Test to check access.', missing };
    try {
      await probe();
      return { id, name, state: 'connected', detail: 'Google answered.', missing };
    } catch (e) {
      return { id, name, state: 'error', detail: e instanceof Error ? e.message : 'Failed', missing };
    }
  }

  const tracking: Connection = await (async () => {
    const base = { id: 'tracking', name: 'RUNVAX visitor tracking', missing: [] as string[] };
    if (process.env.GROWTH_TRACKING === 'off') return { ...base, state: 'not_configured' as const, detail: 'Switched off by GROWTH_TRACKING=off.' };
    try {
      const last = await prisma.growthVisit.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
      return last
        ? { ...base, state: 'connected' as const, detail: `Last page view recorded ${last.createdAt.toISOString().replace('T', ' ').slice(0, 16)} UTC.` }
        : { ...base, state: 'configured' as const, detail: 'Ready. No page view has been recorded yet.' };
    } catch {
      return { ...base, state: 'error' as const, detail: 'The growth tables are not in this database yet (migration 23).' };
    }
  })();

  const connections: Connection[] = [
    tracking,
    await google('gsc', 'Google Search Console', searchConsoleMissing(), () => searchQuery(day, day)),
    await google('ga4', 'Google Analytics 4', analyticsMissing(), () => analyticsByChannel(day, day)),
  ];
  return NextResponse.json({
    connections,
    serviceAccountEmail: serviceAccount()?.client_email ?? null,
    gaTagActive: !!process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID,
  });
}
