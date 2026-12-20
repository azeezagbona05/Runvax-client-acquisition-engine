import type { KnowledgeFact, KnowledgePage, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { LIMITS } from '../text';
import { readablePage } from './readable';
import { conflictKeyOf, factsFromPatterns, factsFromStructured, scrubFacts, subjectKey, valueKey, type FactType, type RawFact } from './facts';
import { extractWithLlm, type LlmDeps } from './llmFacts';
import { buildChunks } from './chunks';
import { scrubInstructions } from './guard';
import { recordPage } from './store';
import type { PageRead } from './discover';
import { facetOfUrl, type Facet } from './urls';
import type { SourceRef } from './store';

/**
 * Turning a page that was read into knowledge: chunks to search and facts to show.
 *
 * RETENTION: a page's old chunks and facts are replaced only after the new ones were built in full, and in one transaction. If
 * extraction fails, the page has too little text, or the AI is unreachable, nothing is removed and the page is retried at the next scan
 * (its processedHash does not move). A page the owner edited or overrode (status "edited" / "overridden") is never replaced.
 * MANUAL FIRST: reconcileFacts never changes a manual fact. It only marks website facts that disagree with one as "needs_review".
 * ORGANIZATION: every query below is limited to the source's organization (or, for an old row with none, to its owner).
 */
export const MIN_TEXT_CHARS = 30;
export type ProcessStatus = 'processed' | 'unchanged' | 'deferred' | 'insufficient' | 'skipped';
export interface ProcessResult { status: ProcessStatus; chunks: number; facts: number; rejected: number; flagged: number; duplicates: number; llmUsed: boolean; note?: string }
export interface ProcessDeps { llm: LlmDeps | null; /** Pages that may use the AI in this run (cost guard). Counts down across calls through the shared object. */ llmBudget?: { left: number } }

const none = (status: ProcessStatus, note?: string): ProcessResult => ({ status, chunks: 0, facts: 0, rejected: 0, flagged: 0, duplicates: 0, llmUsed: false, note });
export const needsProcessing = (p: Pick<KnowledgePage, 'contentHash' | 'processedHash'>) => p.contentHash !== null && p.contentHash !== p.processedHash;
/** Conditional-request headers are only safe when the stored version was fully processed: a 304 carries no body to process. */
export const conditionalFor = (p: Pick<KnowledgePage, 'contentHash' | 'processedHash' | 'etag' | 'lastModified'>) => (needsProcessing(p) ? undefined : { etag: p.etag, lastModified: p.lastModified });

const factScope = (src: SourceRef): Prisma.KnowledgeFactWhereInput => (src.orgId ? { orgId: src.orgId } : { orgId: null, source: { userId: src.userId } });
const sameFact = (a: { type: string; subject: string | null; value: unknown }, b: { type: string; subject: string | null; value: unknown }) => {
  const v = (x: unknown) => valueKey(a.type as FactType, { text: String((x as { text?: unknown })?.text ?? '') });
  return a.type === b.type && subjectKey(a.subject) === subjectKey(b.subject) && v(a.value) === valueKey(b.type as FactType, { text: String((b.value as { text?: unknown })?.text ?? '') });
};

export async function processPage(src: SourceRef, pageId: string, html: string, deps: ProcessDeps, opts: { force?: boolean } = {}): Promise<ProcessResult> {
  const page = await prisma.knowledgePage.findFirst({ where: { id: pageId, sourceId: src.id, orgId: src.orgId } });
  if (!page || page.excluded || page.status !== 'ok') return none('skipped', 'The page is not readable or was excluded.');
  if (!opts.force && !needsProcessing(page)) return none('unchanged');

  const r = readablePage(html);
  if (r.text.length < MIN_TEXT_CHARS && r.jsonLd.length === 0) {
    const note = r.needsJs ? 'This page only shows its content once a browser runs its scripts, so RUNVAX cannot read it.' : 'This page has too little readable text.';
    await prisma.knowledgePage.update({ where: { id: page.id }, data: { error: note } });
    return none('insufficient', note);
  }
  const urlFacet = facetOfUrl(new URL(page.canonicalUrl || page.url)).facet as Facet;

  // 1. Facts: structured data and patterns first, then the AI for what is written in prose. Every fact is checked before it is kept.
  const candidates: RawFact[] = [...factsFromStructured(r), ...factsFromPatterns(`${r.text}\n${r.boilerplate}`)];
  let rejected = 0; let llmUsed = false; let llmFailed: string | null = null;
  if (deps.llm && (deps.llmBudget ? deps.llmBudget.left > 0 : true) && r.text.length >= MIN_TEXT_CHARS) {
    if (deps.llmBudget) deps.llmBudget.left--;
    try {
      // The model only ever sees text that has already had instruction-like sentences removed.
      const out = await extractWithLlm({ url: page.url, title: r.title, text: scrubInstructions(`${r.text}\n${r.boilerplate}`.trim()).text }, deps.llm);
      candidates.push(...out.facts); rejected += out.rejected; llmUsed = true;
    } catch (e) { llmFailed = e instanceof Error ? e.message.slice(0, 200) : 'The AI could not be reached.'; }
  }
  if (llmFailed) { // keep what is indexed; try this page again at the next scan
    await prisma.knowledgePage.update({ where: { id: page.id }, data: { error: 'Could not extract this page\'s details just now. It will be tried again.' } });
    return { ...none('deferred', llmFailed), llmUsed: true };
  }
  const scrubbed = scrubFacts(candidates);
  const seen = new Set<string>(); const facts = scrubbed.facts.filter((f) => { const k = `${f.type}|${subjectKey(f.subject)}|${valueKey(f.type, f.value)}`; if (seen.has(k)) return false; seen.add(k); return true; });

  // 2. Chunks, de-duplicated against the rest of the source.
  const others = await prisma.knowledgeChunk.findMany({ where: { sourceId: src.id, NOT: { pageId: page.id }, contentHash: { not: null } }, select: { contentHash: true }, take: LIMITS.chunksPerSource * 2 });
  const built = buildChunks({ url: page.url, title: r.title, text: r.text, facet: urlFacet }, new Set(others.map((o) => o.contentHash!)));
  const room = Math.max(0, LIMITS.chunksPerSource - (await prisma.knowledgeChunk.count({ where: { sourceId: src.id, NOT: { pageId: page.id } } })));
  const chunks = built.chunks.slice(0, room);
  if (!chunks.length && !facts.length) { await prisma.knowledgePage.update({ where: { id: page.id }, data: { error: 'Nothing useful was found on this page.' } }); return none('insufficient', 'Nothing useful was found on this page.'); }
  const pageFacet = chunks.length ? ((Object.entries(chunks.reduce<Record<string, number>>((m, c) => ({ ...m, [c.facet]: (m[c.facet] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1])[0]?.[0] ?? urlFacet) as Facet) : urlFacet;

  // 3. Replace this page's knowledge in one step.
  await prisma.$transaction(async (tx) => {
    await tx.knowledgeChunk.deleteMany({ where: { pageId: page.id } });
    await tx.knowledgeFact.deleteMany({ where: { pageId: page.id, origin: 'website', status: { in: ['active', 'needs_review'] } } });
    const kept = await tx.knowledgeFact.findMany({ where: { pageId: page.id }, select: { type: true, subject: true, value: true } }); // edited / overridden by the owner: left as they are
    const fresh = facts.filter((f) => !kept.some((k) => sameFact({ type: f.type, subject: f.subject, value: f.value }, k)));
    if (chunks.length) await tx.knowledgeChunk.createMany({ data: chunks.map((c, i) => ({ sourceId: src.id, userId: src.userId, orgId: src.orgId, pageId: page.id, idx: i, label: c.label, text: c.text, contentHash: c.hash, sourceUrl: page.url.slice(0, 1000), facet: c.facet })) });
    if (fresh.length) await tx.knowledgeFact.createMany({ data: fresh.map((f) => ({ sourceId: src.id, orgId: src.orgId, pageId: page.id, type: f.type, subject: f.subject, value: f.value as unknown as Prisma.InputJsonValue, evidence: f.evidence.slice(0, 600), sourceUrl: page.url.slice(0, 1000), origin: 'website', status: 'active', conflictKey: conflictKeyOf(f.type, f.subject) })) });
    await tx.knowledgePage.update({ where: { id: page.id }, data: { processedHash: page.contentHash, facet: pageFacet, error: null, title: r.title.slice(0, 300) || page.title } });
  });
  return { status: 'processed', chunks: chunks.length, facts: facts.length, rejected, flagged: scrubbed.flagged.length + built.flagged.length, duplicates: built.duplicates, llmUsed };
}

/**
 * Compares the organization's website facts with its manual ones and with each other, and sets each website fact's status.
 *  - A website fact that disagrees with a manual fact of the same kind is "needs_review"; both stay on show. The manual fact is never touched.
 *  - Two different prices for the same named thing on the website are both "needs_review".
 *  - Everything else is "active". Facts the owner resolved ("overridden", "edited") are left alone.
 * Safe to run any number of times. Returns how many conflicts are open.
 */
export async function reconcileFacts(src: SourceRef): Promise<{ conflicts: number }> {
  const rows = await prisma.knowledgeFact.findMany({ where: { AND: [factScope(src), { conflictKey: { not: null } }] } });
  const byKey = new Map<string, KnowledgeFact[]>();
  for (const r of rows) byKey.set(r.conflictKey!, [...(byKey.get(r.conflictKey!) ?? []), r]);
  const toReview: string[] = []; const toActive: string[] = [];
  const key = (f: KnowledgeFact) => valueKey(f.type as FactType, { text: String((f.value as { text?: unknown })?.text ?? ''), amount: (f.value as { amount?: number })?.amount, currency: (f.value as { currency?: string })?.currency });
  for (const group of Array.from(byKey.values())) {
    const manual = group.filter((f) => f.origin === 'manual' && f.status !== 'overridden'); const site = group.filter((f) => f.origin === 'website' && (f.status === 'active' || f.status === 'needs_review'));
    const manualKeys = new Set(manual.map(key));
    const priceClash = !manual.length && group[0].type === 'price' && new Set(site.map(key)).size > 1;
    for (const f of site) {
      const conflict = manual.length ? !manualKeys.has(key(f)) : priceClash;
      if (conflict && f.status !== 'needs_review') toReview.push(f.id); else if (!conflict && f.status !== 'active') toActive.push(f.id);
    }
  }
  if (toReview.length) await prisma.knowledgeFact.updateMany({ where: { id: { in: toReview } }, data: { status: 'needs_review' } });
  if (toActive.length) await prisma.knowledgeFact.updateMany({ where: { id: { in: toActive } }, data: { status: 'active' } });
  return { conflicts: (await prisma.knowledgeFact.groupBy({ by: ['conflictKey'], where: { AND: [factScope(src), { status: 'needs_review', origin: 'website' }] } })).length };
}

export interface Readiness { state: 'ready' | 'needs_review' | 'failed'; reasons: string[]; limitations: string[]; stats: { pages: number; ok: number; failed: number; chunks: number; facts: number; conflicts: number } }

/** Is the knowledge good enough for a receptionist to use, and what should the owner know it lacks? Never changes anything. */
export async function assessReadiness(src: SourceRef): Promise<Readiness> {
  const [pages, chunks, facts, conflicts, home] = await Promise.all([
    prisma.knowledgePage.groupBy({ by: ['status'], where: { sourceId: src.id, orgId: src.orgId, excluded: false }, _count: true }),
    prisma.knowledgeChunk.count({ where: { sourceId: src.id, orgId: src.orgId } }),
    prisma.knowledgeFact.findMany({ where: { sourceId: src.id, orgId: src.orgId, status: { in: ['active', 'edited'] } }, select: { type: true } }),
    prisma.knowledgeFact.groupBy({ by: ['conflictKey'], where: { sourceId: src.id, orgId: src.orgId, status: 'needs_review' } }).then((g) => g.length),
    prisma.knowledgePage.findFirst({ where: { sourceId: src.id, orgId: src.orgId, discoveredVia: 'seed' }, select: { status: true, processedHash: true, contentHash: true } }),
  ]);
  const count = (s: string) => pages.find((p) => p.status === s)?._count ?? 0; const total = pages.reduce((n, p) => n + p._count, 0);
  const ok = count('ok'); const failed = count('failed') + count('robots_blocked');
  const types = new Set(facts.map((f) => f.type)); const stats = { pages: total, ok, failed, chunks, facts: facts.length, conflicts };
  const reasons: string[] = []; const limitations: string[] = [];
  if (!chunks && !facts.length) return { state: 'failed', reasons: ['RUNVAX could not find readable business information on this website. It may build its pages with scripts. Upload a document or add your business information by hand instead.'], limitations, stats };
  if (!home || home.status !== 'ok' || home.processedHash !== home.contentHash) reasons.push('The home page could not be read.');
  if (ok < 2) reasons.push('Only one page could be read, so the receptionist will know very little.');
  if (total >= 4 && failed / total > 0.3) reasons.push(`${failed} of ${total} pages could not be read.`);
  if (!['phone', 'email', 'address'].some((t) => types.has(t as FactType))) reasons.push('No contact details were found (phone, email or address).');
  if (!['service', 'product'].some((t) => types.has(t as FactType)) && !(await prisma.knowledgeChunk.count({ where: { sourceId: src.id, orgId: src.orgId, facet: { in: ['service', 'pricing'] } } }))) reasons.push('No services or products were found.');
  if (!types.has('hours')) limitations.push('No opening hours were found, so the receptionist will say it does not know them.');
  if (!types.has('price')) limitations.push('No prices were found, so the receptionist will not quote any.');
  if (conflicts) limitations.push(`${conflicts} detail${conflicts === 1 ? "" : "s"} on your website differ${conflicts === 1 ? "s" : ""} from what you wrote yourself. Your own version is used until you review them.`);
  return { state: reasons.length ? 'needs_review' : 'ready', reasons, limitations, stats };
}

export interface LearnedItem { text: string; subject: string | null; sourceUrl: string | null; origin: string; status: string; /** On how many pages it was found. */ pages: number; /** Every stored fact this line stands for (so the owner can retire it). */ ids: string[] }
/** What the receptionist has learned, grouped for the owner to read. Organization-scoped; nothing is invented or summarised by a model. */
export async function summariseKnowledge(src: SourceRef): Promise<Record<string, LearnedItem[]>> {
  const rows = await prisma.knowledgeFact.findMany({ where: { AND: [factScope(src), { OR: [{ sourceId: src.id }, { origin: 'manual' }] }, { status: { in: ['active', 'edited', 'needs_review'] } }] }, orderBy: [{ origin: 'desc' }, { createdAt: 'asc' }], take: 500 });
  const out: Record<string, LearnedItem[]> = {}; const index = new Map<string, LearnedItem>();
  for (const f of rows) {
    const value = f.value as { text?: unknown; amount?: number; currency?: string }; const k = `${f.type}|${subjectKey(f.subject)}|${valueKey(f.type as FactType, { text: String(value?.text ?? ''), amount: value?.amount, currency: value?.currency })}|${f.origin}|${f.status}`;
    const had = index.get(k); if (had) { had.pages++; had.ids.push(f.id); continue; } // the same detail found on several pages is one detail
    const item: LearnedItem = { text: String(value?.text ?? ''), subject: f.subject, sourceUrl: f.sourceUrl, origin: f.origin, status: f.status, pages: 1, ids: [f.id] };
    index.set(k, item); (out[f.type] ??= []).push(item);
  }
  return out;
}

export interface ProcessTotals { processed: number; failed: number; changed: number; removed: number; deferred: number; insufficient: number; unchanged: number; rejected: number; flagged: number; conflicts: number }
export const emptyTotals = (): ProcessTotals => ({ processed: 0, failed: 0, changed: 0, removed: 0, deferred: 0, insufficient: 0, unchanged: 0, rejected: 0, flagged: 0, conflicts: 0 });

/** Records one page that was read and processes it if it is new, changed, or was never fully processed. Adds to `t`. */
export async function handleRead(src: SourceRef, read: PageRead, deps: ProcessDeps, t: ProcessTotals): Promise<{ pageId: string; status: string } | null> {
  const rec = await recordPage(src, read); if (!rec) return null;
  if (read.outcome === 'gone') { t.removed++; return { pageId: rec.pageId, status: 'gone' }; }
  if (read.outcome !== 'ok') { t.failed++; return { pageId: rec.pageId, status: rec.status }; }
  if (rec.changed) t.changed++;
  if (read.html === null) { t.unchanged++; return { pageId: rec.pageId, status: 'unchanged' }; } // a 304: nothing to process (only asked for when the stored version was fully processed)
  const res = await processPage(src, rec.pageId, read.html, deps);
  t.rejected += res.rejected; t.flagged += res.flagged;
  if (res.status === 'processed') t.processed++; else if (res.status === 'unchanged') t.unchanged++; else if (res.status === 'deferred') t.deferred++; else if (res.status === 'insufficient') t.insufficient++;
  return { pageId: rec.pageId, status: res.status };
}

/** Records each page that was read, processes the ones that are new or changed, then reconciles facts once. */
export async function processReads(src: SourceRef, reads: PageRead[], deps: ProcessDeps): Promise<ProcessTotals> {
  const t = emptyTotals();
  for (const read of reads) await handleRead(src, read, deps, t);
  t.conflicts = (await reconcileFacts(src)).conflicts;
  return t;
}

/** Removes what a page that no longer exists had taught (its chunks and website facts). Facts the owner edited or overrode stay. */
export async function purgePageKnowledge(src: SourceRef, pageId: string): Promise<void> {
  await prisma.$transaction([
    prisma.knowledgeChunk.deleteMany({ where: { pageId, sourceId: src.id, orgId: src.orgId } }),
    prisma.knowledgeFact.deleteMany({ where: { pageId, sourceId: src.id, orgId: src.orgId, origin: 'website', status: { in: ['active', 'needs_review'] } } }),
    prisma.knowledgePage.updateMany({ where: { id: pageId, sourceId: src.id }, data: { processedHash: null } }),
  ]);
}
