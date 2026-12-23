import crypto from 'node:crypto';

const STOP = new Set('the and for with that this from your you are was were has have had not but can will what when where which who how why about into over than then they them their our out any all its it is in on at to of a an as by be or if so do does did more most very just also'.split(' '));
export const norm = (s: string) => s.toLowerCase().replace(/&amp;/g, ' ').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const stem = (w: string) => (w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
export const tokens = (s: string): string[] => norm(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w)).map(stem);
export const tokenSet = (s: string) => new Set(tokens(s));

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0; a.forEach((x) => { if (b.has(x)) inter++; });
  return inter / (a.size + b.size - inter);
}
/** The same idea, worded differently ("cost of dental implants" / "dental implants cost"), gets the same key. */
export const dedupeKey = (topic: string) => crypto.createHash('sha1').update(Array.from(tokenSet(topic)).sort().join(' ')).digest('hex');
export const nearDuplicate = (a: string, b: string, at = 0.6) => jaccard(tokenSet(a), tokenSet(b)) >= at;

export function shingles(text: string, n = 5): Set<string> {
  const w = norm(text).split(' ').filter(Boolean); const out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' '));
  return out;
}
/** Share of `a`'s phrases that also appear in `b`: catches an article that is mostly a copy of another one. */
export function containment(a: Set<string>, b: Set<string>): number {
  if (!a.size) return 0;
  let inter = 0; a.forEach((x) => { if (b.has(x)) inter++; });
  return inter / a.size;
}
