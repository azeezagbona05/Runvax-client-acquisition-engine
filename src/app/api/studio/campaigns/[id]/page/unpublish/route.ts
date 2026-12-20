import { NextRequest, NextResponse } from 'next/server';
import { studioRoute } from '@/lib/studio/route';
import { unpublishPage } from '@/lib/studio/page/store';

export const dynamic = 'force-dynamic';
export const POST = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => studioRoute(req, 'manager', async (a) => {
  const p = await unpublishPage(a.orgId, (await params).id);
  if (!p) return NextResponse.json({ error: 'This campaign has no landing page yet.' }, { status: 404 });
  return NextResponse.json({ status: p.status });
});
