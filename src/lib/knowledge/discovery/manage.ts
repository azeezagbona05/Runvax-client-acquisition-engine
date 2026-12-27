import type { KnowledgePage, KnowledgeSource, Prisma } from '@prisma/client';
import { limitReached } from '@/lib/business/entitlements';
import { prisma } from '@/lib/prisma';
import { normalizeSiteUrl, UnsupportedUrlError } from '@/lib/acquisition/web/url';
import type { OwnerScope } from '@/lib/org/scope';
import { can, isRole, type Action } from '@/lib/org/roles';
import { LIMITS } from '../text';
import { DISCOVERY_LIMITS } from './discover';
import { enqueueScan } from './jobs';
import { purgePageKnowledge } from './process';
import { isExcluded } from './urls';
import { loadWebsiteSource, type SourceRef } from './store';

/**
 * What an organization's people may do with their website sources. Every function takes the caller's OwnerScope: a source from another
 * organization is "not found" (never "forbidden", so its existence is not revealed), and the role decides what is allowed.
 * `scope.role` is null while organization-scoped reads are switched off; the account owner then has full rights, as before.
 */
export class KnowledgeAccessError extends Error { constructor(message: string, readonly status: 400 | 403 | 404 | 409 | 429 = 400) { super(message); } }

export function need(scope: Pick<OwnerScope, 'role'>, action: Action) {
  if (scope.role !== null && (!isRole(scope.role) || !can(scope.role, action))) throw new KnowledgeAccessError('You do not have permission to do that.', 403);
}
async function mine(scope: OwnerScope, id: string): Promise<KnowledgeSource> {
  const s = await loadWebsiteSource(scope, id); if (!s) throw new KnowledgeAccessError('Website not found.', 404); return s;
}
export const refOf = (s: Pick<KnowledgeSource, 'id' | 'orgId' | 'userId'>): SourceRef => ({ id: s.id, orgId: s.orgId, userId: s.userId });

export interface ScanConfig { maxPages: number; exclude: string[]; scanEveryHours: number }
export const DEFAULT_CONFIG: ScanConfig = { maxPages: 40, exclude: [], scanEveryHours: 24 };
const clamp = (n: unknown, lo: number, hi: number, d: number) => { const v = Number(n); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d; };
/** Settings as stored, always valid: bad or missing values become the defaults, and everything is clamped. */
export function parseConfig(raw: unknown): ScanConfig {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const exclude = Array.isArray(o.exclude) ? o.exclude.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 200)).filter(Boolean).slice(0, 50) : [];
  return { maxPages: clamp(o.maxPages, 1, DISCOVERY_LIMITS.hardMaxPages, DEFAULT_CONFIG.maxPages), exclude, scanEveryHours: clamp(o.scanEveryHours, 6, 168, DEFAULT_CONFIG.scanEveryHours) };
}
const cfgJson = (c: ScanConfig) => c as unknown as Prisma.InputJsonValue;

/** Adds a website to learn from and queues its first scan. Adding the same site twice returns the existing source. */
export async function createWebsiteSource(scope: OwnerScope, rawUrl: string, config: Partial<ScanConfig> = {}): Promise<{ source: KnowledgeSource; created: boolean }> {
  need(scope, 'knowledge.manage');
  let url: URL; try { url = normalizeSiteUrl(rawUrl); } catch (e) { throw new KnowledgeAccessError(e instanceof UnsupportedUrlError ? 'That is not a public website address.' : 'Enter a website address such as yourcompany.com.'); }
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const sites = await prisma.knowledgeSource.findMany({ where: { AND: [{ kind: 'website' }, scope.where as Prisma.KnowledgeSourceWhereInput] }, select: { id: true, meta: true } });
  const dup = sites.find((s) => ((s.meta as { host?: string } | null)?.host ?? '') === host);
  if (dup) return { source: await prisma.knowledgeSource.findUniqueOrThrow({ where: { id: dup.id } }), created: false };
  if (sites.length >= LIMITS.sourcesPerUser) throw new KnowledgeAccessError(`You can keep up to ${LIMITS.sourcesPerUser} knowledge sources. Delete one to add another.`, 409);
  const full = await limitReached(scope.create.orgId, 'websites');
  if (full) throw new KnowledgeAccessError(full, 409);
  const source = await prisma.knowledgeSource.create({ data: { userId: scope.create.userId, orgId: scope.create.orgId, kind: 'website', name: host.slice(0, 160), status: 'pending', meta: { url: url.origin, host, discovery: true }, config: cfgJson(parseConfig(config)) } });
  await enqueueScan(refOf(source), 'initial');
  return { source, created: true };
}

const COOLDOWN_MS = 5 * 60_000;
/** Reads the website again now. One scan at a time; asking while one is waiting or running just returns it. */
export async function requestRescan(scope: OwnerScope, id: string, opts: { retryFailed?: boolean } = {}) {
  need(scope, 'knowledge.rescan'); const s = await mine(scope, id);
  const running = await prisma.knowledgeJob.findFirst({ where: { sourceId: s.id, type: 'scan', status: { in: ['queued', 'running'] } } });
  if (!running) {
    const last = await prisma.knowledgeScan.findFirst({ where: { sourceId: s.id }, orderBy: { startedAt: 'desc' } });
    if (last?.finishedAt && Date.now() - last.finishedAt.getTime() < COOLDOWN_MS && !opts.retryFailed) throw new KnowledgeAccessError('This website was just read. Try again in a few minutes.', 429);
  }
  const r = await enqueueScan(refOf(s), opts.retryFailed ? 'retry' : 'manual', { retryFailed: !!opts.retryFailed });
  return { queued: r.created, jobId: r.job.id };
}

