import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { currentSiteId, disableSiteId, enableSiteId } from '@/lib/content/siteId';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.read'); if (!a.ok) return a.response;
  return NextResponse.json({ siteId: await currentSiteId(a.orgId) });
}
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'apikey.manage'); if (!a.ok) return a.response;
  return NextResponse.json({ siteId: await enableSiteId(a.orgId, a.userId) }, { status: 201 });
}
export async function DELETE(req: NextRequest) {
  const a = await requireContentAccess(req, 'apikey.manage'); if (!a.ok) return a.response;
  await disableSiteId(a.orgId, a.userId);
  return NextResponse.json({ siteId: null });
}
