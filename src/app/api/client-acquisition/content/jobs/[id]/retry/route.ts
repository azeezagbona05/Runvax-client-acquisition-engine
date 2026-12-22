import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { retryJob } from '@/lib/content/jobs';

export const dynamic = 'force-dynamic';

/** POST : put a failed job back in the queue. Safe to press twice. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  return (await retryJob(a.orgId, id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Only a failed job can be retried.' }, { status: 409 });
}
