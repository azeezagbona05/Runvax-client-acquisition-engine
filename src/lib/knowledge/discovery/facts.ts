import { scrubInstructions } from './guard';
import type { Readable } from './readable';

/**
 * Structured business facts. Two kinds of source, both deterministic: the page's JSON-LD / metadata, and plain patterns (phone numbers,
 * email addresses). The language-model extractor (llmFacts.ts) produces the same RawFact shape and goes through the same checks.
 * A fact always carries the text it came from; a fact without that is never stored.
 */
export const FACT_TYPES = ['business_name', 'description', 'phone', 'email', 'address', 'hours', 'service', 'product', 'price', 'policy', 'booking', 'team', 'faq'] as const;
export type FactType = typeof FACT_TYPES[number];
export interface FactValue { text: string; amount?: number; currency?: string }
export interface RawFact { type: FactType; subject: string | null; value: FactValue; evidence: string; via: 'jsonld' | 'meta' | 'pattern' | 'llm' }

const s = (v: unknown, max = 400): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '').replace(/\s+/g, ' ').trim().slice(0, max);
const arr = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const asObj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Every node of every JSON-LD block, including those inside @graph and nested lists. Depth and count are capped. */
export function jsonLdNodes(blocks: unknown[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || out.length > 400) return;
    if (Array.isArray(v)) { for (const x of v.slice(0, 200)) walk(x, depth + 1); return; }
    const o = asObj(v); if (!o) return;
    out.push(o);
    for (const k of ['@graph', 'mainEntity', 'itemListElement', 'hasOfferCatalog', 'makesOffer', 'offers', 'department', 'subOrganization', 'employee', 'member', 'acceptedAnswer', 'item', 'hasPart']) if (k in o) walk(o[k], depth + 1);
  };
  walk(blocks, 0); return out;
}
const typesOf = (o: Record<string, unknown>): string[] => arr(o['@type']).map((t) => s(t, 60));
const BUSINESS = /(?:Organization|LocalBusiness|Corporation|Store|Restaurant|Dentist|Physician|MedicalBusiness|MedicalClinic|Hospital|HealthAndBeautyBusiness|HairSalon|BeautySalon|DaySpa|AutoRepair|LegalService|Attorney|RealEstateAgent|AccountingService|FinancialService|ProfessionalService|HomeAndConstructionBusiness|Plumber|Electrician|Locksmith|Hotel|LodgingBusiness|GymOrHealthClub|FoodEstablishment|CafeOrCoffeeShop|Bakery|School|NGO|TravelAgency|VeterinaryCare|Pharmacy)$/;

