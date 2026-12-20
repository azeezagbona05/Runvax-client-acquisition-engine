import { NextRequest, NextResponse } from 'next/server';
import { studioRoute, readBody } from '@/lib/studio/route';
import { createStudio, listStudios } from '@/lib/studio/store';
import { MAX_PROMPT, planCampaign } from '@/lib/studio/generate';
import { checkAndIncrementAI } from '@/lib/usage';
import { rateLimit } from '@/lib/rateLimiter';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const GET = (req: NextRequest) => studioRoute(req, 'viewer', async (a) => NextResponse.json({ campaigns: await listStudios(a.orgId) }));

/** POST { prompt }: plan a campaign from plain English and save it as a draft. Uses AI within the daily allowance, otherwise the built-in planner. */
export const POST = (req: NextRequest) => studioRoute(req, 'agent', async (a) => {
  if (!rateLimit(`studio-plan:${a.userId}`, { maxRequests: 10, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: too many requests. Try again in a minute.' }, { status: 429 });
  const b = await readBody(req);
  const prompt = typeof b.prompt === 'string' ? b.prompt.trim().slice(0, MAX_PROMPT) : '';
  if (prompt.length < 15) return NextResponse.json({ error: 'Describe what you want to promote, who it is for and what you want customers to do.' }, { status: 400 });
  let useAi = true;
  if (process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY) { if (!(await checkAndIncrementAI(req)).ok) useAi = false; }
  else useAi = false;
  const plan = await planCampaign(prompt, { useAi });
  const row = await createStudio(a.orgId, a.userId, prompt, plan);
  return NextResponse.json({ id: row.id, missing: plan.missing, source: plan.source, notice: plan.notice }, { status: 201 });
});
