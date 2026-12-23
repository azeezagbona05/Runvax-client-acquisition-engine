import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { outreachOverview } from '@/lib/settings/overview';

export const dynamic = 'force-dynamic';

/** A read-only summary for this organization's outreach settings page. Admins and owners only; the organization comes from the signed-in membership. */
export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.settings'); if (!a.ok) return a.response;
  return NextResponse.json(await outreachOverview(a.orgId), { headers: { 'Cache-Control': 'no-store' } });
}
