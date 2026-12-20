import type { KnowledgeJob, KnowledgeSource, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { DISCOVERY_LIMITS, discoverSite, linkCandidates, openSite, readPage, type Candidate, type PageRead } from './discover';
import { robotsAllows } from './robots';
import { continueJob, extendLease, finishJob, payloadOf, savePayload, type ScanPayload } from './jobs';
import { applyExclusions, parseConfig, refOf } from './manage';
import { assessReadiness, conditionalFor, emptyTotals, handleRead, needsProcessing, purgePageKnowledge, reconcileFacts, type ProcessDeps } from './process';
import { finishScan, registerCandidates, startScan, type SourceRef } from './store';
import { isExcluded } from './urls';
import type { Facet } from './urls';
import type { HttpDeps } from './http';

/**
 * One scan of one website source, run in steps that can stop at any time and be picked up again (the job's payload is the checkpoint):
 *   discover  robots.txt, sitemaps, the homepage -> which pages exist, which need a look
 *   pages     read the pages that need it, newest information first, until the time budget for this tick is used
 *   finish    gone pages, facts reconciled, readiness, source status, next scan time
 *
 * What a scan will not do: it never touches knowledge it did not replace. A website that is down, blocks us, or has lost its text leaves
 * the last good knowledge in place, and a source that was ready stays ready (so a working receptionist is never switched off by a bad
 * night). Only a first scan that learns nothing marks a source "failed".
 */
export const PAGE_FAIL_LIMIT = 5;      // a page that failed this many scans in a row is skipped by scheduled scans (a manual retry still tries it)
export const PURGE_AFTER = 2;          // a page must be gone (404/410) in this many scans in a row before what it taught is removed
export const LLM_PAGES_PER_SCAN = 25;
export const PAGE_RESERVE_MS = 12_000; // time kept free for one more page (a fetch can take 8 s)
export const FAILED_RETRY_HOURS = 6;

export interface ScanDeps { http: HttpDeps; process: ProcessDeps }
export type ScanOutcome = { state: 'done' | 'continued' | 'failed' | 'skipped'; sourceId: string; message?: string };

const hours = (n: number) => n * 3_600_000;

export async function runScanJob(job: KnowledgeJob, deps: ScanDeps, deadline: number): Promise<ScanOutcome> {
  const src = await prisma.knowledgeSource.findUnique({ where: { id: job.sourceId } });
  if (!src || src.kind !== 'website') { await finishJob(job.id); return { state: 'skipped', sourceId: job.sourceId, message: 'The website no longer exists.' }; }
  // Organization tripwire: a job only ever works on a source of its own organization.
  if ((job.orgId ?? null) !== (src.orgId ?? null)) { await prisma.knowledgeJob.update({ where: { id: job.id }, data: { status: 'failed', lockedUntil: null, error: 'Organization mismatch.' } }); return { state: 'failed', sourceId: src.id, message: 'Organization mismatch.' }; }
  const ref = refOf(src); const cfg = parseConfig(src.config); const url = (src.meta as { url?: string } | null)?.url ?? '';
  const first = !src.lastSuccessAt;
  let p = payloadOf(job);
  if (!p.scanId) {
    const scan = await startScan(ref, p.trigger ?? 'scheduled');
    p = { ...p, trigger: p.trigger ?? 'scheduled', scanId: scan.id, step: 'discover', llmLeft: LLM_PAGES_PER_SCAN };
    await savePayload(job.id, p);
    if (first) await prisma.knowledgeSource.update({ where: { id: src.id }, data: { status: 'scanning', error: null } });
  }
  const scanId = p.scanId!;
  const fail = async (message: string): Promise<ScanOutcome> => failScan(job, src, scanId, message, first, cfg.scanEveryHours, deps);

  // ── discover ───────────────────────────────────────────────────────────────
  let ctx: Awaited<ReturnType<typeof openSite>> | null = null; let homeRead: PageRead | null = null;
  if (p.step === 'discover') {
    await applyExclusions(ref, cfg.exclude);
    const d = await discoverSite({ siteUrl: url, maxPages: cfg.maxPages, exclude: cfg.exclude, deps: deps.http });
    if (d.status !== 'ok' || !d.site || !d.robots) return fail(d.detail ?? 'The website could not be read.');
    ctx = { status: 'ok', site: d.site, robots: d.robots, notes: d.notes, deps: d.deps, pace: d.pace, userAgent: d.userAgent };
    const owner = await prisma.knowledgePage.findMany({ where: { sourceId: src.id, orgId: src.orgId }, select: { urlHash: true, excluded: true, status: true, lastFetchedAt: true } });
    const byHash = new Map(owner.map((x) => [x.urlHash, x]));
    // A page that robots.txt had blocked is looked at again (the rules may have changed); a gone page only when the sitemap says it changed since we last looked. Failed pages need no reviving: they are retried below.
    const revive = new Set(d.candidates.filter((c) => { const x = byHash.get(c.urlHash); if (!x || x.excluded) return false; if (x.status === 'gone') return !!(c.lastmod && x.lastFetchedAt && c.lastmod > x.lastFetchedAt); return x.status === 'robots_blocked'; }).map((c) => c.urlHash));
    await registerCandidates(ref, d.candidates, new Set(owner.filter((x) => x.excluded).map((x) => x.urlHash)), revive);
    const pages = await prisma.knowledgePage.findMany({ where: { sourceId: src.id, orgId: src.orgId, excluded: false, status: { notIn: ['excluded', 'duplicate'] } } });
    const cand = new Map(d.candidates.map((c) => [c.urlHash, c])); const unchanged: string[] = [];
    const eligible = pages.filter((pg) => {
      const lm = cand.get(pg.urlHash)?.lastmod ?? null;
      // The sitemap says it has not changed since our last good, fully processed read: nothing to fetch.
      if (p.trigger === 'scheduled' && pg.status === 'ok' && !needsProcessing(pg) && pg.lastSuccessAt && lm && lm <= pg.lastSuccessAt) { unchanged.push(pg.id); return false; }
      // A gone page is looked at again until it has been gone often enough to be believed (what it taught is removed then); after that it is left alone.
      if (pg.status === 'gone' && pg.failCount >= PURGE_AFTER) return false;
      if (pg.status === 'failed' && pg.failCount >= PAGE_FAIL_LIMIT && !p.retryFailed) return false;
      return true;
    }).sort((a, b) => b.priority - a.priority || a.url.length - b.url.length).slice(0, cfg.maxPages);
    const home = d.home?.kind === 'ok' && d.home.body !== null ? d.home : null;
    if (home) { const seed = d.candidates.find((c) => c.via === 'seed'); if (seed) homeRead = { candidate: seed, outcome: 'ok', kind: 'ok', httpStatus: home.status, finalUrl: home.finalUrl, canonicalUrl: seed.canonicalUrl, html: home.body, error: null, etag: home.headers.etag ?? null, lastModified: home.headers['last-modified'] ?? null }; }
    await prisma.knowledgeScan.update({ where: { id: scanId }, data: { discovered: d.candidates.length, processed: { increment: unchanged.length }, notes: d.notes as unknown as Prisma.InputJsonValue } });
    p = { ...p, step: 'pages', pending: eligible.map((e) => e.id), depths: {}, done: 0 };
    await savePayload(job.id, p);
  } else {
    const o = await openSite({ siteUrl: url, deps: deps.http });
    if (o.status !== 'ok') return fail(o.detail ?? 'The website could not be read.');
    ctx = o;
  }
  if (!ctx || !ctx.site || !ctx.robots) return fail('The website could not be read.');
  const site = ctx.site; const robots = ctx.robots;

  // ── pages ──────────────────────────────────────────────────────────────────
  const procDeps: ProcessDeps = { ...deps.process, llmBudget: { left: p.llmLeft ?? LLM_PAGES_PER_SCAN } };
  const pending = [...(p.pending ?? [])]; const depths = { ...(p.depths ?? {}) };
  const known = new Set((await prisma.knowledgePage.findMany({ where: { sourceId: src.id }, select: { urlHash: true } })).map((x) => x.urlHash));
  let usedHome = false;
  while (pending.length && deps.http.now() < deadline - PAGE_RESERVE_MS) {
    const id = pending.shift()!;
    const pg = await prisma.knowledgePage.findFirst({ where: { id, sourceId: src.id, orgId: src.orgId } });
    if (!pg || pg.excluded || pg.status === 'excluded') continue;
    const depth = depths[id] ?? 1;
    const cand: Candidate = { url: pg.url, canonicalUrl: pg.canonicalUrl, urlHash: pg.urlHash, via: pg.discoveredVia as Candidate['via'], priority: pg.priority, facet: (pg.facet as Facet) ?? 'general', depth, lastmod: pg.sitemapLastmod };
    const reuse = homeRead && !usedHome && homeRead.candidate.urlHash === pg.urlHash ? homeRead : null; if (reuse) usedHome = true;
    const read = reuse ?? await readPage(cand, { site, robots, deps: ctx.deps, pace: ctx.pace, userAgent: ctx.userAgent }, conditionalFor(pg));
    const t = emptyTotals();
    try { await handleRead(ref, read, procDeps, t); }
    catch (e) { await savePayload(job.id, { ...p, pending: [id, ...pending], depths, llmLeft: procDeps.llmBudget!.left }); throw e; } // the page is retried with the job
    if (read.outcome === 'gone') { const g = await prisma.knowledgePage.findUnique({ where: { id }, select: { failCount: true } }); if ((g?.failCount ?? 0) >= PURGE_AFTER) await purgePageKnowledge(ref, id); }
    await prisma.knowledgeScan.update({ where: { id: scanId }, data: { processed: { increment: t.processed + t.unchanged }, failed: { increment: t.failed + t.deferred + t.insufficient }, changed: { increment: t.changed }, removed: { increment: t.removed } } });
    // Newly seen internal links become pages to read in this scan, within the page limit and the depth limit.
    if (read.outcome === 'ok' && read.html && depth < DISCOVERY_LIMITS.maxDepth) {
      const fresh = linkCandidates(read.html, new URL(read.finalUrl ?? pg.url), site, depth + 1).filter((l) => { const u = new URL(l.url); return !known.has(l.urlHash) && robotsAllows(robots, u) && !isExcluded(u, cfg.exclude); });
      const room = Math.max(0, cfg.maxPages - known.size);
      const take = fresh.slice(0, room);
      if (take.length) {
        await registerCandidates(ref, take); take.forEach((c) => known.add(c.urlHash));
        const rows = await prisma.knowledgePage.findMany({ where: { sourceId: src.id, urlHash: { in: take.map((c) => c.urlHash) }, status: 'queued', excluded: false }, select: { id: true } });
        for (const r of rows) { pending.push(r.id); depths[r.id] = depth + 1; }
        await prisma.knowledgeScan.update({ where: { id: scanId }, data: { discovered: { increment: rows.length } } });
      }
    }
    p = { ...p, pending, depths, llmLeft: procDeps.llmBudget!.left, done: (p.done ?? 0) + 1 };
    await savePayload(job.id, p); await extendLease(job.id, new Date());
  }
  if (pending.length) { await continueJob(job.id, { ...p, pending, depths }, new Date()); return { state: 'continued', sourceId: src.id, message: `${pending.length} pages left` }; }
  return finishUp(job, src, scanId, first, cfg.scanEveryHours, ref);
}

async function finishUp(job: KnowledgeJob, src: KnowledgeSource, scanId: string, first: boolean, everyHours: number, ref: SourceRef): Promise<ScanOutcome> {
  await reconcileFacts(ref);
  // Anything gone in enough scans in a row loses what it taught (covers a page that went missing between two ticks of one scan).
  for (const g of await prisma.knowledgePage.findMany({ where: { sourceId: src.id, status: 'gone', failCount: { gte: PURGE_AFTER } }, select: { id: true } })) await purgePageKnowledge(ref, g.id);
  const readiness = await assessReadiness(ref);
  const scan = await prisma.knowledgeScan.findUniqueOrThrow({ where: { id: scanId } });
  const read = scan.processed;
  const status = await finishScan(ref, scanId, { discovered: scan.discovered, processed: read, failed: scan.failed, changed: scan.changed, removed: scan.removed }, Array.isArray(scan.notes) ? (scan.notes as string[]) : [], read === 0 && scan.discovered > 0 ? 'No page could be read.' : null);
  const [chars, okPages] = await Promise.all([prisma.knowledgeChunk.findMany({ where: { sourceId: src.id, orgId: src.orgId }, select: { text: true } }).then((r) => r.reduce((n, c) => n + c.text.length, 0)), prisma.knowledgePage.count({ where: { sourceId: src.id, orgId: src.orgId, status: 'ok' } })]);
  const meta = { ...((src.meta as Record<string, unknown> | null) ?? {}), pages: okPages, readAt: new Date().toISOString() };
  const patch: Prisma.KnowledgeSourceUpdateInput = { chars, meta: meta as Prisma.InputJsonValue, nextScanAt: new Date(Date.now() + hours(status === 'failed' ? FAILED_RETRY_HOURS : everyHours)) };
  if (status === 'failed') patch.error = first ? readiness.reasons[0] ?? 'No page could be read.' : 'The last check could not read any pages. Your receptionist is still using what it learned before.';
  else patch.error = null;
  // Retention: a first scan sets the state; a rescan may move between ready and needs_review but never to failed, and a failed rescan leaves the status alone.
  if (first) patch.status = readiness.state; else if (status !== 'failed' && readiness.state !== 'failed') patch.status = readiness.state;
  await prisma.knowledgeSource.update({ where: { id: src.id }, data: patch });
  await finishJob(job.id);
  return { state: 'done', sourceId: src.id, message: status };
}

/** The scan could not even start (the site is down, blocks us, is not a public address...). Nothing that was learned before is touched. */
export async function failScan(job: KnowledgeJob, src: KnowledgeSource, scanId: string, message: string, first: boolean, everyHours: number, _deps?: ScanDeps): Promise<ScanOutcome> {
  void _deps; void everyHours;
  await finishScan(refOf(src), scanId, { discovered: 0, processed: 0, failed: 0, changed: 0, removed: 0 }, [], message);
  await prisma.knowledgeSource.update({ where: { id: src.id }, data: first ? { status: 'failed', error: message.slice(0, 300), nextScanAt: null } : { error: `The last check failed: ${message}`.slice(0, 300), nextScanAt: new Date(Date.now() + hours(FAILED_RETRY_HOURS)) } });
  await finishJob(job.id);
  return { state: 'failed', sourceId: src.id, message };
}

