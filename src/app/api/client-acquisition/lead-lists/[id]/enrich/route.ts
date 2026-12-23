import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { listContext, listOr404, readOnlyResponse } from '@/lib/prospecting/listAuth';
import { ENRICH_KINDS, estimateOf, planEnrichment, type EnrichKind } from '@/lib/prospecting/enrichPlan';
import { listJobs, MAX_ITEMS_PER_JOB, startJob } from '@/lib/prospecting/enrichJobs';

export const dynamic = 'force-dynamic';

/** GET: the list's recent enrichment jobs with their progress. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await listContext(req);
  if (!ctx.ok) return ctx.response;
  const found = await listOr404(ctx, params.id);
  if (!found.list) return found.response;
  return NextResponse.json({ canWrite: ctx.write, jobs: await listJobs(ctx.orgId, found.list.id) });
}

/**
 * POST { kind: 'find_email' | 'verify_email', dryRun? }.
 * With dryRun it only returns the estimate (how many records, what is skipped and why, the credits: always stated) and writes nothing.
 * Otherwise it queues the job; asking again while one is open returns that same job instead of a second one.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await listContext(req);
  if (!ctx.ok) return ctx.response;
  const found = await listOr404(ctx, params.id);
  if (!found.list) return found.response;
  const b = await req.json().catch(() => ({})) as { kind?: unknown; dryRun?: unknown };
  const kind = ENRICH_KINDS.find((k) => k === b.kind) as EnrichKind | undefined;
  if (!kind) return NextResponse.json({ error: 'Choose "find_email" or "verify_email".' }, { status: 400 });
  if (b.dryRun === true) {
    const items = await prisma.leadListItem.findMany({ where: { listId: found.list.id, orgId: ctx.orgId }, take: 20_000, select: { id: true, kind: true, website: true, domain: true, email: true, emailStatus: true } });
    return NextResponse.json({ estimate: estimateOf(kind, planEnrichment(items, kind), MAX_ITEMS_PER_JOB) });
  }
  if (!ctx.write) return readOnlyResponse();
  const r = await startJob({ orgId: ctx.orgId, userId: ctx.userId, listId: found.list.id, kind });
  if (!r.ok) return NextResponse.json({ error: r.reason === 'nothing_to_do' ? 'There is nothing to do for this list.' : 'Too many jobs are running for your organization. Wait for one to finish.', estimate: r.estimate }, { status: r.reason === 'nothing_to_do' ? 422 : 429 });
  if (r.created) await auditOrgUser(req, ctx.orgId, ctx.userId, { action: kind === 'verify_email' ? 'prospect.verify_started' : 'prospect.enrich_started', targetType: 'lead_list', targetId: found.list.id, targetName: found.list.name, meta: { jobId: r.job.id }, dedupeKey: `enrich:${r.job.id}` });
  return NextResponse.json({ jobId: r.job.id, created: r.created, estimate: r.estimate }, { status: r.created ? 201 : 200 });
}
