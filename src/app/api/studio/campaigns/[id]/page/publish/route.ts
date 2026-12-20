import { NextRequest, NextResponse } from 'next/server';
import { studioRoute } from '@/lib/studio/route';
import { publicUrl, publishPage } from '@/lib/studio/page/store';

export const dynamic = 'force-dynamic';
/** Publishing puts the page on the public internet, so it needs a manager or above. */
export const POST = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => studioRoute(req, 'manager', async (a) => {
  const r = await publishPage(a.orgId, (await params).id);
  if (!r) return NextResponse.json({ error: 'This campaign has no landing page yet.' }, { status: 404 });
  if (!('page' in r) || !r.page) return NextResponse.json({ error: (r.problems ?? []).join(' '), problems: r.problems ?? [] }, { status: 422 });
  return NextResponse.json({ status: r.page.status, url: publicUrl(r.page.slug), publishedAt: r.page.publishedAt });
});
