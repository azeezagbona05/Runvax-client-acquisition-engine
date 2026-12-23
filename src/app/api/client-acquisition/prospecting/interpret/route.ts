import { NextRequest, NextResponse } from 'next/server';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { rateLimit } from '@/lib/rateLimiter';
import { extractJson, generate, hasProvider, providerFor } from '@/lib/ai';
import { useUserKeys } from '@/lib/integrations/keys';
import { getConnection } from '@/lib/integrations/store';
import { INTERPRET_SYSTEM, interpretPrompt, validateInterpretation } from '@/lib/prospecting/interpret';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** People search runs only on the user's own connected Apollo key, so that is what "ready" means. */
const ownApolloKey = async (userId: string) => { const c = await getConnection(userId, 'apollo').catch(() => null); return c?.status === 'connected' && !!c.secrets.apiKey; };

/**
 * POST { text } — turns a sentence into search filters for the user to review. Nothing is searched here and no credits are used.
 * Answers { mode, filters, unsupported, notes, peopleReady }: `peopleReady` is false until a people-search provider is connected,
 * so the page can say plainly that people search cannot run yet.
 */
export async function POST(req: NextRequest) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;
  if (!rateLimit(`prospect-interpret:${user.userId}`, { maxRequests: 20, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: try again in a minute.' }, { status: 429 });

  const body = await req.json().catch(() => ({})) as { text?: unknown };
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (text.length < 5) return NextResponse.json({ error: 'Describe who you want to reach in a sentence.' }, { status: 400 });
  const provider = providerFor('prospect_filter');
  if (!hasProvider(provider)) return NextResponse.json({ error: 'AI filters are not switched on for this workspace yet.' }, { status: 503 });

  await useUserKeys(user.userId);
  try {
    const r = await generate({ prompt: interpretPrompt(text), system: INTERPRET_SYSTEM, json: true, temperature: 0, maxTokens: 700, feature: 'prospect_filter' });
    return NextResponse.json({ ...validateInterpretation(extractJson(r.text)), peopleReady: await ownApolloKey(user.userId) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[prospect-interpret] failed:', msg);
    const status = (e as { status?: number })?.status;
    if (status === 401 || /api key|incorrect api key/i.test(msg)) return NextResponse.json({ error: 'The AI provider rejected this workspace\'s API key. Check the AI key in the environment settings.' }, { status: 502 });
    if (status === 429 || /quota|rate limit|billing/i.test(msg)) return NextResponse.json({ error: 'The AI provider is out of quota or rate-limited right now. Try again shortly or check billing.' }, { status: 502 });
    if (e instanceof SyntaxError) return NextResponse.json({ error: 'The AI reply could not be read. Try again, or name an industry and a place.' }, { status: 502 });
    return NextResponse.json({ error: 'Could not reach the AI service. Try again in a moment.' }, { status: 502 });
  }
}
