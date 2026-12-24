// Phase 2: what Google Search Console says about RUNVAX, turned into keyword opportunities and period comparisons.
// The functions here are pure so they can be tested; `searchPerformance` and `keywordIntel` fetch and call them.
import { searchQuery, type GscRow } from './google';
import { iso } from './metrics';
import { getAllPosts } from '@/lib/blog';

const DAY = 86_400_000;

/** Search Console lags about two days, so a window ends two days back. `prev` is the equal window before it. */
export function gscWindows(days: number, now = new Date()) {
  const end = new Date(Date.parse(`${iso(now)}T00:00:00Z`) - 2 * DAY);
  const start = new Date(end.getTime() - (days - 1) * DAY);
  const prevEnd = new Date(start.getTime() - DAY);
  const prevStart = new Date(prevEnd.getTime() - (days - 1) * DAY);
  return { from: iso(start), to: iso(end), prevFrom: iso(prevStart), prevTo: iso(prevEnd) };
}

export const ctr = (clicks: number, impressions: number) => (impressions ? clicks / impressions : 0);

/** A rough expected click-through rate by average position, from public industry curves. Used only to rank, never shown as fact. */
export function expectedCtr(position: number): number {
  if (position <= 1.5) return 0.28;
  if (position <= 2.5) return 0.15;
  if (position <= 3.5) return 0.10;
  if (position <= 5.5) return 0.06;
  if (position <= 10.5) return 0.025;
  if (position <= 20.5) return 0.008;
  return 0.002;
}

export interface Opportunity extends GscRow { ctr: number; extraClicks: number }

/** Queries ranking just off page one (positions 8-20) with real demand: the cheapest wins. */
export function strikingDistance(queries: GscRow[], minImpressions = 10): Opportunity[] {
  return queries
    .filter((q) => q.position >= 8 && q.position <= 20 && q.impressions >= minImpressions)
    .map((q) => ({ ...q, ctr: ctr(q.clicks, q.impressions), extraClicks: Math.round(q.impressions * (expectedCtr(5) - expectedCtr(q.position))) }))
    .sort((a, b) => b.impressions - a.impressions);
}

/** Queries on page one that are seen but rarely clicked: the title or description is probably not earning the click. */
export function lowClickThrough(queries: GscRow[], minImpressions = 30): Opportunity[] {
  return queries
    .filter((q) => q.position <= 10.5 && q.impressions >= minImpressions && ctr(q.clicks, q.impressions) < expectedCtr(q.position) / 2)
    .map((q) => ({ ...q, ctr: ctr(q.clicks, q.impressions), extraClicks: Math.round(q.impressions * expectedCtr(q.position) - q.clicks) }))
    .sort((a, b) => b.extraClicks - a.extraClicks);
}

export interface Mover { key: string; clicks: number; previousClicks: number; change: number; impressions: number; position: number }

/** Biggest changes in clicks between two periods, for queries or pages. */
export function movers(current: GscRow[], previous: GscRow[], limit = 8): { gained: Mover[]; lost: Mover[] } {
  const before = new Map(previous.map((r) => [r.key, r]));
  const keys = Array.from(new Set([...current.map((r) => r.key), ...previous.map((r) => r.key)]));
  const now = new Map(current.map((r) => [r.key, r]));
  const all: Mover[] = keys.map((key) => {
    const c = now.get(key); const p = before.get(key);
    return { key, clicks: c?.clicks ?? 0, previousClicks: p?.clicks ?? 0, change: (c?.clicks ?? 0) - (p?.clicks ?? 0), impressions: c?.impressions ?? 0, position: c?.position ?? p?.position ?? 0 };
  });
  return {
    gained: all.filter((m) => m.change > 0).sort((a, b) => b.change - a.change).slice(0, limit),
    lost: all.filter((m) => m.change < 0).sort((a, b) => a.change - b.change).slice(0, limit),
  };
}

export const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

export interface TargetKeyword { keyword: string; slug: string; title: string }

/** The keyword each live post is written for: its first tag. */
export function plannedKeywords(posts = getAllPosts()): TargetKeyword[] {
  const seen = new Set<string>();
  const out: TargetKeyword[] = [];
  for (const p of posts) {
    const kw = normalise(String(p.tags?.[0] ?? ''));
    if (!kw || seen.has(kw)) continue;
    seen.add(kw);
    out.push({ keyword: kw, slug: p.slug, title: p.title });
  }
  return out;
}

export interface TargetResult extends TargetKeyword { impressions: number; clicks: number; position: number | null; status: 'ranking' | 'seen' | 'no_data' }

