/**
 * Apollo people-search adapter. Bring-your-own-key only: the caller passes the key the user connected, and the platform key is never used.
 * Endpoint and parameters follow docs.apollo.io/reference/people-api-search as read on 2026-12-23: POST /api/v1/mixed_people/api_search,
 * 0 credits, no email/phone/LinkedIn in the reply, surnames obfuscated, 100 per page, 500 pages at most.
 * The response shape is parsed defensively and has NOT yet been checked against a live key.
 */
import type { ProspectFilters } from '../capabilities';
import type { PeopleProvider, PersonHit, FieldSource, RevealOutcome, RevealedContact } from './types';

const URL_BASE = 'https://api.apollo.io/api/v1/mixed_people/api_search';
export const MAX_PER_PAGE = 100;
export const MAX_PAGE = 500;

const SENIORITY: Record<string, string[]> = { c_level: ['c_suite'], vp_level: ['vp'], director_level: ['director'], manager_level: ['manager'], staff: ['senior', 'entry'] };
const SIZE: Record<string, string> = { Self: '1,1', '1-10': '1,10', '11-50': '11,50', '51-200': '51,200', '201-500': '201,500', '501-1000': '501,1000', '1001-5000': '1001,5000' };

/** Filters → Apollo query parameters. `notes` records every place the mapping is looser than the request. */
export function buildQuery(f: ProspectFilters, page: number, perPage: number): { params: URLSearchParams; notes: string[] } {
  const p = new URLSearchParams();
  const notes: string[] = [];
  const add = (k: string, vs: string[]) => vs.forEach((v) => p.append(`${k}[]`, v));
  if (f.jobTitles?.length) add('person_titles', f.jobTitles.slice(0, 50));
  if (f.levels?.length) add('person_seniorities', Array.from(new Set(f.levels.flatMap((l) => SENIORITY[l] ?? []))));
  if (f.sizes?.length) add('organization_num_employees_ranges', f.sizes.map((s) => SIZE[s]).filter(Boolean));
  if (f.location?.locality) add('person_locations', [f.location.locality]);
  const words = [f.industry, ...(f.keywords ?? [])].filter((x): x is string => !!x);
  if (words.length) {
    p.set('q_keywords', words.join(' '));
    notes.push('Industry and company keywords are matched as free text, not as Apollo industry categories, so results can be broader than a category filter.');
  }
  p.set('page', String(Math.min(Math.max(1, Math.floor(page)), MAX_PAGE)));
  p.set('per_page', String(Math.min(Math.max(1, Math.floor(perPage)), MAX_PER_PAGE)));
  return { params: p, notes };
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** One Apollo person → a hit. Anything without an id is dropped: it could not be deduped or enriched later. */
export function parsePerson(raw: unknown, at: string): PersonHit | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id);
  if (!id) return null;
  const org = (r.organization && typeof r.organization === 'object' ? r.organization : {}) as Record<string, unknown>;
  const src: FieldSource = { provider: 'apollo', fetchedAt: at };
  return {
    provider: 'apollo', providerId: id,
    firstName: str(r.first_name), lastNameMasked: str(r.last_name_obfuscated) ?? null,
    title: str(r.title), company: { name: str(org.name) },
    has: { email: r.has_email === true, directPhone: r.has_direct_phone === true || r.has_direct_phone === 'Yes' },
    sources: { firstName: src, lastNameMasked: src, title: src, company: src, has: src },
  };
}

