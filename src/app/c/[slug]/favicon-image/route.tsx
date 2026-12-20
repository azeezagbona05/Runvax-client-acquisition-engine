import { ImageResponse } from 'next/og';
import { onColor } from '@/components/studio/PageView';
import { studioEnabled } from '@/lib/studio/flag';
import { loadPublicPage } from '@/lib/studio/page/store';
import { seoValues } from '@/lib/studio/page/seo-values';

export const dynamic = 'force-dynamic';

/** PUBLIC: the browser-tab icon when the business has not supplied one: the first letter of their name on their colour. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const page = studioEnabled() ? await loadPublicPage((await params).slug) : null;
  if (!page) return new Response('Not found', { status: 404 });
  const c = page.content;
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: c.brandColor, color: onColor(c.brandColor), fontSize: 120, fontWeight: 700 }}>{Array.from(seoValues(c).siteName)[0]?.toUpperCase()}</div>,
    { width: 180, height: 180, headers: { 'Cache-Control': 'public, max-age=3600' } },
  );
}