/** For every planned keyword: do searches containing it show RUNVAX, and where? A match is a query containing all the keyword's words. */
export function trackTargets(targets: TargetKeyword[], queries: GscRow[]): TargetResult[] {
  const prepared = queries.map((q) => ({ q, words: new Set(normalise(q.key).split(' ')) }));
  return targets.map((t): TargetResult => {
    const need = t.keyword.split(' ');
    let impressions = 0; let clicks = 0; let weighted = 0;
    for (const { q, words } of prepared) {
      if (!need.every((w) => words.has(w))) continue;
      impressions += q.impressions; clicks += q.clicks; weighted += q.position * q.impressions;
    }
    const position = impressions ? weighted / impressions : null;
    return { ...t, impressions, clicks, position, status: !impressions ? 'no_data' : clicks ? 'ranking' : 'seen' };
  }).sort((a, b) => b.impressions - a.impressions);
}

/** Queries RUNVAX appears for that no post is written for: candidates for new content. */
export function contentGaps(queries: GscRow[], targets: TargetKeyword[], minImpressions = 5): GscRow[] {
  const kws = targets.map((t) => t.keyword.split(' '));
  return queries
    .filter((q) => q.impressions >= minImpressions)
    .filter((q) => { const w = new Set(normalise(q.key).split(' ')); return !kws.some((k) => k.every((x) => w.has(x))); })
    .sort((a, b) => b.impressions - a.impressions);
}

// ── Fetchers ──

const sum = (rows: GscRow[]) => {
  const clicks = rows.reduce((a, r) => a + r.clicks, 0);
  const impressions = rows.reduce((a, r) => a + r.impressions, 0);
  const position = impressions ? rows.reduce((a, r) => a + r.position * r.impressions, 0) / impressions : null;
  return { clicks, impressions, ctr: ctr(clicks, impressions), position };
};

export async function searchPerformance(days: number, now = new Date()) {
  const w = gscWindows(days, now);
  const [daily, prevDaily, queries, prevQueries, pages, prevPages, devices, countries] = await Promise.all([
    searchQuery(w.from, w.to, 'date'),
    searchQuery(w.prevFrom, w.prevTo, 'date'),
    searchQuery(w.from, w.to, 'query', 5000),
    searchQuery(w.prevFrom, w.prevTo, 'query', 5000),
    searchQuery(w.from, w.to, 'page', 1000),
    searchQuery(w.prevFrom, w.prevTo, 'page', 1000),
    searchQuery(w.from, w.to, 'device', 10),
    searchQuery(w.from, w.to, 'country', 10),
  ]);
  const pathOf = (r: GscRow) => ({ ...r, key: r.key.replace(/^https?:\/\/[^/]+/, '') || '/' });
  return {
    ...w,
    current: sum(daily), previous: sum(prevDaily),
    daily: daily.map((d) => ({ day: d.key, clicks: d.clicks, impressions: d.impressions, ctr: ctr(d.clicks, d.impressions) })),
    queryMovers: movers(queries, prevQueries),
    pageMovers: movers(pages.map(pathOf), prevPages.map(pathOf)),
    topPages: pages.map(pathOf).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 15),
    devices: devices.map((d) => ({ ...d, ctr: ctr(d.clicks, d.impressions) })),
    countries: countries.sort((a, b) => b.impressions - a.impressions).map((c) => ({ ...c, ctr: ctr(c.clicks, c.impressions) })),
    positionSpread: { top3: queries.filter((q) => q.position <= 3.5).length, top10: queries.filter((q) => q.position > 3.5 && q.position <= 10.5).length, top20: queries.filter((q) => q.position > 10.5 && q.position <= 20.5).length, beyond: queries.filter((q) => q.position > 20.5).length },
  };
}

export async function keywordIntel(days: number, now = new Date()) {
  const w = gscWindows(days, now);
  const queries = await searchQuery(w.from, w.to, 'query', 5000);
  const targets = plannedKeywords();
  const tracked = trackTargets(targets, queries);
  return {
    from: w.from, to: w.to, totalQueries: queries.length,
    striking: strikingDistance(queries).slice(0, 25),
    lowCtr: lowClickThrough(queries).slice(0, 25),
    gaps: contentGaps(queries, targets).slice(0, 25),
    tracked: tracked.slice(0, 60),
    plannedCount: targets.length,
    summary: { ranking: tracked.filter((t) => t.status === 'ranking').length, seen: tracked.filter((t) => t.status === 'seen').length, noData: tracked.filter((t) => t.status === 'no_data').length },
  };
}