export const apolloPeople: PeopleProvider = {
  id: 'apollo',
  async search(apiKey, filters, { page, perPage }) {
    const { params, notes } = buildQuery(filters, page, perPage);
    let res: Response;
    try {
      res = await fetch(`${URL_BASE}?${params.toString()}`, { method: 'POST', headers: { 'x-api-key': apiKey, 'Cache-Control': 'no-cache', 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000) });
    } catch {
      return { ok: false, error: { kind: 'unavailable', message: 'Could not reach Apollo. Try again in a moment.' } };
    }
    if (res.status === 401 || res.status === 403) return { ok: false, error: { kind: 'key_rejected', message: 'Apollo did not accept your API key for people search. Check the key, and that your Apollo plan allows API access.' } };
    if (res.status === 429) return { ok: false, error: { kind: 'rate_limited', message: 'Apollo says you are over its rate limit. Wait a few minutes and try again.' } };
    if (res.status === 422 || res.status === 400) return { ok: false, error: { kind: 'bad_filters', message: 'Apollo could not run those filters. Remove one and try again.' } };
    if (!res.ok) return { ok: false, error: { kind: 'unavailable', message: `Apollo answered ${res.status}. Try again in a moment.` } };
    const body = await res.json().catch(() => null) as { people?: unknown[]; total_entries?: unknown } | null;
    const at = new Date().toISOString();
    const hits = (Array.isArray(body?.people) ? body!.people : []).map((x) => parsePerson(x, at)).filter((x): x is PersonHit => !!x);
    const total = typeof body?.total_entries === 'number' ? body.total_entries : null;
    if (total !== null && total > MAX_PER_PAGE * MAX_PAGE) notes.push('Apollo only lets you page through the first 50,000 matches. Narrow the filters to see the rest.');
    return { ok: true, result: { hits, page, perPage, total, notes, creditsSpent: 0 } };
  },
};

const ENRICH_URL = 'https://api.apollo.io/api/v1/people/bulk_match';
export const REVEAL_BATCH = 10; // Apollo's limit per bulk call

/**
 * Reveals the email of up to 10 people already found by search, by Apollo id. THIS SPENDS CREDITS on the user's own Apollo account
 * (1 per email revealed; none when nothing is found, per docs.apollo.io). Phone numbers and personal emails are never requested.
 * Unmatched people come back as null; matches are keyed by id because the order is not documented.
 */
export async function revealEmails(apiKey: string, providerIds: string[]): Promise<RevealOutcome> {
  const ids = providerIds.slice(0, REVEAL_BATCH);
  let res: Response;
  try {
    res = await fetch(`${ENRICH_URL}?reveal_personal_emails=false&reveal_phone_number=false`, { method: 'POST', headers: { 'x-api-key': apiKey, 'Cache-Control': 'no-cache', 'Content-Type': 'application/json' }, body: JSON.stringify({ details: ids.map((id) => ({ id })) }), signal: AbortSignal.timeout(30_000) });
  } catch {
    return { ok: false, error: { kind: 'unavailable', message: 'Could not reach Apollo. Nothing is known about whether it processed the request.' } };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, error: { kind: 'key_rejected', message: 'Apollo did not accept your API key for email lookups. Check the key and your plan.' } };
  if (res.status === 429) return { ok: false, error: { kind: 'rate_limited', message: 'Apollo says you are over its rate limit.' } };
  if (res.status === 422 || res.status === 400) return { ok: false, error: { kind: 'bad_filters', message: 'Apollo could not run that lookup.' } };
  if (!res.ok) return { ok: false, error: { kind: 'unavailable', message: `Apollo answered ${res.status}.` } };
  const body = await res.json().catch(() => null) as { matches?: unknown[]; credits_consumed?: unknown } | null;
  const matches: Record<string, RevealedContact> = {};
  for (const m of Array.isArray(body?.matches) ? body!.matches : []) {
    if (!m || typeof m !== 'object') continue;
    const r = m as Record<string, unknown>;
    const id = str(r.id); if (!id || !ids.includes(id)) continue;
    const email = str(r.email)?.toLowerCase() ?? null;
    matches[id] = { providerId: id, email: email && !/not_unlocked|placeholder/i.test(email) && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? email : null, emailStatus: str(r.email_status), linkedinUrl: str(r.linkedin_url) };
  }
  return { ok: true, result: { matches, creditsConsumed: typeof body?.credits_consumed === 'number' ? body.credits_consumed : null, asked: ids.length } };
}
