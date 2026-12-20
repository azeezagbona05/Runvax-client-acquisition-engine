import { chunkText } from '../text';
import { contentHash } from './urls';
import { scrubInstructions } from './guard';
import type { Facet } from './urls';

/** Splits a page's readable text into searchable pieces, tags what each is about, and removes pieces that repeat. Pure. */
export interface PageChunk { label: string; text: string; facet: Facet; hash: string }

const CURRENCY = /[£$€]\s?\d|\b\d+(?:[.,]\d{1,2})?\s?(?:usd|gbp|eur|ngn|cad|aud|pounds?|dollars?|euros?|naira)\b/i;
const HOURS = /\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\b[^.\n]{0,30}\b\d{1,2}(?::\d{2})?\s?(?:am|pm)?\b|\b(?:open|opening hours|hours of operation|closed)\b[^.\n]{0,60}\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b|\b24\s?\/\s?7\b|\b24 hours\b/i;
const CONTACT = /@[a-z0-9-]+\.[a-z]{2,}|\b(?:tel|phone|call us|whatsapp)\b|\+\d[\d\s().-]{8,}/i;
const LOCATION = /\b(?:our (?:address|location)|find us|visit us|directions|parking|nearest (?:station|tube)|located (?:at|in|on))\b|\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b|\b\d{5}(?:-\d{4})?\b/;
const POLICY = /\b(?:cancellation|refund|return|warranty|guarantee|privacy|terms|late fee|no-show|deposit|insurance|shipping|delivery)\b[^.\n]{0,80}\b(?:policy|policies|within|days?|hours?|accept|covered|free|fee|charge)\b/i;
const FAQ = /^\s*(?:q:|question:|faq)|\?\s*\n[A-Z]/m;
const BOOKING = /\b(?:book(?:ing)?|appointments?|reserve|reservations?|schedule a|consultation)\b/i;

/** What a piece of text is about. The page's own subject (from its URL) is the default; clear evidence in the text can override it. */
export function classifyFacet(text: string, pageFacet: Facet): Facet {
  const score: Partial<Record<Facet, number>> = {};
  const bump = (f: Facet, n = 1) => { score[f] = (score[f] ?? 0) + n; };
  if (CURRENCY.test(text)) bump('pricing', 2);
  if (HOURS.test(text)) bump('hours', 2);
  if (CONTACT.test(text)) bump('contact', 2);
  if (POLICY.test(text)) bump('policy', 2);
  if (FAQ.test(text)) bump('faq', 2);
  if (LOCATION.test(text)) bump('location', 1);
  if (BOOKING.test(text)) bump('booking', 1);
  if (pageFacet !== 'general') bump(pageFacet, 1);
  const best = (Object.entries(score) as Array<[Facet, number]>).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 2 ? best[0] : pageFacet;
}

const norm = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();
const shingles = (t: string) => { const w = norm(t).split(' '); const out = new Set<string>(); for (let i = 0; i + 3 <= w.length; i++) out.add(w.slice(i, i + 3).join(' ')); return out; };
/** Symmetric overlap: a chunk is a near-copy only if the two are about the same size and share nearly everything, so a chunk that adds new information is never dropped. */
const similar = (a: Set<string>, b: Set<string>) => { if (!a.size || !b.size) return false; let n = 0; for (const x of Array.from(a)) if (b.has(x)) n++; return n / (a.size + b.size - n) >= 0.9; };
/** A paragraph repeated within the page (a banner, a repeated call to action) is kept once. */
const uniqueParagraphs = (t: string) => { const seen = new Set<string>(); let n = 0; return { text: t.split(/\n{2,}/).filter((p) => { const k = norm(p); if (k.length < 40) return true; if (seen.has(k)) { n++; return false; } seen.add(k); return true; }).join('\n\n'), removed: n }; };

export function buildChunks(page: { url: string; title: string; text: string; facet: Facet }, existingHashes: ReadonlySet<string> = new Set()): { chunks: PageChunk[]; flagged: string[]; duplicates: number } {
  const scrubbed = scrubInstructions(page.text); const uniq = uniqueParagraphs(scrubbed.text);
  const label = page.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 190);
  const seen = new Set<string>(existingHashes); const kept: Array<{ chunk: PageChunk; sh: Set<string> }> = []; let duplicates = uniq.removed;
  for (const raw of chunkText(uniq.text)) {
    const text = page.title && !raw.startsWith(page.title) && kept.length === 0 ? `${page.title}\n${raw}` : raw;
    const hash = contentHash(norm(raw)); const sh = shingles(raw);
    if (seen.has(hash) || kept.some((k) => similar(k.sh, sh))) { duplicates++; continue; }
    seen.add(hash); kept.push({ chunk: { label, text, facet: classifyFacet(raw, page.facet), hash }, sh });
  }
  return { chunks: kept.map((k) => k.chunk), flagged: scrubbed.flagged, duplicates };
}
