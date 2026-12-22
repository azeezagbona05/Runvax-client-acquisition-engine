import { htmlToText } from '@/lib/agents/html';
import { containment, jaccard, norm, shingles, tokenSet } from './similar';

/**
 * The quality review. Deterministic on purpose: the same article always gets the same verdict, it costs nothing, and a model cannot talk
 * its way past it. It can PROVE some problems (invented statistics, copied text, keyword stuffing, missing metadata) and it can only
 * FLAG others (factual accuracy beyond what the organization's own material supports): it never claims to have verified the truth.
 * An article passes when nothing blocking fails and the score is at least 70. Autopilot publishes only passed articles.
 */
export interface ReviewInput { title: string; excerpt: string; contentHtml: string; seoTitle?: string | null; metaDescription?: string | null; primaryKeyword?: string | null; featuredImageUrl?: string | null; featuredImageAlt?: string | null; source: string }
export interface ReviewCtx {
  businessName: string; about: string; keywords: string[]; topic: string;
  /** Everything the organization has actually told us (website knowledge, the brief). Numbers and claims must be traceable to it. */
  sourceText: string;
  existing: Array<{ title: string; text: string }>;
  pages: Array<{ url: string; title: string | null }>;
  siteHosts: string[];
}
export interface Check { id: string; label: string; status: 'pass' | 'warn' | 'fail'; blocker: boolean; detail: string }
export interface QualityReport { version: 1; passed: boolean; score: number; reviewedAt: string; checks: Check[]; suggestions: { internalLinks: Array<{ url: string; title: string }> }; revisions: number; stale?: boolean }

export const PASS_SCORE = 70;
const CLICHES = ["in today's fast-paced", 'fast-paced world', 'in the ever-evolving', 'ever-changing landscape', 'delve', 'game-changer', 'game changer', 'unlock the power', 'unleash', 'in conclusion', 'look no further', 'take it to the next level', 'revolutionize', 'cutting-edge', 'seamless', 'tapestry', 'navigate the complexities', "it's important to note", 'in the realm of'];
const words = (t: string) => t.split(/\s+/).filter(Boolean);
const syll = (w: string) => Math.max(1, (w.toLowerCase().replace(/e$/, '').match(/[aeiouy]+/g) ?? []).length);
const digitsOf = (s: string) => s.replace(/[^\d.]/g, '').replace(/\.$/, '');

