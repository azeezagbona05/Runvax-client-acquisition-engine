import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { enqueue } from '@/lib/content/jobs';
import { drain } from '@/lib/content/engine';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** POST: ask the agent for keyword ideas. At most one request per hour is queued. */
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const r = await enqueue(a.orgId, 'keywords', `kw-${new Date().toISOString().slice(0, 13)}`, {});
  if (r.created) await drain({ orgId: a.orgId, budgetMs: 35_000, perJobMs: 30_000 }).catch(() => undefined);
  return NextResponse.json({ queued: r.created }, { status: r.created ? 202 : 200 });
}
