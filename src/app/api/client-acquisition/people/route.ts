import { NextRequest, NextResponse } from 'next/server';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { rateLimit } from '@/lib/rateLimiter';
// RUNVAX's own contact intelligence (the decision-maker finder), used as it is. Its free sources only.
import { findDecisionMakers } from '@/lib/dmFinder';
import { findPeople, fillMissingStatuses, MAX_PEOPLE } from '@/lib/acqPeople';
import { logAgent } from '@/lib/acqReplies';
import { webSearchConfigured } from '@/lib/webSearch';
import { emailStatusOf, runEngine } from '@/lib/emailEngineApp';
import type { PersonFound } from '@/lib/acqPeople';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * The people RUNVAX's email engine reads off the business's own site, decision makers first, each with an email and a status.
 * A published address is labelled published; anything built from a naming pattern is labelled inferred or a guess, never confirmed.
 */
async function enginePeople(website: string): Promise<PersonFound[]> {
  const r = await runEngine(website, { peopleGuesses: MAX_PEOPLE, ms: 30_000 });
  const list = [...(r?.peopleCandidates ?? [])].sort((a, b) => Number(!!b.decisionMaker) - Number(!!a.decisionMaker));
  const out: PersonFound[] = [];
  for (const p of list) {
    const c = p.candidates?.[0];
    const published = !!c && c.provenance !== 'INFERRED';
    const st = c ? (c.verification ? { status: c.verification.status, statusNote: c.verification.reasons[c.verification.reasons.length - 1] } : await emailStatusOf(c.email, published)) : null;
    out.push({
      name: p.name, title: p.title ?? '', ...(p.sourceUrl ? { sourcePage: p.sourceUrl } : {}),
      ...(c ? { email: c.email, emailBasis: published ? 'published' as const : c.basis === 'GENERIC_PRIOR' ? 'guess' as const : 'inferred' as const, emailState: 'unconfirmed' as const, ...(st ?? {}) } : {}),
    });
  }
  return out;
}

/** GET — whether the email lookup is on for this account, and the email reveals left, so the page can say what a lookup costs. */
export async function GET(req: NextRequest) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;
  return NextResponse.json({ credits: false, balance: null });
}

/**
 * POST { name, address?, website?, category?, max? } — the people at one business. Credit-based lookup first (paid plans),
 * then RUNVAX's own contact intelligence. Answers { people, via, note?, balance }.
 */
export async function POST(req: NextRequest) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;
  if (!rateLimit(`acq-people:${user.userId}`, { maxRequests: 40, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: try again in a minute.' }, { status: 429 });

  const b = await req.json().catch(() => null) as { name?: unknown; address?: unknown; website?: unknown; category?: unknown; max?: unknown; useCredits?: unknown } | null;
  const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const name = str(b?.name, 160);
  if (!name) return NextResponse.json({ error: 'Business name required.' }, { status: 400 });
  const max = Math.max(1, Math.min(MAX_PEOPLE, Math.floor(Number(b?.max)) || 5));

  const result = await findPeople(
    { name, address: str(b?.address, 300), website: str(b?.website, 300), category: str(b?.category, 80), max },
    { primary: null, fallback: (ctx) => findDecisionMakers(ctx, { deep: false }), engine: enginePeople },
  );
  // The free mail-server check for anyone whose email has no status yet (the finder's people; the engine's already have one).
  result.people = await fillMissingStatuses(result.people, emailStatusOf);
  await logAgent(user.userId, 'audience', `Looked up the people at ${name}`, result.people.length ? `${result.people.length} found.` : 'Nobody found.');
  // Be straight about why a search came back empty when the LinkedIn search is not switched on.
  const note = !result.people.length && !webSearchConfigured() ? `${result.note ?? 'No named people were found.'} Searching for LinkedIn profiles is not switched on yet.` : result.note;
  return NextResponse.json({ ...result, ...(note ? { note } : {}), searchOn: webSearchConfigured(), balance: null });
}