/** Owner turns a single page off (or back on). Turning it off removes what it taught, except facts the owner edited. */
export async function setPageExcluded(scope: OwnerScope, sourceId: string, pageId: string, excluded: boolean): Promise<KnowledgePage> {
  need(scope, 'knowledge.manage'); const s = await mine(scope, sourceId);
  const page = await prisma.knowledgePage.findFirst({ where: { id: pageId, sourceId: s.id, orgId: s.orgId } }); if (!page) throw new KnowledgeAccessError('Page not found.', 404);
  if (excluded) { await purgePageKnowledge(refOf(s), page.id); return prisma.knowledgePage.update({ where: { id: page.id }, data: { excluded: true, status: 'excluded', error: null } }); }
  return prisma.knowledgePage.update({ where: { id: page.id }, data: { excluded: false, status: 'queued', processedHash: null, error: null, failCount: 0 } });
}

/**
 * Applies the source's exclusion patterns to the pages it already has: a page that now matches loses what it taught and is marked
 * excluded; a page that no longer matches (the pattern was removed) is queued again. Pages the owner excluded one by one are left alone.
 */
export async function applyExclusions(src: SourceRef, patterns: string[]): Promise<{ excluded: number; restored: number }> {
  const pages = await prisma.knowledgePage.findMany({ where: { sourceId: src.id, orgId: src.orgId, excluded: false }, select: { id: true, url: true, status: true } });
  let excluded = 0, restored = 0;
  for (const p of pages) {
    let match = false; try { match = isExcluded(new URL(p.url), patterns); } catch { /* unparseable stored URL: leave it */ }
    if (match && p.status !== 'excluded') { await purgePageKnowledge(src, p.id); await prisma.knowledgePage.update({ where: { id: p.id }, data: { status: 'excluded', error: null } }); excluded++; }
    else if (!match && p.status === 'excluded') { await prisma.knowledgePage.update({ where: { id: p.id }, data: { status: 'queued', processedHash: null } }); restored++; }
  }
  return { excluded, restored };
}

export async function updateWebsiteConfig(scope: OwnerScope, id: string, patch: Partial<ScanConfig>): Promise<ScanConfig> {
  need(scope, 'knowledge.manage'); const s = await mine(scope, id);
  const next = parseConfig({ ...parseConfig(s.config), ...patch });
  await prisma.knowledgeSource.update({ where: { id: s.id }, data: { config: cfgJson(next) } });
  await applyExclusions(refOf(s), next.exclude);
  return next;
}

/** Removes the website and everything it taught. Knowledge the owner wrote or uploaded (other sources) is not touched. */
export async function removeWebsite(scope: OwnerScope, id: string): Promise<void> {
  need(scope, 'knowledge.manage'); const s = await mine(scope, id);
  await prisma.knowledgeSource.delete({ where: { id: s.id } });
}

/** Everything the dashboard shows about a website source: state, progress, page counts, recent scans. */
export async function sourceOverview(scope: OwnerScope, id: string) {
  need(scope, 'knowledge.read'); const s = await mine(scope, id);
  const [groups, scans, job] = await Promise.all([
    prisma.knowledgePage.groupBy({ by: ['status'], where: { sourceId: s.id, orgId: s.orgId }, _count: true }),
    prisma.knowledgeScan.findMany({ where: { sourceId: s.id, orgId: s.orgId }, orderBy: { startedAt: 'desc' }, take: 10 }),
    prisma.knowledgeJob.findFirst({ where: { sourceId: s.id, status: { in: ['queued', 'running'] } } }),
  ]);
  const pages: Record<string, number> = {}; for (const g of groups) pages[g.status] = g._count;
  return { source: { id: s.id, name: s.name, status: s.status, error: s.error, lastScanAt: s.lastScanAt, lastSuccessAt: s.lastSuccessAt, nextScanAt: s.nextScanAt, config: parseConfig(s.config) }, scanning: !!job, running: scans.find((x) => x.status === 'running') ?? null, pages, scans };
}

export async function listPages(scope: OwnerScope, id: string, opts: { status?: string; take?: number } = {}) {
  need(scope, 'knowledge.read'); const s = await mine(scope, id);
  return prisma.knowledgePage.findMany({ where: { sourceId: s.id, orgId: s.orgId, ...(opts.status ? { status: opts.status } : {}) }, orderBy: [{ priority: 'desc' }, { url: 'asc' }], take: Math.min(opts.take ?? 200, 500),
    select: { id: true, url: true, title: true, status: true, httpStatus: true, facet: true, excluded: true, failCount: true, error: true, lastFetchedAt: true, lastSuccessAt: true, lastChangedAt: true } });
}
