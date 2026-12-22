import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { contentAnalytics } from '@/lib/content/analytics';

export const dynamic = 'force-dynamic';

/** Performance of this organization's content from RUNVAX's own records. Read-only; the organization comes from the signed-in workspace. */
export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.read'); if (!a.ok) return a.response;
  return NextResponse.json(await contentAnalytics(a.orgId, new URL(req.url).searchParams.get('days')));
}
