import { NextRequest, NextResponse } from 'next/server';
import { studioRoute, readBody } from '@/lib/studio/route';
import { createStudio, findLinkable, linkableCampaigns, listLandingPages } from '@/lib/studio/store';
import { createPage } from '@/lib/studio/page/store';
import { createForm } from '@/lib/studio/forms/store';
import { embedEnabled } from '@/lib/studio/forms/flag';
import { ownerScope } from '@/lib/org/scope';
import { MAX_PROMPT, planCampaign } from '@/lib/studio/generate';
import { checkAndIncrementAI } from '@/lib/usage';
import { rateLimit } from '@/lib/rateLimiter';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** The organization's landing pages, and the email campaigns the caller may connect them to. */
export const GET = (req: NextRequest) => studioRoute(req, 'viewer', async (a) => {
  const scope = await ownerScope(req, a.userId);
  const [pages, campaigns] = await Promise.all([listLandingPages(a.orgId), linkableCampaigns(a.orgId, scope.where)]);
  return NextResponse.json({ pages, emailCampaigns: campaigns, embed: embedEnabled() });
});

/** POST { prompt, campaignId?, page? }: plan from plain English and save a draft; `page: true` also makes the landing page; `form: true` makes a website form instead. Uses AI within the daily allowance, otherwise the built-in planner. */
export const POST = (req: NextRequest) => studioRoute(req, 'agent', async (a) => {
  if (!rateLimit(`studio-plan:${a.userId}`, { maxRequests: 10, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: too many requests. Try again in a minute.' }, { status: 429 });
  const b = await readBody(req);
  const prompt = typeof b.prompt === 'string' ? b.prompt.trim().slice(0, MAX_PROMPT) : '';
  if (prompt.length < 15) return NextResponse.json({ error: 'Describe what you want to promote, who it is for and what you want customers to do.' }, { status: 400 });
  const campaignId = typeof b.campaignId === 'string' && b.campaignId ? b.campaignId : null;
  if (campaignId && !(await findLinkable(a.orgId, (await ownerScope(req, a.userId)).where, campaignId))) return NextResponse.json({ error: 'That campaign was not found.' }, { status: 404 });
  let useAi = true;
  if (process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY) { if (!(await checkAndIncrementAI(req)).ok) useAi = false; }
  else useAi = false;
  const plan = await planCampaign(prompt, { useAi });
  const row = await createStudio(a.orgId, a.userId, prompt, plan, campaignId);
  if (b.page === true) await createPage(a.orgId, row.id);
  // `form: true` is for a business that only wants a form on its own website, with no RUNVAX landing page.
  if (b.form === true && embedEnabled()) await createForm(a.orgId, row.id, row.name);
  return NextResponse.json({ id: row.id, missing: plan.missing, source: plan.source, notice: plan.notice }, { status: 201 });
});
