/**
 * Running a plan and qualifying what comes back. The search itself is injected, so the same code runs against the real people-search
 * endpoint in the browser and a fake in tests. Nothing here invents a person: every candidate is one the data source returned.
 */
import { titleScore, type TitleTargets } from '../titleMatch';
import type { ProspectFilters } from '../capabilities';
import type { Strategy } from './plan';

export interface Hit { providerId: string; firstName: string | null; lastNameMasked: string | null; title: string | null; company: { name: string | null }; has: { email: boolean; directPhone: boolean } }
export interface SearchPage { hits: Hit[]; total: number | null }
export type SearchFn = (filters: ProspectFilters, page: number) => Promise<{ ok: true; data: SearchPage } | { ok: false; status: number; message: string; needsKey?: boolean }>;

export type Fit = 'strong' | 'possible' | 'weak';
export interface Candidate { hit: Hit; fit: Fit; strategy: string; reason: string }

/** Fit from what Apollo returned: the title. Company size, industry and place are filtered by the search but not returned, so they cannot be re-checked here. */
export function qualify(hit: Hit, filters: ProspectFilters): { fit: Fit; reason: string } {
  const t: TitleTargets = { jobTitles: filters.jobTitles, levels: filters.levels };
  if (!hit.title) return { fit: 'weak', reason: 'No job title on record.' };
  if (!t.jobTitles?.length && !t.levels?.length) return { fit: 'possible', reason: 'No title was asked for, so the title is not checked.' };
  const s = titleScore(hit.title, t);
  if (s === 2) return { fit: 'strong', reason: `Title "${hit.title}" matches a title you asked for.` };
  if (s === 1) return { fit: 'possible', reason: `Title "${hit.title}" fits the seniority you asked for.` };
  return { fit: 'weak', reason: `Title "${hit.title}" does not match the titles or seniority asked for.` };
}

export interface StepReport { id: string; name: string; state: 'waiting' | 'running' | 'done' | 'failed' | 'skipped'; pages: number; seen: number; added: number; total: number | null; message?: string }
export interface RunReport {
  steps: StepReport[]; candidates: Candidate[]; target: number;
  /** Why it stopped, in plain words. */
  stopped: 'target_reached' | 'no_more_results' | 'page_limit' | 'canceled' | 'error';
  message: string;
}
export const PAGE_SIZE = 100;
export const MAX_PAGES_PER_STEP = 5;

/**
 * Runs the strategies in order, page by page, until the target number of strong or possible people is reached.
 * People are de-duplicated by the provider's id across strategies, so a person found twice counts once. Stops on the first hard error.
 */
export async function runPlan(o: { strategies: Strategy[]; target: number; search: SearchFn; onProgress?: (r: RunReport) => void; isCanceled?: () => boolean }): Promise<RunReport> {
  const report: RunReport = { steps: o.strategies.map((s) => ({ id: s.id, name: s.name, state: 'waiting', pages: 0, seen: 0, added: 0, total: null })), candidates: [], target: o.target, stopped: 'no_more_results', message: '' };
  const have = new Set<string>();
  const good = () => report.candidates.filter((c) => c.fit !== 'weak').length;
  const push = () => o.onProgress?.({ ...report, steps: report.steps.map((x) => ({ ...x })), candidates: [...report.candidates] });
  const finish = (stopped: RunReport['stopped'], message: string) => { report.stopped = stopped; report.message = message; push(); return report; };

  for (let i = 0; i < o.strategies.length; i++) {
    const st = o.strategies[i]; const step = report.steps[i];
    if (good() >= o.target) { step.state = 'skipped'; continue; }
    step.state = 'running'; push();
    for (let page = 1; page <= MAX_PAGES_PER_STEP; page++) {
      if (o.isCanceled?.()) { step.state = 'skipped'; return finish('canceled', `Stopped. ${good()} suitable people found so far.`); }
      const r = await o.search(st.filters, page);
      if (!r.ok) { step.state = 'failed'; step.message = r.message; return finish('error', r.message); }
      step.pages = page; step.total = r.data.total;
      for (const h of r.data.hits) {
        step.seen++;
        if (have.has(h.providerId)) continue;
        have.add(h.providerId);
        const q = qualify(h, st.filters);
        report.candidates.push({ hit: h, fit: q.fit, strategy: st.name, reason: q.reason });
        if (q.fit !== 'weak') step.added++;
      }
      push();
      if (good() >= o.target) break;
      if (r.data.hits.length < PAGE_SIZE || (r.data.total != null && page * PAGE_SIZE >= r.data.total)) break;
    }
    step.state = 'done';
  }
  if (good() >= o.target) return finish('target_reached', `Reached your target of ${o.target}.`);
  const capped = report.steps.some((s) => s.state === 'done' && s.pages >= MAX_PAGES_PER_STEP && s.total != null && s.total > s.pages * PAGE_SIZE);
  return finish(capped ? 'page_limit' : 'no_more_results', capped
    ? `Found ${good()} suitable people of the ${o.target} you aimed for. The agent reads at most ${MAX_PAGES_PER_STEP * PAGE_SIZE} results per strategy, and more matches exist. Narrow the filters to reach them.`
    : `Found ${good()} suitable people of the ${o.target} you aimed for. The data source has no more matches for these strategies.`);
}
