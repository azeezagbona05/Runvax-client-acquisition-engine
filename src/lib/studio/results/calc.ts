/** Pure arithmetic for the campaign results page. Every ratio returns null when it cannot honestly be worked out. */

export const RANGES = ['7', '30', '90', 'all'] as const;
export type Range = (typeof RANGES)[number];
export const parseRange = (v: unknown): Range => ((RANGES as readonly string[]).includes(v as string) ? (v as Range) : '30');
/** Start of the range in UTC, counting today as day one. Null = everything. */
export function since(range: Range, now = new Date()): Date | null {
  if (range === 'all') return null;
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - (Number(range) - 1));
  return d;
}

export const rate = (part: number, whole: number): number | null => (whole > 0 && part >= 0 && part <= whole ? part / whole : null);
export const costPer = (spend: number | null, count: number): number | null => (spend !== null && spend > 0 && count > 0 ? Math.round((spend / count) * 100) / 100 : null);

export const DIRECT = 'Direct or unknown';
export const sourceOf = (x: { utmSource: string | null; referrerHost: string | null }): string => x.utmSource || x.referrerHost || DIRECT;

export interface SourceRow { source: string; views: number; visitors: number; enquiries: number }
/** One row per traffic source, joining what was seen (views) with what was sent (enquiries). */
export function sourceRows(views: Array<{ utmSource: string | null; referrerHost: string | null; views: number; visitors: number }>, subs: Array<{ utmSource: string | null; referrerHost: string | null }>): SourceRow[] {
  const m = new Map<string, SourceRow>();
  const row = (s: string) => m.get(s) ?? m.set(s, { source: s, views: 0, visitors: 0, enquiries: 0 }).get(s)!;
  for (const v of views) { const r = row(sourceOf(v)); r.views += v.views; r.visitors += v.visitors; }
  for (const x of subs) row(sourceOf(x)).enquiries += 1;
  return Array.from(m.values()).sort((a, b) => b.enquiries - a.enquiries || b.views - a.views || a.source.localeCompare(b.source)).slice(0, 25);
}

export interface UtmRow { source: string; medium: string; campaign: string; content: string; term: string; enquiries: number }
export function utmRows(subs: Array<{ utmSource: string | null; utmMedium: string | null; utmCampaign: string | null; utmContent: string | null; utmTerm: string | null }>): UtmRow[] {
  const m = new Map<string, UtmRow>();
  for (const s of subs) {
    if (!(s.utmSource || s.utmMedium || s.utmCampaign || s.utmContent || s.utmTerm)) continue;
    const r = { source: s.utmSource ?? '', medium: s.utmMedium ?? '', campaign: s.utmCampaign ?? '', content: s.utmContent ?? '', term: s.utmTerm ?? '' };
    const k = JSON.stringify(r); const cur = m.get(k);
    if (cur) cur.enquiries += 1; else m.set(k, { ...r, enquiries: 1 });
  }
  return Array.from(m.values()).sort((a, b) => b.enquiries - a.enquiries).slice(0, 25);
}

const CURRENCIES = /^[A-Z]{3}$/;
/** Input for the spend box. An empty amount clears it. */
export function parseSpend(raw: unknown): { amount: number | null; currency: string | null } | { error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const a = typeof r.amount === 'number' ? String(r.amount) : typeof r.amount === 'string' ? r.amount.replace(/,/g, '').trim() : '';
  if (!a) return { amount: null, currency: null };
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(a)) return { error: 'Enter the amount as a number, for example 25000 or 149.50.' };
  const currency = typeof r.currency === 'string' ? r.currency.trim().toUpperCase() : '';
  if (!CURRENCIES.test(currency)) return { error: 'Choose a three-letter currency, for example NGN or USD.' };
  return { amount: Number(a), currency };
}
