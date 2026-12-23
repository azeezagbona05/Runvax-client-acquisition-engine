/**
 * Provider-independent shape for people search. A provider adapter turns RUNVAX filters into its own request and its own
 * response into `PersonHit`s; nothing outside an adapter knows a provider's field names.
 * Every field that came from a provider is attributed (`sources`), so a record never claims more than one provider said.
 */
import type { ProspectFilters } from '../capabilities';

export type ProviderId = 'apollo';

export interface FieldSource { provider: ProviderId; fetchedAt: string }

export interface PersonHit {
  provider: ProviderId;
  /** The provider's own id for this person: the key for dedup and for a later enrichment call. */
  providerId: string;
  firstName: string | null;
  /** Providers hide surnames at search time (for example "Sm***h"). Never treat this as a real name. */
  lastNameMasked: string | null;
  title: string | null;
  company: { name: string | null };
  /** What the provider says it holds. Search never returns the contact itself; these are hints, not data. */
  has: { email: boolean; directPhone: boolean };
  sources: Partial<Record<'firstName' | 'lastNameMasked' | 'title' | 'company' | 'has', FieldSource>>;
}

export interface PeopleSearchResult {
  hits: PersonHit[];
  page: number;
  perPage: number;
  /** The provider's total for these filters. It is a count of matches, not of records RUNVAX holds. */
  total: number | null;
  /** Filters that were turned into something looser than asked. Shown to the user, never hidden. */
  notes: string[];
  /** Search itself is free on this provider; contact details are a separate, paid step. */
  creditsSpent: 0;
}

export type PeopleSearchError =
  | { kind: 'key_rejected'; message: string }
  | { kind: 'bad_filters'; message: string }
  | { kind: 'rate_limited'; message: string }
  | { kind: 'unavailable'; message: string };

export interface PeopleProvider {
  id: ProviderId;
  search(apiKey: string, filters: ProspectFilters, page: { page: number; perPage: number }): Promise<{ ok: true; result: PeopleSearchResult } | { ok: false; error: PeopleSearchError }>;
}

/** What a paid reveal returned for one person. Only fields the provider actually sent; nothing is derived. */
export interface RevealedContact { providerId: string; email: string | null; emailStatus: string | null; linkedinUrl: string | null }
export interface RevealResult {
  /** By provider id, because the provider does not promise to keep the order of the people sent. */
  matches: Record<string, RevealedContact>;
  /** How many credits the provider says this call used (0 when nothing was found). */
  creditsConsumed: number | null;
  asked: number;
}
export type RevealOutcome = { ok: true; result: RevealResult } | { ok: false; error: PeopleSearchError };
