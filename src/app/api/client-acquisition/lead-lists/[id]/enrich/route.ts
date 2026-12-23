import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { listContext, listOr404, readOnlyResponse } from '@/lib/prospecting/listAuth';
import { ENRICH_KINDS, PAID_KINDS, estimateOf, planEnrichment, type EnrichKind } from '@/lib/prospecting/enrichPlan';
import { capFor, ITEM_SELECT, listJobs, startJob } from '@/lib/prospecting/enrichJobs';
import { getConnection } from '@/lib/integrations/store';

export const dynamic = 'force-dynamic';

const ownKey = async (userId: string) => { const c = await getConnection(userId, 'apollo').catch(() => null); return c?.status === 'connected' && !!c.secrets.apiKey; };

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
  const b = await req.json().catch(() => ({})) as { kind?: unknown; dryRun?: unknown; confirmCredits?: unknown };
  const kind = ENRICH_KINDS.find((k) => k === b.kind) as EnrichKind | undefined;
  if (!kind) return NextResponse.json({ error: 'Choose "find_email", "verify_email" or "apollo_email".' }, { status: 400 });
  if (b.dryRun === true) {
    const items = await prisma.leadListItem.findMany({ where: { listId: found.list.id, orgId: ctx.orgId }, take: 20_000, select: ITEM_SELECT });
    const hasKey = PAID_KINDS.includes(kind) ? await ownKey(ctx.userId) : undefined;
    return NextResponse.json({ estimate: estimateOf(kind, planEnrichment(items, kind), capFor(kind)), ...(hasKey === undefined ? {} : { hasKey }) });
  }
  if (!ctx.write) return readOnlyResponse();
  if (PAID_KINDS.includes(kind)) {
    // Paid lookups run on the caller's own Apollo account, and only after they have agreed to the stated maximum.
    if (!(await ownKey(ctx.userId))) return NextResponse.json({ error: 'Email lookups run on your own Apollo account. Connect your Apollo API key in Integrations first.', needsKey: true }, { status: 409 });
    const items = await prisma.leadListItem.findMany({ where: { listId: found.list.id, orgId: ctx.orgId }, take: 20_000, select: ITEM_SELECT });
    const max = estimateOf(kind, planEnrichment(items, kind), capFor(kind)).credits;
    if (typeof b.confirmCredits !== 'number' || b.confirmCredits < max) return NextResponse.json({ error: `This can use up to ${max} Apollo credit${max === 1 ? '' : 's'}. Confirm that amount to start.`, needsConfirm: true, maxCredits: max }, { status: 400 });
  }
  const r = await startJob({ orgId: ctx.orgId, userId: ctx.userId, listId: found.list.id, kind });
  if (!r.ok) return NextResponse.json({ error: r.reason === 'nothing_to_do' ? 'There is nothing to do for this list.' : 'Too many jobs are running for your organization. Wait for one to finish.', estimate: r.estimate }, { status: r.reason === 'nothing_to_do' ? 422 : 429 });
  if (r.created) await auditOrgUser(req, ctx.orgId, ctx.userId, { action: kind === 'verify_email' ? 'prospect.verify_started' : 'prospect.enrich_started', targetType: 'lead_list', targetId: found.list.id, targetName: found.list.name, meta: { jobId: r.job.id, kind, ...(PAID_KINDS.includes(kind) ? { maxCredits: r.estimate.credits, account: 'own_apollo_key' } : {}) }, dedupeKey: `enrich:${r.job.id}` });
  return NextResponse.json({ jobId: r.job.id, created: r.created, estimate: r.estimate }, { status: r.created ? 201 : 200 });
}
