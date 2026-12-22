/**
 * What Find Prospects can actually filter on today, per discovery mode, and which asks it cannot honour.
 * The AI filter reads from this list, so it can never promise a filter RUNVAX does not have.
 * Snov.io is switched off for now, so no people-search provider is wired in: people mode describes the filters a people
 * provider adapter must support (to be confirmed against that provider's docs) and the screen must not run it until one is configured.
 * Companies come from the location (maps) search.
 */
import { FINDER_INDUSTRIES } from '@/lib/acqFinder';
export type ManagementLevel = 'c_level' | 'vp_level' | 'director_level' | 'manager_level' | 'staff';
const COMPANY_SIZES = ['Self', '1-10', '11-50', '51-200', '201-500', '501-1000', '1001-5000'] as const;

export type DiscoveryMode = 'people' | 'companies';
export type LocationKind = 'city' | 'state' | 'country';

export interface ProspectFilters {
  /** One industry from the list for this mode. */
  industry?: string;
  location?: { locality: string; type: LocationKind };
  /** People only: Snov's size buckets that the request covers. */
  sizes?: string[];
  /** People only. */
  levels?: ManagementLevel[];
  /** People only: free-text job titles. */
  jobTitles?: string[];
  /** People only: company specialties (exact wording on Snov's side). */
  keywords?: string[];
}

export const LEVEL_IDS: ManagementLevel[] = ['c_level', 'vp_level', 'director_level', 'manager_level', 'staff'];

/** Filters each mode can run. Anything else is reported back as unsupported, never silently dropped. */
export const SUPPORTED: Record<DiscoveryMode, Array<keyof ProspectFilters>> = {
  people: ['industry', 'location', 'sizes', 'levels', 'jobTitles', 'keywords'],
  companies: ['industry', 'location'],
};

export const INDUSTRIES: Record<DiscoveryMode, readonly string[]> = { people: FINDER_INDUSTRIES, companies: FINDER_INDUSTRIES };

/** Plain-language list handed to the model, so it knows the edges of what exists. */
export const CAPABILITY_TEXT = [
  'PEOPLE mode (people at companies; runs only once a people-search provider is connected): industry (from a fixed list), location (city, state or country), company size bucket, management level (c_level, vp_level, director_level, manager_level, staff), job titles, company keywords.',
  'COMPANIES mode (businesses by place): industry/category (from a fixed list), location.',
  'NOT available in either mode: department, revenue, technologies used, business activity signals, phone availability, LinkedIn availability, previously-saved or contacted status, email verification as a SEARCH filter (emails are revealed and verified after the search).',
].join('\n');

/** Size buckets are fixed; a range of employees maps to every bucket it touches. */
const BUCKETS: Array<{ id: string; lo: number; hi: number }> = [
  { id: 'Self', lo: 0, hi: 1 }, { id: '1-10', lo: 1, hi: 10 }, { id: '11-50', lo: 11, hi: 50 }, { id: '51-200', lo: 51, hi: 200 },
  { id: '201-500', lo: 201, hi: 500 }, { id: '501-1000', lo: 501, hi: 1000 }, { id: '1001-5000', lo: 1001, hi: 5000 },
];
export function bucketsFor(min?: number, max?: number): string[] {
  const lo = typeof min === 'number' && Number.isFinite(min) ? min : 0;
  const hi = typeof max === 'number' && Number.isFinite(max) ? max : 5000;
  return BUCKETS.filter((b) => b.hi >= lo && b.lo <= hi && COMPANY_SIZES.includes(b.id as (typeof COMPANY_SIZES)[number])).map((b) => b.id);
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** The listed industry that matches `name` exactly (ignoring case and punctuation), else null. No fuzzy guess. */
export function matchIndustry(mode: DiscoveryMode, name: string): string | null {
  const n = norm(name);
  return INDUSTRIES[mode].find((i) => norm(i) === n) ?? null;
}

/** Number of filters set, for the "3 active" badge. */
export function activeCount(f: ProspectFilters): number {
  return (f.industry ? 1 : 0) + (f.location ? 1 : 0) + (f.sizes?.length ? 1 : 0) + (f.levels?.length ? 1 : 0) + (f.jobTitles?.length ? 1 : 0) + (f.keywords?.length ? 1 : 0);
}
