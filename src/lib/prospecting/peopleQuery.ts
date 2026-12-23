import { LEVEL_IDS, type ProspectFilters, type ManagementLevel } from './capabilities';

const SIZE_IDS = ['Self', '1-10', '11-50', '51-200', '201-500', '501-1000', '1001-5000'];
const strs = (v: unknown, max: number, len = 80): string[] => (Array.isArray(v) ? Array.from(new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, len)).filter(Boolean))).slice(0, max) : []);

/** Untrusted request body → filters this module understands. Unknown keys and values are dropped, never passed on to a provider. */
export function cleanFilters(raw: unknown): ProspectFilters {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: ProspectFilters = {};
  if (typeof r.industry === 'string' && r.industry.trim()) out.industry = r.industry.trim().slice(0, 80);
  const loc = r.location as { locality?: unknown; type?: unknown } | undefined;
  if (loc && typeof loc.locality === 'string' && loc.locality.trim() && (loc.type === 'city' || loc.type === 'state' || loc.type === 'country')) out.location = { locality: loc.locality.trim().slice(0, 80), type: loc.type };
  const sizes = strs(r.sizes, 7).filter((s) => SIZE_IDS.includes(s)); if (sizes.length) out.sizes = sizes;
  const levels = strs(r.levels, 5).filter((l): l is ManagementLevel => (LEVEL_IDS as string[]).includes(l)); if (levels.length) out.levels = levels;
  const titles = strs(r.jobTitles, 20); if (titles.length) out.jobTitles = titles;
  const kw = strs(r.keywords, 10); if (kw.length) out.keywords = kw;
  return out;
}

export const hasAnyFilter = (f: ProspectFilters) => Object.keys(f).length > 0;
