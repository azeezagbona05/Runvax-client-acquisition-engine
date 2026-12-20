import { NextRequest, NextResponse } from 'next/server';
import { studioRoute } from '@/lib/studio/route';
import { newPreview } from '@/lib/studio/page/store';

export const dynamic = 'force-dynamic';
/** Makes a private preview link (valid 24 hours). Making a new one cancels the old one. The link is shown once and cannot be read back. */
export const POST = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => studioRoute(req, 'agent', async (a) => {
  const r = await newPreview(a.orgId, (await params).id);
  if (!r) return NextResponse.json({ error: 'This campaign has no landing page yet.' }, { status: 404 });
  return NextResponse.json(r);
});