/** Statistics, prices, amounts and "studies show" claims that nothing the organization supplied supports. */
export function unsupportedClaims(text: string, source: string): string[] {
  const src = norm(source).replace(/,/g, ''); const srcRaw = source.toLowerCase().replace(/,/g, ''); const out: string[] = [];
  const numeric = text.match(/(?:[$€£₦]\s?\d[\d,.]*(?:\s?(?:k|m|million|billion))?|\b\d[\d,.]*\s?(?:%|(?:percent|per cent|usd|ngn|naira|dollars|euros|pounds)\b)|\b(?:over|more than|nearly|almost|around|about|up to|at least)\s+\d[\d,]*\b)/gi) ?? [];
  for (const m of numeric) { const d = digitsOf(m); if (d && !srcRaw.includes(d) && !src.includes(d)) out.push(m.trim()); }
  const phrases = text.match(/\b(?:studies (?:show|have shown|prove|found)|research (?:shows|proves|indicates|suggests)|according to (?:a |the |recent )?(?:study|survey|report|research|experts)|experts (?:say|agree|recommend)|statistics show|surveys? (?:found|show))\b/gi) ?? [];
  for (const m of phrases) out.push(m);
  const claims = text.match(/\b(?:award[- ]winning|our clients say|customers say|rated (?:#|number )?1|#1|number one|best in (?:the )?(?:city|country|world|class|industry)|guarantee[ds]?|100% satisfaction|certified|accredited|ISO \d+)\b/gi) ?? [];
  for (const m of claims) if (!srcRaw.includes(m.toLowerCase())) out.push(m);
  const quotes = text.match(/["“][^"”]{25,}["”]\s*[-—–]\s*[A-Z][a-z]+/g) ?? []; for (const q of quotes) out.push(`quote: ${q.slice(0, 40)}…`);
  return Array.from(new Set(out));
}

export function reviewArticle(a: ReviewInput, ctx: ReviewCtx, o: { revisions?: number } = {}): QualityReport {
  const checks: Check[] = []; const add = (id: string, label: string, status: Check['status'], detail: string, blocker = false) => checks.push({ id, label, status, blocker: status === 'fail' && blocker, detail });
  const text = htmlToText(a.contentHtml); const w = words(text); const n = w.length;
  const h2 = (a.contentHtml.match(/<h2\b/gi) ?? []).length; const firstH3 = a.contentHtml.search(/<h3\b/i); const firstH2 = a.contentHtml.search(/<h2\b/i);

  if (a.source === 'rules') add('origin', 'Written by a person or AI', 'fail', 'This article came from a generic template, not a real writer. A person must write or rewrite it.', true);

  // Structure
  if (n < 250) add('length', 'Enough substance', 'fail', `Only ${n} words. Thin articles do not help readers or search.`, true);
  else if (n < 400) add('length', 'Enough substance', 'warn', `${n} words: short, but acceptable if it fully answers the question.`);
  else add('length', 'Enough substance', 'pass', `${n} words.`);
  if (h2 < 2) add('headings', 'Heading structure', 'fail', 'Use at least two H2 sections so the article is easy to scan.', true);
  else if (firstH3 !== -1 && (firstH2 === -1 || firstH3 < firstH2)) add('headings', 'Heading structure', 'warn', 'An H3 appears before the first H2. Keep headings in order.');
  else add('headings', 'Heading structure', 'pass', `${h2} H2 sections.`);

  // Metadata
  const st = (a.seoTitle ?? '').trim(), md = (a.metaDescription ?? '').trim();
  if (!st || !md || !a.excerpt.trim()) add('metadata', 'SEO metadata', 'fail', [!st && 'SEO title missing', !md && 'meta description missing', !a.excerpt.trim() && 'excerpt missing'].filter(Boolean).join(', ') + '.', true);
  else if (st.length > 65 || md.length < 70 || md.length > 165) add('metadata', 'SEO metadata', 'warn', `SEO title ${st.length} characters (aim for 65 or fewer); meta description ${md.length} (aim for 70 to 160).`);
  else add('metadata', 'SEO metadata', 'pass', 'SEO title, meta description and excerpt are set.');

  // Keyword use and intent
  const kw = norm(a.primaryKeyword ?? '');
  if (!kw) add('keyword', 'Primary keyword', 'fail', 'No primary keyword is set.', true);
  else {
    const body = ' ' + norm(text) + ' '; const count = body.split(' ' + kw + ' ').length - 1; const kwWords = kw.split(' ').length;
    const density = n ? (count * kwWords) / n : 0; const early = norm(a.title + ' ' + w.slice(0, 120).join(' '));
    const aligned = early.includes(kw) || Array.from(tokenSet(kw)).every((t) => tokenSet(early).has(t));
    if (density > 0.03) add('keyword', 'Keyword use', 'fail', `The keyword "${a.primaryKeyword}" makes up ${(density * 100).toFixed(1)}% of the words. That reads as stuffing; keep it under 3%.`, true);
    else if (!aligned) add('keyword', 'Search intent', 'fail', `The article does not address "${a.primaryKeyword}" in its title or opening, so it may not match what searchers want.`, true);
    else add('keyword', 'Keyword use', count ? 'pass' : 'warn', count ? `Used ${count} time${count === 1 ? '' : 's'} (${(density * 100).toFixed(1)}%).` : 'Covered by its words, but the exact phrase is not used in the body.');
  }

  // Relevance to the organization and topic
  const topicTokens = tokenSet(`${ctx.topic} ${a.primaryKeyword ?? ''}`); const art = tokenSet(`${a.title} ${text}`);
  let hit = 0; topicTokens.forEach((t) => { if (art.has(t)) hit++; });
  const cover = topicTokens.size ? hit / topicTokens.size : 1;
  if (cover < 0.6) add('relevance', 'Relevance to the topic', 'fail', 'The article barely covers the topic it was written for.', true);
  else {
    const brand = tokenSet(`${ctx.businessName} ${ctx.keywords.join(' ')}`); let b = 0; brand.forEach((t) => { if (art.has(t)) b++; });
    add('relevance', 'Relevance to the business', brand.size && !b ? 'warn' : 'pass', brand.size && !b ? 'Nothing ties the article to this business or its keywords.' : 'Covers the topic and relates to the business.');
  }

  // Originality: against the organization's own existing articles
  const mine = shingles(text); let worst = 0, dupOf = '';
  for (const e of ctx.existing) {
    const t = jaccard(tokenSet(a.title), tokenSet(e.title)); const c = Math.max(containment(mine, shingles(e.text)), t >= 0.8 ? 1 : 0);
    if (c > worst) { worst = c; dupOf = e.title; }
  }
  if (worst >= 0.4) add('duplication', 'Originality', 'fail', `Too close to your existing article "${dupOf.slice(0, 80)}". Pick a different angle instead of a near-copy.`, true);
  else add('duplication', 'Originality', 'pass', ctx.existing.length ? 'Not a near-copy of any existing article.' : 'No other articles to compare with yet.');

  // Claims we cannot trace to the organization's material
  const claims = unsupportedClaims(`${a.title}. ${text}`, `${ctx.sourceText} ${ctx.about}`);
  if (claims.length && a.source === 'manual') add('claims', 'Facts and claims', 'warn', `This article states figures or claims that are not in your saved business material: ${claims.slice(0, 4).join('; ')}. They come from you, so make sure each one is accurate and can be backed up.`);
  else if (claims.length) add('claims', 'Facts and claims', 'fail', `These are not in the material your business supplied, so they may be invented: ${claims.slice(0, 4).join('; ')}. Remove them or add the real source.`, true);
  else add('claims', 'Facts and claims', 'pass', 'No statistics, prices, awards or "studies show" claims without support in your material. (This cannot prove every statement is true: a person should still read it.)');

  // Links: an AI article may only link to the business's own site or to something it supplied
  if (a.source === 'ai') {
    const bad = Array.from(a.contentHtml.matchAll(/href="https?:\/\/([^/"]+)/gi)).map((m) => m[1].replace(/^www\./, '').toLowerCase()).filter((h) => !ctx.siteHosts.some((s) => h === s || h.endsWith('.' + s)) && !ctx.sourceText.toLowerCase().includes(h));
    if (bad.length) add('links', 'References', 'fail', `Links to ${Array.from(new Set(bad)).slice(0, 3).join(', ')} were not supplied by your business and cannot be checked.`, true);
  }

  // Readability
  const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.length > 3); const avg = sentences.length ? n / sentences.length : n;
  const flesch = n ? 206.835 - 1.015 * avg - 84.6 * (w.reduce((s, x) => s + syll(x), 0) / n) : 0;
  if (avg > 32) add('readability', 'Readability', 'fail', `Sentences average ${avg.toFixed(0)} words. Break them up.`, true);
  else if (avg > 24 || flesch < 30) add('readability', 'Readability', 'warn', `Sentences average ${avg.toFixed(0)} words (reading ease ${Math.round(flesch)}). Shorter is easier.`);
  else add('readability', 'Readability', 'pass', `Sentences average ${avg.toFixed(0)} words (reading ease ${Math.round(flesch)}).`);

  // Image
  if (a.featuredImageUrl && !(a.featuredImageAlt ?? '').trim()) add('image', 'Image and alt text', 'fail', 'The featured image needs alt text.', true);
  else add('image', 'Image and alt text', a.featuredImageUrl ? 'pass' : 'warn', a.featuredImageUrl ? 'Featured image has alt text.' : 'No featured image yet. Add one before publishing if your blog shows images.');

  // Brand and voice
  const lower = text.toLowerCase(); const clich = CLICHES.filter((c) => lower.includes(c)); const mentions = ctx.businessName ? lower.split(ctx.businessName.toLowerCase()).length - 1 : 0;
  if (/\bas an ai\b|\blanguage model\b|\bI am an ai\b/i.test(text)) add('brand', 'Brand voice', 'fail', 'The text refers to itself as an AI.', true);
  else if (clich.length >= 6) add('brand', 'Brand voice', 'fail', `Sounds like filler: ${clich.slice(0, 4).join(', ')}.`, true);
  else if (clich.length >= 3 || mentions > 3) add('brand', 'Brand voice', 'warn', clich.length >= 3 ? `Stock phrases: ${clich.slice(0, 3).join(', ')}.` : `${ctx.businessName} is mentioned ${mentions} times. Keep the selling light.`);
  else add('brand', 'Brand voice', 'pass', 'Natural voice, light on selling.');

  // Internal linking: suggestions only. The article is never rewritten to add links.
  const used = tokenSet(`${a.title} ${text}`);
  const internal = ctx.pages.map((p) => ({ p, s: Array.from(tokenSet(p.title ?? '')).filter((t) => used.has(t)).length })).filter((x) => x.s >= 2).sort((x, y) => y.s - x.s).slice(0, 5).map((x) => ({ url: x.p.url, title: x.p.title ?? x.p.url }));
  add('internal', 'Internal linking', 'pass', internal.length ? `${internal.length} page${internal.length === 1 ? '' : 's'} on your site this article could link to.` : 'No related pages on your site were found to link to.');

  const fails = checks.filter((c) => c.blocker).length, warns = checks.filter((c) => c.status === 'warn').length;
  const score = Math.max(0, 100 - fails * 20 - warns * 5);
  return { version: 1, passed: fails === 0 && score >= PASS_SCORE, score, reviewedAt: new Date().toISOString(), checks, suggestions: { internalLinks: internal }, revisions: o.revisions ?? 0 };
}

/** What to tell the writer when asking for a revision: only the blocking problems, in plain words. */
export const revisionNotes = (r: QualityReport) => r.checks.filter((c) => c.blocker).map((c) => `${c.label}: ${c.detail}`);
