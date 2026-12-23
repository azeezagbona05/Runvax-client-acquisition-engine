/**
 * Ranks the people found at a business against the job titles the user asked for ("managing director in dental clinics").
 * Pure and offline: it only reorders people the lookup already returned and says which of them fit the request.
 */

export interface TitleTargets { jobTitles?: string[]; levels?: string[] }

/** Words that mean the same seniority level, so "c_level" also recognises "Chief Executive" or "Founder". */
const LEVEL_WORDS: Record<string, string[]> = {
  c_level: ['chief', 'ceo', 'cto', 'cfo', 'coo', 'cmo', 'founder', 'co-founder', 'owner', 'president', 'managing director', 'md', 'principal', 'proprietor'],
  vp_level: ['vp', 'vice president'],
  director_level: ['director', 'head of'],
  manager_level: ['manager', 'head of', 'lead'],
};

const norm = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9+&]+/g, ' ').trim()} `;

/** Every phrase worth matching a title against, lower-cased. Explicit titles come first and count for more. */
export function targetPhrases(t: TitleTargets): { exact: string[]; broad: string[] } {
  const exact = (t.jobTitles ?? []).map((x) => norm(x)).filter((x) => x.trim().length > 1);
  const broad = (t.levels ?? []).flatMap((l) => LEVEL_WORDS[l] ?? []).map(norm);
  return { exact, broad };
}

export const hasTargets = (t?: TitleTargets | null): boolean => !!t && ((t.jobTitles?.length ?? 0) > 0 || (t.levels?.length ?? 0) > 0);

/** 2 = the title contains a title they asked for, 1 = it fits the seniority they asked for, 0 = no fit. */
export function titleScore(title: string | undefined, t?: TitleTargets | null): 0 | 1 | 2 {
  if (!title || !t) return 0;
  const hay = norm(title);
  const { exact, broad } = targetPhrases(t);
  if (exact.some((x) => hay.includes(x))) return 2;
  if (broad.some((x) => hay.includes(x))) return 1;
  return 0;
}

/** Best fit first; people who tie keep the order the lookup gave them. */
export function rankPeople<P extends { title?: string }>(people: P[], t?: TitleTargets | null): P[] {
  if (!hasTargets(t)) return people;
  return people.map((p, i) => ({ p, i, s: titleScore(p.title, t) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.p);
}
