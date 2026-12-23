import { NextRequest, NextResponse } from 'next/server';
import { requireActivityAccess } from '@/lib/audit/access';
import { activityDetail } from '@/lib/audit/query';
import { surfaceOf } from '../_params';

export const dynamic = 'force-dynamic';

/** One event, in plain language. The organization, stream and role limits apply, so another organization's id simply is not found. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireActivityAccess(req, 'read', surfaceOf(req)); if (!a.ok) return a.response;
  const d = await activityDetail({ orgId: a.orgId, stream: a.surface, categories: a.categories, sensitive: a.sensitive }, (await ctx.params).id);
  return d ? NextResponse.json(d, { headers: { 'Cache-Control': 'no-store' } }) : NextResponse.json({ error: 'Not found.' }, { status: 404 });
}
