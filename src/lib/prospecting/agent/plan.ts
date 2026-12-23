/**
 * The Prospecting Agent's planning step: a business objective → an ICP summary and up to three search strategies the screen can run.
 * The model only PROPOSES. `validatePlan` keeps what RUNVAX can really search, reports everything else as "not available",
 * and never turns a wish ("find 200 companies") into a promise: the target is a goal, not a count of people that exist.
 */
import { CAPABILITY_TEXT, INDUSTRIES, type ProspectFilters } from '../capabilities';
import { validateInterpretation, type Unsupported } from '../interpret';

export const DEFAULT_TARGET = 100;
export const MIN_TARGET = 10;
export const MAX_TARGET = 500;
export const MAX_STRATEGIES = 3;

export interface Strategy { id: string; name: string; why: string; filters: ProspectFilters; notes: string[] }
export interface Suggestion { reason: string; patch: Pick<ProspectFilters, 'jobTitles' | 'levels' | 'keywords'> }
export interface AgentPlan {
  objective: string;
  icp: { summary: string; buyerRoles: string[] };
  target: number;
  strategies: Strategy[];
  suggestions: Suggestion[];
  unsupported: Unsupported[];
  assumptions: string[];
  /** Fixed wording: what a run can and cannot do. */
  limits: string[];
}

export const PLAN_LIMITS = [
  'Runs people search on your own Apollo account (no Apollo credits). It finds people and their job titles, not email addresses.',
  'Searching businesses on a map (companies mode) is not run by the agent yet: use Find businesses below for that.',
  'The target is a goal. If the data source has fewer matches, you will see the real number.',
];

export const PLAN_SYSTEM = `You help a sales person plan prospecting. Turn their business objective into a prospecting plan. Reply with JSON only.
You may ONLY use these search filters; never invent one and never claim data exists that is not listed:
${CAPABILITY_TEXT}
Plan for PEOPLE search only (job titles, seniority, company size, place, keywords).

JSON shape:
{"icp":{"summary":string,"buyerRoles":string[]},"target":number|null,
"strategies":[{"name":string,"why":string,"industry":string|null,"location":{"locality":string,"type":"city"|"state"|"country"}|null,"employeesMin":number|null,"employeesMax":number|null,"levels":string[],"jobTitles":string[],"keywords":string[]}],
"suggestions":[{"reason":string,"levels":string[],"jobTitles":string[],"keywords":string[]}],
"unsupported":[{"ask":string,"reason":string}],"assumptions":string[]}
Rules: 1 to 3 strategies, from most specific to broader. "icp.summary" is one or two sentences describing who buys. Put industry words that are not in the industry list into "keywords" (for example "manufacturing"). "target" is the number of PEOPLE the user asked for, or null if they gave none. Put every part of the objective that cannot be searched (revenue, technologies, verified emails as a filter, ...) into "unsupported". "assumptions" lists anything you assumed (for example that "operations director" also means "head of operations"). Never state how many matching prospects exist.`;

export function planPrompt(objective: string): string {
  return `Objective: ${objective.slice(0, 800)}\n\nIndustries (optional field): ${INDUSTRIES.people.join('; ')}`;
}

const clip = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const list = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.map((x) => clip(x, n)).filter(Boolean).slice(0, max) : []);

export function clampTarget(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : DEFAULT_TARGET;
  return Math.min(MAX_TARGET, Math.max(MIN_TARGET, n));
}

export function validatePlan(objective: string, raw: unknown): AgentPlan {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const unsupported: Unsupported[] = [];
  const seen = new Set<string>();
  const addUnsupported = (u: Unsupported) => { const k = u.ask.toLowerCase(); if (!seen.has(k)) { seen.add(k); unsupported.push(u); } };
  for (const u of Array.isArray(o.unsupported) ? o.unsupported.slice(0, 10) : []) {
    const r = (u && typeof u === 'object' ? u : {}) as Record<string, unknown>;
    const ask = clip(r.ask, 120);
    if (ask) addUnsupported({ ask, reason: clip(r.reason, 200) || 'This is not available from the current data sources.' });
  }

  const strategies: Strategy[] = [];
  for (const s of (Array.isArray(o.strategies) ? o.strategies : []).slice(0, MAX_STRATEGIES + 2)) {
    if (strategies.length >= MAX_STRATEGIES) break;
    const r = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    const v = validateInterpretation({ ...r, mode: 'people', unsupported: [] });
    for (const u of v.unsupported) addUnsupported(u);
    if (!Object.keys(v.filters).length) continue;
    // A strategy that repeats an earlier one adds nothing.
    if (strategies.some((x) => JSON.stringify(x.filters) === JSON.stringify(v.filters))) continue;
    strategies.push({ id: `s${strategies.length + 1}`, name: clip(r.name, 60) || `Strategy ${strategies.length + 1}`, why: clip(r.why, 240), filters: v.filters, notes: v.notes });
  }

  const suggestions: Suggestion[] = [];
  for (const s of (Array.isArray(o.suggestions) ? o.suggestions : []).slice(0, 6)) {
    const r = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    const v = validateInterpretation({ mode: 'people', levels: r.levels, jobTitles: r.jobTitles, keywords: r.keywords, unsupported: [] });
    const patch: Suggestion['patch'] = {};
    if (v.filters.jobTitles?.length) patch.jobTitles = v.filters.jobTitles;
    if (v.filters.levels?.length) patch.levels = v.filters.levels;
    if (v.filters.keywords?.length) patch.keywords = v.filters.keywords;
    const reason = clip(r.reason, 200);
    if (reason && Object.keys(patch).length) suggestions.push({ reason, patch });
    if (suggestions.length >= 3) break;
  }

  const icp = (o.icp && typeof o.icp === 'object' ? o.icp : {}) as Record<string, unknown>;
  return {
    objective: objective.trim().slice(0, 800),
    icp: { summary: clip(icp.summary, 400), buyerRoles: list(icp.buyerRoles, 60, 8) },
    target: clampTarget(o.target),
    strategies, suggestions, unsupported,
    assumptions: list(o.assumptions, 200, 6),
    limits: PLAN_LIMITS,
  };
}

/** A suggestion merged into a strategy's filters: lists are added to, never replaced, and nothing is duplicated. */
export function applySuggestion(f: ProspectFilters, patch: Suggestion['patch']): ProspectFilters {
  const merge = <T extends string>(a?: T[], b?: T[]) => Array.from(new Set([...(a ?? []), ...(b ?? [])]));
  return { ...f, ...(patch.jobTitles ? { jobTitles: merge(f.jobTitles, patch.jobTitles) } : {}), ...(patch.levels ? { levels: merge(f.levels, patch.levels) } : {}), ...(patch.keywords ? { keywords: merge(f.keywords, patch.keywords) } : {}) };
}
