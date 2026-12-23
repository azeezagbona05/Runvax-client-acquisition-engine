import { NextRequest, NextResponse } from 'next/server';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { rateLimit } from '@/lib/rateLimiter';
import { extractJson, generate, hasProvider, providerFor } from '@/lib/ai';
import { useUserKeys } from '@/lib/integrations/keys';
import { getConnection } from '@/lib/integrations/store';
import { PLAN_SYSTEM, planPrompt, validatePlan } from '@/lib/prospecting/agent/plan';

export const dynamic = 'force-dynamic';
export const maxDuration = 45;

const ownApolloKey = async (userId: string) => { const c = await getConnection(userId, 'apollo').catch(() => null); return c?.status === 'connected' && !!c.secrets.apiKey; };

/**
 * POST { objective } — the Prospecting Agent's plan. Nothing is searched, saved or charged here: it returns a plan the user reviews,
 * edits and then runs from the page. `peopleReady` says whether their own Apollo key is connected, so the page can say so before they run it.
 */
export async function POST(req: NextRequest) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;
  if (!rateLimit(`prospect-agent-plan:${user.userId}`, { maxRequests: 10, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: try again in a minute.' }, { status: 429 });

  const body = await req.json().catch(() => ({})) as { objective?: unknown };
  const objective = typeof body.objective === 'string' ? body.objective.trim() : '';
  if (objective.length < 15) return NextResponse.json({ error: 'Describe what you sell, to whom and where, in a sentence or two.' }, { status: 400 });
  if (!hasProvider(providerFor('prospect_filter'))) return NextResponse.json({ error: 'AI planning is not switched on for this workspace yet.' }, { status: 503 });

  await useUserKeys(user.userId);
  try {
    const r = await generate({ prompt: planPrompt(objective), system: PLAN_SYSTEM, json: true, temperature: 0.2, maxTokens: 1400, feature: 'prospect_filter' });
    const plan = validatePlan(objective, extractJson(r.text));
    if (!plan.strategies.length) return NextResponse.json({ error: 'I could not turn that into a search RUNVAX can run. Name a job title or role and a place or industry.', plan }, { status: 422 });
    return NextResponse.json({ plan, peopleReady: await ownApolloKey(user.userId) });
  } catch (e) {
    const status = (e as { status?: number })?.status;
    console.error('[prospect-agent-plan] failed:', e instanceof Error ? e.message : e);
    if (status === 429) return NextResponse.json({ error: 'The AI provider is rate-limited right now. Try again shortly.' }, { status: 502 });
    if (e instanceof SyntaxError) return NextResponse.json({ error: 'The AI reply could not be read. Try again, or be more specific.' }, { status: 502 });
    return NextResponse.json({ error: 'Could not reach the AI service. Try again in a moment.' }, { status: 502 });
  }
}
