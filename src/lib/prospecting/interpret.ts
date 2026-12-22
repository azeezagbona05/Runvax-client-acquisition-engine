/**
 * Turns a sentence into search filters RUNVAX can really run. The model proposes; `validateInterpretation` decides.
 * Whatever the model returns, only filters in the capability list survive, values must come from the real lists,
 * and every ask that cannot be run is reported back so the screen can say so plainly.
 */
import { bucketsFor, CAPABILITY_TEXT, INDUSTRIES, LEVEL_IDS, matchIndustry, type ManagementLevel, SUPPORTED, type DiscoveryMode, type LocationKind, type ProspectFilters } from './capabilities';

export interface Unsupported { ask: string; reason: string }
export interface Interpretation { mode: DiscoveryMode; filters: ProspectFilters; unsupported: Unsupported[]; notes: string[] }

const clip = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const strList = (v: unknown, n: number, max = 8) => (Array.isArray(v) ? v.map((x) => clip(x, n)).filter(Boolean).slice(0, max) : []);

export const INTERPRET_SYSTEM = `You translate a sales person's description of their ideal prospects into search filters. Reply with JSON only.
You may ONLY use the filters below. Never invent a filter, and never claim data is available that is not listed.
${CAPABILITY_TEXT}

JSON shape:
{"mode":"people"|"companies","industry":string|null,"location":{"locality":string,"type":"city"|"state"|"country"}|null,"employeesMin":number|null,"employeesMax":number|null,"levels":string[],"jobTitles":string[],"keywords":string[],"unsupported":[{"ask":string,"reason":string}]}
Rules: "mode" is "people" when the request names job roles or decision-makers, otherwise "companies". Put every part of the request that cannot be run (for example revenue, technologies, verified emails as a search filter, departments) into "unsupported" with a short reason. Do not guess an industry that is not an obvious match; use null.`;

export function interpretPrompt(text: string): string {
  return `Request: ${text.slice(0, 600)}\n\nIndustries for people mode: ${INDUSTRIES.people.join('; ')}\n\nIndustries for companies mode: ${INDUSTRIES.companies.join('; ')}`;
}

export function validateInterpretation(raw: unknown): Interpretation {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const unsupported: Unsupported[] = [];
  const notes: string[] = [];
  const mode: DiscoveryMode = o.mode === 'people' ? 'people' : 'companies';
  const can = (k: keyof ProspectFilters) => SUPPORTED[mode].includes(k);
  const filters: ProspectFilters = {};

  for (const u of Array.isArray(o.unsupported) ? o.unsupported.slice(0, 10) : []) {
    const r = (u && typeof u === 'object' ? u : {}) as Record<string, unknown>;
    const ask = clip(r.ask, 120);
    if (ask) unsupported.push({ ask, reason: clip(r.reason, 200) || 'This is not available from the current data sources.' });
  }

  const ind = clip(o.industry, 80);
  if (ind) {
    const hit = matchIndustry(mode, ind);
    if (hit) filters.industry = hit;
    else unsupported.push({ ask: `Industry "${ind}"`, reason: 'It is not one of the industries this search offers. Pick the closest one yourself.' });
  }

  const loc = (o.location && typeof o.location === 'object' ? o.location : null) as Record<string, unknown> | null;
  const locality = clip(loc?.locality, 120);
  if (locality) {
    const type: LocationKind = loc?.type === 'city' || loc?.type === 'country' ? loc.type : 'state';
    filters.location = { locality, type };
    notes.push('Places are checked by the data source: if it does not know the spelling it will offer alternatives.');
  }

  const min = typeof o.employeesMin === 'number' ? o.employeesMin : undefined;
  const max = typeof o.employeesMax === 'number' ? o.employeesMax : undefined;
  if (min !== undefined || max !== undefined) {
    if (can('sizes')) {
      const sizes = bucketsFor(min, max);
      if (sizes.length) {
        filters.sizes = sizes;
        notes.push(`Company size is searched in fixed groups (${sizes.join(', ')}), so the edges may be wider than you asked.`);
      }
    } else unsupported.push({ ask: 'Number of employees', reason: 'Company size is only a filter when searching for people.' });
  }

  const levels = strList(o.levels, 20).filter((l): l is ManagementLevel => (LEVEL_IDS as string[]).includes(l));
  if (levels.length) {
    if (can('levels')) filters.levels = Array.from(new Set(levels));
    else unsupported.push({ ask: 'Seniority', reason: 'Seniority is only a filter when searching for people.' });
  }
  const titles = strList(o.jobTitles, 60);
  if (titles.length) {
    if (can('jobTitles')) filters.jobTitles = titles;
    else unsupported.push({ ask: `Job titles (${titles.join(', ')})`, reason: 'Job titles are only a filter when searching for people.' });
  }
  const keywords = strList(o.keywords, 60);
  if (keywords.length) {
    if (can('keywords')) filters.keywords = keywords;
    else unsupported.push({ ask: `Keywords (${keywords.join(', ')})`, reason: 'Keywords are only a filter when searching for people.' });
  }

  if (!Object.keys(filters).length) notes.push('Nothing in that request matched a filter that can be run. Try naming an industry and a place.');
  return { mode, filters, unsupported, notes };
}
