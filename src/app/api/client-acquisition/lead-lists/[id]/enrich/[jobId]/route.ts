import { NextRequest, NextResponse } from 'next/server';
import { listContext, listOr404, readOnlyResponse } from '@/lib/prospecting/listAuth';
import { cancelJob, progressOf, retryFailed, tick } from '@/lib/prospecting/enrichJobs';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function load(req: NextRequest, p: { id: string; jobId: string }) {
  const ctx = await listContext(req);
  if (!ctx.ok) return { response: ctx.response };
  const found = await listOr404(ctx, p.id);
  if (!found.list) return { response: found.response };
  const progress = await progressOf(ctx.orgId, p.jobId);
  if (!progress || progress.listId !== found.list.id) return { response: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  return { ctx, progress };
}

export async function GET(req: NextRequest, { params }: { params: { id: string; jobId: string } }) {
  const r = await load(req, params);
  return r.response ?? NextResponse.json(r.progress);
}

/** POST { action: 'run' | 'cancel' | 'retry' }. "run" works on the job for about 40 seconds (the page calls it while it is open); the cron picks up the rest. */
export async function POST(req: NextRequest, { params }: { params: { id: string; jobId: string } }) {
  const r = await load(req, params);
  if (r.response) return r.response;
  if (!r.ctx!.write) return readOnlyResponse();
  const b = await req.json().catch(() => ({})) as { action?: unknown };
  const orgId = r.ctx!.orgId;
  if (b.action === 'cancel') await cancelJob(orgId, params.jobId);
  else if (b.action === 'retry') {
    const res = await retryFailed(orgId, params.jobId);
    if (res === 'busy') return NextResponse.json({ error: 'Another job of this kind is already running for this list.' }, { status: 409 });
    if (res === 'nothing') return NextResponse.json({ error: 'There is nothing to retry.' }, { status: 422 });
  } else if (b.action === 'run') await tick({ orgId, jobId: params.jobId, budgetMs: 40_000 });
  else return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  return NextResponse.json(await progressOf(orgId, params.jobId));
}
