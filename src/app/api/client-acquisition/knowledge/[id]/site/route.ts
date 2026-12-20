import { NextRequest, NextResponse } from 'next/server';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { workspaceScope } from '@/lib/org/scope';
import { rateLimit } from '@/lib/rateLimiter';
import { discoveryEnabled } from '@/lib/knowledge/discovery/enabled';
import { KnowledgeAccessError, requestRescan, setPageExcluded, sourceOverview, updateWebsiteConfig, listPages } from '@/lib/knowledge/discovery/manage';
import { reviewSource } from '@/lib/knowledge/discovery/review';
import { runTick, liveScanDeps } from '@/lib/knowledge/discovery/scheduler';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };
const fail = (e: unknown) => e instanceof KnowledgeAccessError ? NextResponse.json({ error: e.message }, { status: e.status }) : NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 });

/** GET: progress, what was learned, disagreements, pages that failed. Polled by the page while a scan runs. */
export async function GET(req: NextRequest, ctx: Ctx) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  if (!discoveryEnabled()) return NextResponse.json({ error: 'Not available.' }, { status: 404 });
  const { id } = await ctx.params;
  try {
    const scope = workspaceScope(await u.scope());
    const [overview, review] = await Promise.all([sourceOverview(scope, id), reviewSource(scope, id)]);
    const pages = new URL(req.url).searchParams.get('pages') === '1' ? await listPages(scope, id, { take: 200 }) : undefined;
    return NextResponse.json({ ...overview, ...review, pages: overview.pages, pageList: pages });
  } catch (e) { return fail(e); }
}

/**
 * POST { action }:
 *   rescan | retry_failed          queue a read (rescans keep what was learned if they fail)
 *   run                            do a slice of the queued read now, for this website only (the page calls it while the owner waits)
 *   exclude | include {pageId}     turn one page off or on
 *   config {maxPages?, exclude?, scanEveryHours?}
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  if (!discoveryEnabled()) return NextResponse.json({ error: 'Not available.' }, { status: 404 });
  const { id } = await ctx.params; const b = await req.json().catch(() => ({})) as { action?: unknown; pageId?: unknown; maxPages?: unknown; exclude?: unknown; scanEveryHours?: unknown };
  try {
    const scope = workspaceScope(await u.scope());
    switch (b.action) {
      case 'rescan': return NextResponse.json({ ok: true, ...(await requestRescan(scope, id)) });
      case 'retry_failed': return NextResponse.json({ ok: true, ...(await requestRescan(scope, id, { retryFailed: true })) });
      case 'run': {
        await sourceOverview(scope, id); // access check (role + organization) before any work
        if (!rateLimit(`knowledge-run:${u.userId}`, { maxRequests: 12, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: try again in a minute.' }, { status: 429 });
        const r = await runTick({ deps: liveScanDeps(), budgetMs: 40_000, onlySource: id });
        return NextResponse.json({ ok: true, ran: r.ran.length, errors: r.errors.length });
      }
      case 'exclude': case 'include': { if (typeof b.pageId !== 'string') throw new KnowledgeAccessError('Choose a page.'); const p = await setPageExcluded(scope, id, b.pageId, b.action === 'exclude'); return NextResponse.json({ ok: true, page: { id: p.id, status: p.status, excluded: p.excluded } }); }
      case 'config': return NextResponse.json({ ok: true, config: await updateWebsiteConfig(scope, id, { ...(b.maxPages !== undefined ? { maxPages: Number(b.maxPages) } : {}), ...(Array.isArray(b.exclude) ? { exclude: b.exclude.map(String) } : {}), ...(b.scanEveryHours !== undefined ? { scanEveryHours: Number(b.scanEveryHours) } : {}) }) });
      default: return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
    }
  } catch (e) { return fail(e); }
}
