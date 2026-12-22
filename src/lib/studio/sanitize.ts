import { CHANNELS, LIMITS, OBJECTIVES, type Channel, type Objective, type PlatformVariant, type StudioAdContent, type StudioBrief, type StudioStrategy } from './types';

const CTRL = new RegExp('[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u200B-\\u200F\\u2028-\\u202E]', 'g');
export const cleanLine = (v: unknown, max: number): string => str(v, max);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/<[^>]*>/g, '').replace(CTRL, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const list = (v: unknown, n: number, max: number): string[] => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);

export const isObjective = (v: unknown): v is Objective => typeof v === 'string' && (OBJECTIVES as readonly string[]).includes(v);

export function sanitizeBrief(raw: unknown): StudioBrief {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { business: str(r.business, 160), offer: str(r.offer, 300), objective: isObjective(r.objective) ? r.objective : 'enquiries', location: str(r.location, 160), audience: str(r.audience, 300), notes: str(r.notes, 600) };
}

/** Facts the user did not give us are never invented, so a brief missing these gets a question in the UI instead. */
export function missingFromBrief(b: StudioBrief): string[] {
  const m: string[] = [];
  if (!b.business) m.push('Business name');
  if (!b.offer) m.push('What you are promoting');
  if (!b.audience) m.push('Who the customers are');
  if (!b.location) m.push('Where you want customers from');
  return m;
}

// Claims the model must not make up. A string is removed when it contains one of these and the same text is not in what the user wrote.
const CLAIM_WORDS = /\b(award[- ]?winning|certified|accredited|guarantee[sd]?|money[- ]back|best in|#\s?1|number one|no\.? ?1|testimonial|rated|five[- ]star|5[- ]star|trusted by|thousands of|millions of|clients? love|as seen on)\b/i;
const NUMBER_CLAIM = /(?:[$€£₦]\s?\d[\d,.]*)|(?:\b\d[\d,.]*\s?(?:%|percent|ngn|naira|usd|dollars|k\b))|(?:\b\d+\+?\s+(?:years|clients|customers|patients|reviews|stars|branches|locations)\b)|(?:\bfree\b)|(?:\b\d+\s?%\s?off\b)/i;

/** Does this text claim something (a price, number, award, guarantee, testimonial) that the user's own words do not contain? */
export function unsupportedClaim(text: string, userText: string): boolean {
  const u = userText.toLowerCase(); const t = text.toLowerCase();
  const hit = (re: RegExp) => { const m = t.match(re); return m ? !u.includes(m[0].toLowerCase()) : false; };
  return hit(CLAIM_WORDS) || hit(NUMBER_CLAIM);
}

export function sanitizeStrategy(raw: unknown, fallbackObjective: Objective): StudioStrategy {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const channels = (Array.isArray(r.channels) ? r.channels : []).map((c) => {
    const o = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
    return { channel: o.channel as Channel, why: str(o.why, 240) };
  }).filter((c) => (CHANNELS as readonly string[]).includes(c.channel)).slice(0, 4);
  return {
    name: str(r.name, 160) || 'Untitled campaign', objective: isObjective(r.objective) ? r.objective : fallbackObjective, audience: str(r.audience, 300),
    geo: list(r.geo, 8, 80), painPoints: list(r.painPoints, 6, 200), valueProposition: str(r.valueProposition, 300), cta: str(r.cta, 40), channels, messaging: list(r.messaging, 6, 200),
  };
}

function variant(raw: unknown, ch: Channel): PlatformVariant | null {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const v = { primaryText: str(o.primaryText, 600), headline: str(o.headline, 120), description: str(o.description, 200), cta: str(o.cta, 40) };
  if (!v.headline && !v.primaryText) return null;
  if (ch === 'google' && (v.headline.length > LIMITS.googleHeadline || v.description.length > LIMITS.googleDescription)) return null;
  if (ch === 'meta' && v.headline.length > LIMITS.metaHeadlineMax) return null;
  return v;
}

/** Cleans the ad content and drops any line that makes a claim the user did not supply (see unsupportedClaim). */
export function sanitizeAdContent(raw: unknown, userText: string): { content: StudioAdContent; dropped: number } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  let dropped = 0;
  const keep = (arr: string[]) => arr.filter((s) => { if (unsupportedClaim(s, userText)) { dropped++; return false; } return true; });
  const platforms: StudioAdContent['platforms'] = {};
  const p = (r.platforms && typeof r.platforms === 'object' ? r.platforms : {}) as Record<string, unknown>;
  for (const ch of CHANNELS) {
    const src = (p[ch] && typeof p[ch] === 'object' ? p[ch] : {}) as Record<string, unknown>;
    const variants = (Array.isArray(src.variants) ? src.variants : []).map((x) => variant(x, ch)).filter((x): x is PlatformVariant => !!x)
      .filter((v) => { if (unsupportedClaim(`${v.primaryText} ${v.headline} ${v.description}`, userText)) { dropped++; return false; } return true; }).slice(0, 4);
    if (variants.length) platforms[ch] = { variants };
  }
  const content: StudioAdContent = {
    primaryText: keep(list(r.primaryText, 5, 600)), headlines: keep(list(r.headlines, 10, 120)), descriptions: keep(list(r.descriptions, 6, 200)), ctas: list(r.ctas, 6, 40),
    creativeConcepts: keep(list(r.creativeConcepts, 5, 400)), imagePrompts: list(r.imagePrompts, 5, 500), videoConcepts: keep(list(r.videoConcepts, 4, 500)), platforms,
  };
  return { content, dropped };
}
