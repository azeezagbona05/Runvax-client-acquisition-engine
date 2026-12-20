import type { KnowledgeSource, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { OwnerScope } from '@/lib/org/scope';
import { htmlToText } from '../text';
import { contentHash, urlHash, canonicalize } from './urls';
import type { Candidate, PageRead } from './discover';

/**
 * What a website scan writes to the database: the pages found, one row per page, and the scan's own history.
 *
 * Two rules hold for everything here:
 *  - ORGANIZATION: a source is only ever reached through the caller's OwnerScope (`loadWebsiteSource`). Every row written below is stamped
 *    with that source's orgId, so a job holding a source never needs (or accepts) an org from anywhere else.
 *  - RETENTION: recording a page, failed or not, never touches KnowledgeChunk or KnowledgeFact. A failed or blocked fetch only updates the
 *    page's status. Knowledge is replaced by the later processing step, per page, and only after that page was read and processed fully.
 */
export type SourceRef = Pick<KnowledgeSource, 'id' | 'orgId' | 'userId'>;

/** The website source with this id, if the caller's organization scope can see it. Null otherwise (never reveals that it exists). */
export async function loadWebsiteSource(scope: Pick<OwnerScope, 'where'>, id: string): Promise<KnowledgeSource | null> {
  return prisma.knowledgeSource.findFirst({ where: { AND: [{ id, kind: 'website' }, scope.where as Prisma.KnowledgeSourceWhereInput] } });
}

/** Adds newly discovered pages (status "queued") and refreshes priority / sitemap date of known ones. Owner exclusions and past results are kept. */
export async function registerCandidates(src: SourceRef, all: Candidate[], excludedHashes: ReadonlySet<string> = new Set(), revive: ReadonlySet<string> = new Set()): Promise<{ created: number; known: number }> {
  // Two spellings of one page in the same batch are one page: keep the better-ranked one.
  const best = new Map<string, Candidate>();
  for (const c of all) { const had = best.get(c.urlHash); if (!had || c.priority > had.priority) best.set(c.urlHash, c); }
  const candidates = Array.from(best.values());
  if (!candidates.length) return { created: 0, known: 0 };
  const existing = await prisma.knowledgePage.findMany({ where: { sourceId: src.id, urlHash: { in: candidates.map((c) => c.urlHash) } }, select: { id: true, urlHash: true, priority: true, sitemapLastmod: true } });
  const have = new Map(existing.map((p) => [p.urlHash, p]));
  // A page that was gone, blocked or failing but is listed again (sitemap, link) is worth another look.
  if (revive.size) await prisma.knowledgePage.updateMany({ where: { sourceId: src.id, urlHash: { in: Array.from(revive) }, excluded: false, status: { in: ['gone', 'robots_blocked', 'failed'] } }, data: { status: 'queued', error: null } });
  const fresh = candidates.filter((c) => !have.has(c.urlHash));
  if (fresh.length) await prisma.knowledgePage.createMany({
    skipDuplicates: true,
    data: fresh.map((c) => ({ sourceId: src.id, orgId: src.orgId, url: c.url.slice(0, 1000), canonicalUrl: c.canonicalUrl.slice(0, 1000), urlHash: c.urlHash, discoveredVia: c.via, priority: c.priority, sitemapLastmod: c.lastmod, excluded: excludedHashes.has(c.urlHash), status: excludedHashes.has(c.urlHash) ? 'excluded' : 'queued' })),
  });
  for (const c of candidates) {
    const p = have.get(c.urlHash); if (!p) continue;
    if (p.priority !== c.priority || (c.lastmod && p.sitemapLastmod?.getTime() !== c.lastmod.getTime())) await prisma.knowledgePage.update({ where: { id: p.id }, data: { priority: c.priority, sitemapLastmod: c.lastmod ?? p.sitemapLastmod } });
  }
  return { created: fresh.length, known: existing.length };
}

export async function startScan(src: SourceRef, trigger: 'initial' | 'scheduled' | 'manual' | 'retry') {
  return prisma.knowledgeScan.create({ data: { sourceId: src.id, orgId: src.orgId, trigger } });
}

const errorText = (s: string | null) => (s ? s.slice(0, 300) : null);

/** Records what happened to one page. Returns whether its readable text is new or changed, which is what decides if it is processed again. */
export async function recordPage(src: SourceRef, read: PageRead): Promise<{ pageId: string; changed: boolean; isNew: boolean; status: string } | null> {
  const page = await prisma.knowledgePage.findUnique({ where: { sourceId_urlHash: { sourceId: src.id, urlHash: read.candidate.urlHash } } });
  if (!page || page.excluded) return page ? { pageId: page.id, changed: false, isNew: false, status: page.status } : null;
  const now = new Date();
  if (read.outcome === 'ok') {
    if (read.html === null) { // 304: nothing changed since the last good read
      await prisma.knowledgePage.update({ where: { id: page.id }, data: { lastFetchedAt: now, lastSuccessAt: now, failCount: 0, error: null, httpStatus: read.httpStatus, status: 'ok' } });
      return { pageId: page.id, changed: false, isNew: false, status: 'ok' };
    }
    const { title, text } = htmlToText(read.html); const hash = contentHash(text);
    const changed = hash !== page.contentHash; const isNew = page.contentHash === null;
    const canon = canonicalize(read.canonicalUrl);
    await prisma.knowledgePage.update({ where: { id: page.id }, data: {
      status: 'ok', httpStatus: read.httpStatus, title: title.slice(0, 300) || null, canonicalUrl: (canon?.href ?? read.canonicalUrl).slice(0, 1000), contentHash: hash,
      etag: read.etag?.slice(0, 200) ?? null, lastModified: read.lastModified?.slice(0, 64) ?? null, lastFetchedAt: now, lastSuccessAt: now, failCount: 0, error: null,
      ...(changed ? { lastChangedAt: now } : {}),
    } });
    return { pageId: page.id, changed, isNew, status: 'ok' };
  }
  const status = read.outcome === 'gone' ? 'gone' : read.outcome === 'robots_blocked' ? 'robots_blocked' : read.outcome === 'duplicate' ? 'duplicate' : 'failed';
  await prisma.knowledgePage.update({ where: { id: page.id }, data: { status, httpStatus: read.httpStatus, lastFetchedAt: now, error: errorText(read.error), failCount: status === 'failed' || status === 'gone' ? { increment: 1 } : page.failCount } });
  return { pageId: page.id, changed: false, isNew: false, status };
}

export interface ScanTotals { discovered: number; processed: number; failed: number; changed: number; removed: number }
/** Closes a scan. The source's lastSuccessAt moves only when at least one page was read; a failed scan changes nothing else about the source. */
export async function finishScan(src: SourceRef, scanId: string, totals: ScanTotals, notes: string[], error: string | null = null) {
  const status = error && totals.processed === 0 ? 'failed' : totals.failed > 0 || error ? (totals.processed > 0 ? 'partial' : 'failed') : 'ok';
  const now = new Date();
  await prisma.knowledgeScan.update({ where: { id: scanId }, data: { ...totals, status, finishedAt: now, error: errorText(error), notes: notes as unknown as Prisma.InputJsonValue } });
  await prisma.knowledgeSource.update({ where: { id: src.id }, data: { lastScanAt: now, ...(totals.processed > 0 ? { lastSuccessAt: now } : {}) } });
  return status;
}

export { urlHash };
