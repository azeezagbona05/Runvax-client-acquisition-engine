/**
 * Pure rules for bulk enrichment of a saved list: which records a job may touch, why the others are left alone, and what it will cost.
 * Two separate operations, never combined: "find_email" reads a business's OWN public website for an address it publishes;
 * "verify_email" runs a DNS-level check on an address that is already saved. Neither uses a paid provider, so neither spends credits.
 */
export type EnrichKind = 'find_email' | 'verify_email';
export const ENRICH_KINDS: EnrichKind[] = ['find_email', 'verify_email'];
export type SkipReason = 'has_email' | 'no_website' | 'person_needs_provider' | 'no_email' | 'already_checked';

export interface Candidate { id: string; kind: string; website?: string | null; domain?: string | null; email?: string | null; emailStatus?: string | null }

export const SKIP_TEXT: Record<SkipReason, string> = {
  has_email: 'already have an email',
  no_website: 'have no website to read',
  person_needs_provider: 'are people (finding a person’s email needs a people-data provider, which is not connected)',
  no_email: 'have no email to check',
  already_checked: 'were already checked',
};

export function planEnrichment(items: Candidate[], kind: EnrichKind) {
  const eligible: string[] = [];
  const skipped: Partial<Record<SkipReason, number>> = {};
  const skip = (r: SkipReason) => { skipped[r] = (skipped[r] ?? 0) + 1; };
  for (const i of items) {
    if (kind === 'find_email') {
      if (i.email) skip('has_email');
      else if (i.kind === 'person') skip('person_needs_provider');
      else if (!i.website && !i.domain) skip('no_website');
      else eligible.push(i.id);
    } else if (!i.email) skip('no_email');
    else if (i.emailStatus === 'verified' || i.emailStatus === 'invalid') skip('already_checked');
    else eligible.push(i.id);
  }
  return { eligible, skipped };
}

/** What the person is shown before starting. Credits are always stated, even when they are zero. */
export function estimateOf(kind: EnrichKind, plan: { eligible: string[]; skipped: Partial<Record<SkipReason, number>> }, cap: number) {
  const n = Math.min(plan.eligible.length, cap);
  return {
    kind, willProcess: n, overCap: Math.max(0, plan.eligible.length - cap), skipped: plan.skipped,
    credits: 0,
    minutes: Math.max(1, Math.ceil((n * (kind === 'find_email' ? 12 : 2)) / 60 / 3)),
    basis: kind === 'find_email'
      ? 'Reads each business’s own public website for an address it publishes. Nothing is guessed. No paid provider is used, so no credits are spent.'
      : 'Runs a DNS-level check on each saved address (does the domain accept mail). It does not contact the mailbox and sends nothing. No credits are spent.',
  };
}

/** The engine's status words → the three states a saved list keeps. Only a confirmed address is "verified". */
export function stateOf(engineStatus: string): 'verified' | 'unverified' | 'invalid' {
  if (engineStatus === 'VERIFIED') return 'verified';
  if (engineStatus === 'INVALID' || engineStatus === 'DISPOSABLE') return 'invalid';
  return 'unverified';
}
