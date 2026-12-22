import { prisma } from '@/lib/prisma';
import { aiConfigured, aiJson, fence, JSON_ONLY, NoAi, UNTRUSTED_RULE } from '@/lib/content/ai';
import type { OrgContext } from '@/lib/content/context';
import { dedupeKey, nearDuplicate, tokenSet, tokens } from '@/lib/content/similar';
import type { PageFacts } from './parse';

/**
 * Keyword intelligence from what is actually known: the business's own words, its website, its articles. There is NO search-volume or
 * competition data here (none is connected), so no such number is ever shown. A suggestion says where it came from; coverage says whether
 * something on the site already targets it. Real performance arrives with Search Console.
 */
export type Intent = 'informational' | 'commercial' | 'transactional' | 'navigational' | 'local';
export type Kind = 'head' | 'longtail' | 'question' | 'local';
export const COMPETITION_NOTE = 'Keyword demand and competition are not measured: no keyword data source is connected. Treat suggestions as ideas to test, not as ranked opportunities.';
const MAX_SUGGESTED = 40;
const QUESTION = /^(how|what|why|when|where|which|who|can|could|does|do|is|are|should|will)\b/;

export function classifyIntent(phrase: string, o: { brand?: string[]; locations?: string[] } = {}): Intent {
  const p = phrase.toLowerCase();
  if ((o.brand ?? []).some((b) => b && p.includes(b.toLowerCase()))) return 'navigational';
  if (/\bnear me\b|\bnearby\b/.test(p) || (o.locations ?? []).some((l) => l && p.includes(l.toLowerCase()))) return 'local';
  if (/\b(buy|order|book|hire|get a|get an|quote|sign up|subscribe|apply|download|schedule|reserve|purchase)\b/.test(p)) return 'transactional';
  if (/\b(best|top|vs|versus|compare|comparison|review|reviews|cost|price|prices|pricing|cheap|affordable|alternative|alternatives)\b/.test(p)) return 'commercial';
  return 'informational';
}
export function kindOf(phrase: string, intent: Intent): Kind {
  const words = phrase.trim().split(/\s+/).length;
  if (intent === 'local') return 'local';
  if (QUESTION.test(phrase.toLowerCase())) return 'question';
  return words >= 4 ? 'longtail' : 'head';
}
export const cleanPhrase = (v: unknown): string => (typeof v === 'string' ? v.toLowerCase().replace(/<[^>]*>/g, ' ').replace(/[^a-z0-9\u00C0-\u024F\s'&-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) : '');
const okPhrase = (p: string) => { const n = p.split(' ').length; return n >= 1 && n <= 8 && p.length >= 4; };

interface Idea { phrase: string; source: 'config' | 'site' | 'ai' | 'rules' | 'manual'; note?: string }

/** Pattern-based ideas for when no AI is available. Honest about being patterns: nothing says anyone searches for them. */
function ruleIdeas(ctx: OrgContext): Idea[] {
  const out: Idea[] = []; const note = 'Pattern-based idea: search demand has not been measured.';
  for (const kw of ctx.cfg.keywords.slice(0, 4)) {
    out.push({ phrase: `${kw} cost`, source: 'rules', note }, { phrase: `how to choose ${kw}`, source: 'rules', note });
    for (const loc of ctx.cfg.locations.slice(0, 2)) out.push({ phrase: `${kw} in ${loc}`, source: 'rules', note });
  }
  return out;
}

async function aiIdeas(ctx: OrgContext, known: string[], pages: string[]): Promise<Idea[]> {
  const b = ctx.cfg.business;
  const r = await aiJson<{ keywords?: unknown[] }>(ctx.user, {
    system: ['You suggest search phrases a real customer of ONE business might type, to guide what the business writes about.', UNTRUSTED_RULE, JSON_ONLY,
      '{ "keywords": string[] } with 10 to 15 phrases of 2 to 7 words: a mix of specific long-tail phrases, buyer questions, and (only if locations are given) local phrases.',
      'Never state or imply search volume, difficulty, rankings or competitor facts: you do not have them. Competitors are named for context only. Do not repeat or lightly reword the phrases already known.'].join('\n'),
    prompt: `Business: ${b.name}\nAbout: ${b.about}\nAudience: ${b.audience}\nCountry: ${ctx.cfg.country}\nLocations: ${ctx.cfg.locations.join(', ')}\nCompetitors (context only): ${ctx.cfg.competitors.join(', ')}\nAlready known phrases: ${known.slice(0, 60).join(' | ')}\n${fence('website page titles', pages.slice(0, 40))}`, maxTokens: 700, temperature: 0.7,
  });
  return (Array.isArray(r.keywords) ? r.keywords : []).map((k) => ({ phrase: cleanPhrase(k), source: 'ai' as const }));
}

/** Phrases the website already centres on: its page titles and main headings. */
async function siteIdeas(orgId: string, brand: string[]): Promise<{ ideas: Idea[]; titles: string[] }> {
  const audit = await prisma.seoAudit.findFirst({ where: { orgId, status: 'done' }, orderBy: { startedAt: 'desc' }, select: { id: true } });
  if (!audit) return { ideas: [], titles: [] };
  const pages = await prisma.seoPage.findMany({ where: { auditId: audit.id, status: 'ok' }, select: { facts: true }, take: 100 });
  const titles: string[] = []; const ideas: Idea[] = [];
  for (const p of pages) { const f = p.facts as unknown as PageFacts | null; if (!f) continue; if (f.title) titles.push(f.title);
    for (const raw of [f.title.split(/[|–·—]| - /)[0], f.h1[0] ?? '']) { const c = cleanPhrase(raw); if (okPhrase(c) && c.split(' ').length <= 6 && !brand.some((b) => b && c === b.toLowerCase())) ideas.push({ phrase: c, source: 'site', note: 'From a page title or heading on your website.' }); } }
  return { ideas: ideas.slice(0, 12), titles };
}

export async function discoverKeywords(ctx: OrgContext): Promise<{ created: number; source: 'ai' | 'rules'; notice?: string }> {
  const orgId = ctx.orgId; const brand = [ctx.cfg.business.name];
  const existing = await prisma.keyword.findMany({ where: { orgId }, select: { phrase: true, status: true } });
  const known = existing.map((e) => e.phrase); const suggested = existing.filter((e) => e.status === 'suggested').length;
  const ideas: Idea[] = ctx.cfg.keywords.map((k) => ({ phrase: cleanPhrase(k), source: 'config' as const, note: 'A keyword you gave your Visibility Agent.' }));
  const site = await siteIdeas(orgId, brand); ideas.push(...site.ideas);
  let source: 'ai' | 'rules' = 'rules'; let notice: string | undefined;
  try { if (!aiConfigured()) throw new NoAi('no_provider'); ideas.push(...(await aiIdeas(ctx, known, site.titles))); source = 'ai'; }
  catch (e) { if (!(e instanceof NoAi)) console.error('[seo] keyword ideas failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); ideas.push(...ruleIdeas(ctx)); notice = e instanceof NoAi && e.reason === 'allowance' ? 'Your daily AI allowance is used up, so suggestions came from your own keywords and website.' : 'No AI was available, so suggestions came from your own keywords and website.'; }
  let created = 0; const taken = [...known];
  for (const i of ideas) {
    if (!okPhrase(i.phrase)) continue;
    if (i.source !== 'config' && suggested + created >= MAX_SUGGESTED) continue;
    if (taken.some((t) => t === i.phrase || nearDuplicate(t, i.phrase, 0.8))) continue;
    const intent = classifyIntent(i.phrase, { brand, locations: ctx.cfg.locations });
    try { await prisma.keyword.create({ data: { orgId, phrase: i.phrase, phraseKey: dedupeKey(i.phrase), intent, kind: kindOf(i.phrase, intent), source: i.source, status: i.source === 'config' ? 'tracked' : 'suggested', note: i.note?.slice(0, 290) } }); created++; taken.push(i.phrase); }
    catch (e) { if (!String(e).includes('Unique')) throw e; }
  }
  await mapKeywords(orgId);
  return { created, source, notice };
}

export async function addKeyword(orgId: string, phrase: unknown, ctx?: { brand?: string[]; locations?: string[] }): Promise<{ id: string } | { error: string }> {
  const p = cleanPhrase(phrase); if (!okPhrase(p)) return { error: 'Enter a search phrase of 1 to 8 words.' };
  const have = await prisma.keyword.findMany({ where: { orgId }, select: { phrase: true, id: true, status: true } });
  const dup = have.find((h) => h.phrase === p || nearDuplicate(h.phrase, p, 0.8));
  if (dup) { if (dup.status === 'dismissed') { await prisma.keyword.update({ where: { id: dup.id }, data: { status: 'tracked' } }); return { id: dup.id }; } return { error: 'You already have a keyword that covers this.' }; }
  const intent = classifyIntent(p, ctx);
  const k = await prisma.keyword.create({ data: { orgId, phrase: p, phraseKey: dedupeKey(p), intent, kind: kindOf(p, intent), source: 'manual', status: 'tracked' } });
  await mapKeywords(orgId); return { id: k.id };
}

const COVER = 0.75;
const cover = (kw: Set<string>, text: string) => { if (!kw.size) return 0; const t = tokenSet(text); let n = 0; kw.forEach((w) => { if (t.has(w)) n++; }); return n / kw.size; };

/** Matches each keyword with the page or article that already targets it. Anything with neither is a content gap. */
export async function mapKeywords(orgId: string): Promise<{ mapped: number; gaps: number }> {
  const [kws, audit, posts] = await Promise.all([
    prisma.keyword.findMany({ where: { orgId, status: { not: 'dismissed' } } }),
    prisma.seoAudit.findFirst({ where: { orgId, status: 'done' }, orderBy: { startedAt: 'desc' }, select: { id: true } }),
    prisma.blogPost.findMany({ where: { orgId, status: { notIn: ['archived', 'failed', 'researching', 'generating'] } }, select: { id: true, title: true, primaryKeyword: true } }),
  ]);
  const pages = audit ? (await prisma.seoPage.findMany({ where: { auditId: audit.id, status: 'ok' }, select: { url: true, facts: true } })).map((p) => { const f = p.facts as unknown as PageFacts | null; let slug = ''; try { slug = new URL(p.url).pathname.replace(/[-_/]+/g, ' '); } catch { /* ignore */ } return { url: p.url, text: `${f?.title ?? ''} ${(f?.h1 ?? []).join(' ')} ${slug}`, noindex: !!f?.noindex }; }).filter((p) => !p.noindex) : [];
  let mapped = 0, gaps = 0;
  for (const k of kws) {
    const kt = new Set(tokens(k.phrase));
    const page = pages.map((p) => ({ p, s: cover(kt, p.text) })).sort((a, b) => b.s - a.s)[0];
    const post = posts.map((p) => ({ p, s: Math.max(cover(kt, `${p.title} ${p.primaryKeyword ?? ''}`), p.primaryKeyword && nearDuplicate(p.primaryKeyword, k.phrase, 0.8) ? 1 : 0) })).sort((a, b) => b.s - a.s)[0];
    const pg = page && page.s >= COVER ? page : null, ar = post && post.s >= COVER ? post : null;
    const coverage = pg && (!ar || pg.s >= ar.s) ? 'page' : ar ? 'article' : audit || posts.length ? 'gap' : 'unknown';
    if (coverage === 'gap') gaps++; else if (coverage !== 'unknown') mapped++;
    if (coverage !== k.coverage || (pg?.p.url ?? null) !== k.mappedUrl || (ar?.p.id ?? null) !== k.mappedPostId)
      await prisma.keyword.update({ where: { id: k.id }, data: { coverage, mappedUrl: pg?.p.url ?? null, mappedPostId: ar?.p.id ?? null } });
  }
  return { mapped, gaps };
}

/** A sentence-case topic from a keyword, for turning a gap into an article topic. */
export const topicFromKeyword = (k: { phrase: string; intent: string }) => { const t = k.phrase.charAt(0).toUpperCase() + k.phrase.slice(1); return QUESTION.test(k.phrase) ? `${t}?` : k.intent === 'commercial' ? `${t}: what to know before you decide` : `${t}: a practical guide`; };