const address = (a: unknown): string => {
  if (typeof a === 'string') return s(a, 300);
  const o = asObj(a); if (!o) return '';
  const country = asObj(o.addressCountry) ? s(asObj(o.addressCountry)!.name) : s(o.addressCountry, 60);
  return [o.streetAddress, o.addressLocality, o.addressRegion, o.postalCode, country].map((x) => s(x, 120)).filter(Boolean).join(', ');
};
const DAYS: Record<string, string> = { monday: 'Mon', tuesday: 'Tue', wednesday: 'Wed', thursday: 'Thu', friday: 'Fri', saturday: 'Sat', sunday: 'Sun' };
const day = (d: unknown) => { const k = s(d, 60).replace(/^.*\//, '').toLowerCase(); return DAYS[k] ?? s(d, 20); };
const hoursOf = (o: Record<string, unknown>): Array<{ text: string; evidence: string }> => {
  const out: Array<{ text: string; evidence: string }> = [];
  for (const spec of arr(o.openingHoursSpecification)) {
    const h = asObj(spec); if (!h) continue;
    const days = arr(h.dayOfWeek).map(day).filter(Boolean).join(', '); const opens = s(h.opens, 12), closes = s(h.closes, 12);
    if (days && opens && closes) out.push({ text: `${days} ${opens}–${closes}`, evidence: `openingHoursSpecification: ${days} ${opens}-${closes}` });
  }
  for (const h of arr(o.openingHours)) { const t = s(h, 120); if (t) out.push({ text: t, evidence: `openingHours: ${t}` }); }
  return out;
};
const price = (offer: unknown): { amount: number; currency: string } | null => {
  for (const x of arr(offer)) {
    const o = asObj(x); if (!o) continue;
    const raw = o.price ?? asObj(o.priceSpecification)?.price; const n = Number(typeof raw === 'string' ? raw.replace(/[^\d.]/g, '') : raw);
    if (Number.isFinite(n) && n >= 0 && raw !== '' && raw !== undefined) return { amount: n, currency: s(o.priceCurrency ?? asObj(o.priceSpecification)?.priceCurrency, 3).toUpperCase() };
  }
  return null;
};

export function factsFromStructured(page: Pick<Readable, 'jsonLd' | 'meta' | 'title'>): RawFact[] {
  const out: RawFact[] = []; let haveName = false;
  const add = (f: RawFact) => { if (f.value.text) out.push(f); };
  for (const o of jsonLdNodes(page.jsonLd)) {
    const t = typesOf(o); const name = s(o.name, 160);
    if (t.some((x) => BUSINESS.test(x))) {
      if (name) { haveName = true; add({ type: 'business_name', subject: null, value: { text: name }, evidence: `name: ${name}`, via: 'jsonld' }); }
      if (s(o.description)) add({ type: 'description', subject: null, value: { text: s(o.description, 500) }, evidence: `description: ${s(o.description, 300)}`, via: 'jsonld' });
      for (const p of arr(o.telephone)) if (s(p, 40)) add({ type: 'phone', subject: null, value: { text: s(p, 40) }, evidence: `telephone: ${s(p, 40)}`, via: 'jsonld' });
      for (const e of arr(o.email)) if (/@/.test(s(e))) add({ type: 'email', subject: null, value: { text: s(e, 120).replace(/^mailto:/i, '') }, evidence: `email: ${s(e, 120)}`, via: 'jsonld' });
      for (const a of arr(o.address)) { const t2 = address(a); if (t2) add({ type: 'address', subject: null, value: { text: t2 }, evidence: `address: ${t2}`, via: 'jsonld' }); }
      for (const h of hoursOf(o)) add({ type: 'hours', subject: null, value: { text: h.text }, evidence: h.evidence, via: 'jsonld' });
      if (s(o.priceRange, 40)) add({ type: 'price', subject: 'price range', value: { text: s(o.priceRange, 40) }, evidence: `priceRange: ${s(o.priceRange, 40)}`, via: 'jsonld' });
    } else if (t.includes('Service') || t.includes('Product') || t.includes('Offer') && name) {
      if (!name) continue;
      const type: FactType = t.includes('Product') ? 'product' : 'service'; const desc = s(o.description, 300);
      add({ type, subject: name, value: { text: desc ? `${name}: ${desc}` : name }, evidence: `name: ${name}`, via: 'jsonld' });
      const pr = price(o.offers ?? o);
      if (pr) add({ type: 'price', subject: name, value: { text: `${name}: ${pr.currency ? `${pr.currency} ` : ''}${pr.amount}`, amount: pr.amount, currency: pr.currency || undefined }, evidence: `price: ${pr.amount}${pr.currency ? ` ${pr.currency}` : ''}`, via: 'jsonld' });
    } else if (t.includes('Question')) {
      const q = s(o.name, 300); const a = s(asObj(o.acceptedAnswer)?.text, 800).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (q && a) add({ type: 'faq', subject: q, value: { text: a }, evidence: `Question: ${q}`, via: 'jsonld' });
    } else if (t.includes('Person') && name && s(o.jobTitle, 100)) {
      add({ type: 'team', subject: name, value: { text: `${name}, ${s(o.jobTitle, 100)}` }, evidence: `name: ${name}; jobTitle: ${s(o.jobTitle, 100)}`, via: 'jsonld' });
    }
  }
  if (!haveName && page.meta.siteName) add({ type: 'business_name', subject: null, value: { text: page.meta.siteName }, evidence: `og:site_name: ${page.meta.siteName}`, via: 'meta' });
  if (page.meta.description) add({ type: 'description', subject: null, value: { text: page.meta.description }, evidence: `meta description: ${page.meta.description.slice(0, 300)}`, via: 'meta' });
  return out;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const JUNK_EMAIL = /@(?:sentry|wixpress|example|domain|email|yourdomain|yoursite|test)\.|\.(?:png|jpe?g|gif|svg|webp)$|^(?:u00|x)[0-9a-f]{2}/i;
const PHONE = /(?<![\d/.-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{1,5}\)[\s.-]?)?\d[\d\s.-]{7,16}\d(?![\d/-])/g;
const PHONE_LABEL = /\b(?:tel|telephone|phone|call|ring|mobile|mob|whatsapp|text us|contact us on|reach us|fax)\b/i;

export const digitsOf = (v: string) => v.replace(/\D/g, '');

/** Phone numbers and email addresses written in the page text. A number needs a "call / tel / phone" label or a leading + so prices and dates are not mistaken for one. */
export function factsFromPatterns(text: string): RawFact[] {
  const out: RawFact[] = []; const seen = new Set<string>();
  for (const line of text.split('\n')) {
    const l = line.trim(); if (!l || l.length > 400) continue;
    for (const m of Array.from(l.matchAll(EMAIL))) { const e = m[0].toLowerCase().replace(/[.,;:]+$/, ''); if (JUNK_EMAIL.test(e) || !/^[a-z0-9][a-z0-9._%+-]*@/.test(e) || seen.has(`e:${e}`)) continue; seen.add(`e:${e}`); out.push({ type: 'email', subject: null, value: { text: e }, evidence: l.slice(0, 300), via: 'pattern' }); }
    for (const m of Array.from(l.matchAll(PHONE))) {
      const raw = m[0].trim(); const d = digitsOf(raw);
      if (d.length < 9 || d.length > 15 || !(raw.startsWith('+') || PHONE_LABEL.test(l)) || /^(?:19|20)\d{2}[\s.-]\d{2}[\s.-]\d{2}$/.test(raw) || seen.has(`p:${d.slice(-9)}`)) continue;
      seen.add(`p:${d.slice(-9)}`); out.push({ type: 'phone', subject: null, value: { text: raw }, evidence: l.slice(0, 300), via: 'pattern' });
    }
  }
  return out;
}

/** Keeps instruction-like sentences out of stored facts, and drops facts that are empty afterwards. Returns what was removed. */
export function scrubFacts(facts: RawFact[]): { facts: RawFact[]; flagged: string[] } {
  const flagged: string[] = []; const kept: RawFact[] = [];
  for (const f of facts) {
    const v = scrubInstructions(f.value.text); const subj = f.subject ? scrubInstructions(f.subject) : null; const ev = scrubInstructions(f.evidence);
    flagged.push(...v.flagged, ...(subj?.flagged ?? []), ...ev.flagged);
    if (!v.text.trim() || v.flagged.length || ev.flagged.length || (subj && subj.flagged.length)) continue; // a fact that contained an instruction is dropped whole, never half-kept
    kept.push(f);
  }
  return { facts: kept, flagged };
}

/** Lowercase with whitespace and ASCII punctuation removed. Letters of any script are kept, so values in Arabic or Chinese stay distinct. */
const stripPunct = (t: string) => t.toLowerCase().replace(/[\s!-\/:-@\[-`{-~\u2010-\u2027\u00a0-\u00bf]+/g, '');

/** How two values of the same kind of fact are compared: phone numbers by their last digits, prices by amount, everything else by letters and digits. */
export function valueKey(type: FactType, v: FactValue): string {
  if (type === 'phone') return digitsOf(v.text).slice(-9);
  if (type === 'email') return v.text.toLowerCase().trim();
  if (type === 'price') { const n = v.amount ?? Number((v.text.match(/(\d+(?:[.,]\d{1,2})?)/)?.[1] ?? '').replace(',', '.')); return Number.isFinite(n) ? `${n}${(v.currency ?? v.text.match(/[£$€]/)?.[0] ?? '').toLowerCase()}` : stripPunct(v.text); }
  return stripPunct(v.text);
}
export const subjectKey = (subject: string | null): string => stripPunct(subject ?? '').slice(0, 80);

/** Two facts about the same thing share a conflict key; a different value under the same key is a conflict. Types with no key never conflict. */
export function conflictKeyOf(type: FactType, subject: string | null): string | null {
  switch (type) {
    case 'business_name': case 'phone': case 'email': case 'address': return type;
    case 'hours': return `hours:${subjectKey(subject) || 'general'}`;
    case 'price': case 'policy': case 'faq': return subjectKey(subject) ? `${type}:${subjectKey(subject)}` : null;
    default: return null;
  }
}
