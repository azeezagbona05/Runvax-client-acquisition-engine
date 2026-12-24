import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rateLimiter';
import { adminRoute, audit, fail, json, readBody, str } from '@/lib/growth/api';
import { perPrompt, shareOfVoice, type CheckRow } from '@/lib/growth/aiShared';
import { crawlerReadiness, CHECK_MODEL, ensurePrompts } from '@/lib/growth/aiVisibility';
import { runAutomation } from '@/lib/growth/automations';
import { windows } from '@/lib/growth/metrics';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET() {
  return adminRoute(async () => {
    const readiness = await crawlerReadiness();
    const { from } = windows(90);
    let data = null; let tableMissing = false;
    try {
      await ensurePrompts();
      const [prompts, rows] = await Promise.all([
        prisma.growthPrompt.findMany({ orderBy: { createdAt: 'asc' } }),
        prisma.growthAiCheck.findMany({ where: { createdAt: { gte: from } }, orderBy: { createdAt: 'desc' }, take: 600 }),
      ]);
      const checks = rows.map((r) => ({ ...r, brands: r.brands as string[] })) as Array<CheckRow & { answer: string }>;
      const lastRun = rows[0]?.runId ?? null;
      data = { prompts: prompts.map((p) => ({ id: p.id, text: p.text, active: p.active })), results: perPrompt(checks, prompts.map((p) => p.text)), latest: shareOfVoice(checks.filter((c) => c.runId === lastRun)), overall: shareOfVoice(checks), lastRunAt: rows[0]?.createdAt ?? null };
    } catch (e) { if ((e as { code?: string }).code !== 'P2021') throw e; tableMissing = true; }
    return json({ readiness, data, tableMissing, model: CHECK_MODEL, openai: !!process.env.OPENAI_API_KEY });
  });
}

export async function POST(req: NextRequest) {
  return adminRoute(async (admin) => {
    const b = await readBody(req);
    if (b.action === 'run') {
      if (!process.env.OPENAI_API_KEY) return fail('OPENAI_API_KEY is not set.', 409);
      if (!rateLimit(`growth-ai-check:${admin.email}`, { maxRequests: 4, windowMs: 3_600_000 }).ok) return fail('Too many runs this hour.', 429);
      const run = await runAutomation('ai_visibility', 'manual');
      return run.status === 'ok' ? json({ summary: run.summary }) : fail(run.summary, run.status === 'skipped' ? 429 : 502);
    }
    if (b.action === 'add') {
      const text = str(b.text, 300).replace(/\s+/g, ' ');
      if (text.length < 8) return fail('Write the question as a person would ask it (at least 8 characters).');
      if (await prisma.growthPrompt.count() >= 25) return fail('The list is limited to 25 questions.');
      await prisma.growthPrompt.create({ data: { text } });
      return json({ ok: true });
    }
    if (b.action === 'toggle') { await prisma.growthPrompt.update({ where: { id: str(b.id, 40) }, data: { active: b.active === true } }); return json({ ok: true }); }
    if (b.action === 'remove') {
      const p = await prisma.growthPrompt.delete({ where: { id: str(b.id, 40) } });
      await audit(admin.email, 'growth_visibility', 'Question removed', p.text);
      return json({ ok: true });
    }
    return fail('Unknown action.');
  });
}
