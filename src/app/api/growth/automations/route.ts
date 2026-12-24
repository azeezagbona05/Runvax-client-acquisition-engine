import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rateLimiter';
import { adminRoute, fail, json, readBody } from '@/lib/growth/api';
import { aiCallsThisMonth, getSettings, runAutomation, saveSettings } from '@/lib/growth/automations';
import { AUTOMATIONS, isAutomation } from '@/lib/growth/automationShared';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET() {
  return adminRoute(async () => {
    const settings = await getSettings();
    try {
      const [runs, used] = await Promise.all([prisma.growthRun.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }), aiCallsThisMonth()]);
      return json({ settings, automations: AUTOMATIONS, runs, aiCallsThisMonth: used, cronSecret: !!process.env.CRON_SECRET, tableMissing: false });
    } catch (e) {
      if ((e as { code?: string }).code !== 'P2021') throw e;
      return json({ settings, automations: AUTOMATIONS, runs: [], aiCallsThisMonth: 0, cronSecret: !!process.env.CRON_SECRET, tableMissing: true });
    }
  });
}

export async function POST(req: NextRequest) {
  return adminRoute(async (admin) => {
    const b = await readBody(req);
    if (b.action === 'save') return json({ settings: await saveSettings(b.settings, admin.email) });
    if (b.action === 'run') {
      if (!isAutomation(b.id)) return fail('Unknown automation.');
      if (!rateLimit(`growth-run:${admin.email}`, { maxRequests: 6, windowMs: 600_000 }).ok) return fail('Too many runs. Wait a few minutes.', 429);
      const run = await runAutomation(b.id, 'manual');
      return json({ status: run.status, summary: run.summary });
    }
    return fail('Unknown action.');
  });
}
