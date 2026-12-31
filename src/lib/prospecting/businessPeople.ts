// RUNVAX's own contact intelligence (the decision-maker finder), used as it is. Its free sources only.
import { findDecisionMakers } from '@/lib/dmFinder';
import { findPeople, fillMissingStatuses, MAX_PEOPLE, type PeopleInput, type PersonFound } from '@/lib/acqPeople';
import { logAgent } from '@/lib/acqReplies';
import { webSearchConfigured } from '@/lib/webSearch';
import { emailStatusOf, runEngine } from '@/lib/emailEngineApp';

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

/** The people at one business, for the Find people button and the assistant tools. */
export async function lookUpPeople(userId: string, input: PeopleInput) {
  const result = await findPeople(input, { primary: null, fallback: (ctx) => findDecisionMakers(ctx, { deep: false }), engine: enginePeople });
  // The free mail-server check for anyone whose email has no status yet (the finder's people; the engine's already have one).
  result.people = await fillMissingStatuses(result.people, emailStatusOf);
  await logAgent(userId, 'audience', `Looked up the people at ${input.name}`, result.people.length ? `${result.people.length} found.` : 'Nobody found.');
  // Be straight about why a search came back empty when the LinkedIn search is not switched on.
  const note = !result.people.length && !webSearchConfigured() ? `${result.note ?? 'No named people were found.'} Searching for LinkedIn profiles is not switched on yet.` : result.note;
  return { ...result, ...(note ? { note } : {}), searchOn: webSearchConfigured() };
}
