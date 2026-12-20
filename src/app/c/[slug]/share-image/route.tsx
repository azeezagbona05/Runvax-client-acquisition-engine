import { ImageResponse } from 'next/og';
import { onColor } from '@/components/studio/PageView';
import { studioEnabled } from '@/lib/studio/flag';
import { loadPublicPage } from '@/lib/studio/page/store';
import { seoValues } from '@/lib/studio/page/seo-values';

export const dynamic = 'force-dynamic';

/** PUBLIC: the card shown when a page is shared and the business has not chosen a picture. Their name and words on their colour; nothing else. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const page = studioEnabled() ? await loadPublicPage((await params).slug) : null;
  if (!page) return new Response('Not found', { status: 404 });
  const c = page.content; const s = seoValues(c); const ink = onColor(c.brandColor);
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 80, background: c.brandColor, color: ink }}>
        {c.business ? <div style={{ fontSize: 36, marginBottom: 24, opacity: 0.85 }}>{c.business}</div> : null}
        <div style={{ fontSize: 68, fontWeight: 700, lineHeight: 1.12 }}>{c.headline || s.siteName}</div>
        {c.subheadline ? <div style={{ fontSize: 32, marginTop: 28, opacity: 0.9 }}>{c.subheadline.slice(0, 140)}</div> : null}
      </div>
    ),
    { width: 1200, height: 630, headers: { 'Cache-Control': 'public, max-age=300, s-maxage=3600' } },
  );
}
