import { NextRequest, NextResponse } from 'next/server';
import { studioRoute, readBody } from '@/lib/studio/route';
import { connectCampaign, getStudio, linkableCampaigns, updateStudio, replacePlan } from '@/lib/studio/store';
import { ownerScope } from '@/lib/org/scope';
import { MAX_PROMPT, planCampaign } from '@/lib/studio/generate';
import { checkAndIncrementAI } from '@/lib/usage';
import { rateLimit } from '@/lib/rateLimiter';
import { missingFromBrief, sanitizeBrief } from '@/lib/studio/sanitize';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };
const gone = () => NextResponse.json({ error: 'Campaign not found.' }, { status: 404 });

export const GET = (req: NextRequest, { params }: Ctx) => studioRoute(req, 'viewer', async (a) => {
  const c = await getStudio(a.orgId, (await params).id); if (!c) return gone();
  const campaigns = await linkableCampaigns(a.orgId, (await ownerScope(req, a.userId)).where);
  return NextResponse.json({ campaign: c, missing: missingFromBrief(sanitizeBrief(c.brief)), emailCampaigns: campaigns });
});

/** PATCH: edit name, status, brief, strategy or ad content, or connect a campaign ({ outreachCampaignId: id | null }). Anything not sent is left alone. */
export const PATCH = (req: NextRequest, { params }: Ctx) => studioRoute(req, 'agent', async (a) => {
  const id = (await params).id; const b = await readBody(req);
  if (b.outreachCampaignId !== undefined && !(await connectCampaign(a.orgId, id, b.outreachCampaignId, (await ownerScope(req, a.userId)).where))) return NextResponse.json({ error: 'That page or campaign was not found.' }, { status: 404 });
  const c = await updateStudio(a.orgId, id, b); if (!c) return gone();
  return NextResponse.json({ campaign: c });
});

/** POST { prompt? }: write the plan again (from the new description, or the saved one). Replaces the strategy and ad copy. */
export const POST = (req: NextRequest, { params }: Ctx) => studioRoute(req, 'agent', async (a) => {
  if (!rateLimit(`studio-plan:${a.userId}`, { maxRequests: 10, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: too many requests. Try again in a minute.' }, { status: 429 });
  const id = (await params).id; const cur = await getStudio(a.orgId, id); if (!cur) return gone();
  const b = await readBody(req);
  const prompt = (typeof b.prompt === 'string' && b.prompt.trim() ? b.prompt : cur.prompt ?? '').trim().slice(0, MAX_PROMPT);
  if (prompt.length < 15) return NextResponse.json({ error: 'Describe the campaign first.' }, { status: 400 });
  let useAi = !!(process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY);
  if (useAi && !(await checkAndIncrementAI(req)).ok) useAi = false;
  const plan = await planCampaign(prompt, { useAi });
  const c = await replacePlan(a.orgId, id, plan);
  return NextResponse.json({ campaign: c, missing: plan.missing, source: plan.source, notice: plan.notice });
});

/** DELETE archives the campaign (it can be restored by setting its status back). Nothing is destroyed. */
export const DELETE = (req: NextRequest, { params }: Ctx) => studioRoute(req, 'manager', async (a) => {
  const c = await updateStudio(a.orgId, (await params).id, { status: 'archived' }); if (!c) return gone();
  return NextResponse.json({ ok: true });
});
