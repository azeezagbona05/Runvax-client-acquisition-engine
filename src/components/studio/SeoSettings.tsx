'use client';

import type { ReactNode } from 'react';
import { Card } from '@/components/acq/ui';
import { onColor } from './PageView';
import type { PageContent } from '@/lib/studio/page/content';
import { seoValues } from '@/lib/studio/page/seo-values';

type Field = (label: string, v: string, on: (s: string) => void, rows?: number, hint?: string) => ReactNode;

/** Search and sharing settings, with an approximation of the card people see. Each platform draws its own version. */
export default function SeoSettings({ content: c, url, live, onChange, field }: { content: PageContent; url: string; live: boolean; onChange: (f: (x: PageContent) => PageContent) => void; field: Field }) {
  const s = seoValues(c); const image = c.seo.imageUrl || c.heroImage?.url; const domain = url.replace(/^https?:\/\//, '').split('/')[0];
  const set = (k: Exclude<keyof PageContent['seo'], 'indexable'>) => (v: string) => onChange((x) => ({ ...x, seo: { ...x.seo, [k]: v } }));
  return (
    <Card title="Social sharing and search" pad>
      <p className="acq-sub" style={{ fontSize: 12, marginTop: 0 }}>How the link looks on WhatsApp, Facebook, LinkedIn and X. Leave a box empty to use your page&apos;s own words.</p>
      <div style={{ border: '1px solid #e5e7eb', borderRadius: 12, overflow: 'hidden', maxWidth: 420, marginBottom: 12, background: '#fff' }} aria-label="Shared link preview">
        {image
          ? <img src={image} alt="" referrerPolicy="no-referrer" style={{ width: '100%', aspectRatio: '1.91 / 1', objectFit: 'cover', display: 'block' }} />
          : <div style={{ aspectRatio: '1.91 / 1', background: c.brandColor, color: onColor(c.brandColor), display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 20 }}><span style={{ fontSize: 13 }}>{c.business}</span><strong style={{ fontSize: 22, lineHeight: 1.2 }}>{c.headline || s.siteName}</strong></div>}
        <div style={{ padding: '8px 12px', color: '#111827' }}><div style={{ fontSize: 11, textTransform: 'uppercase', color: '#6b7280' }}>{domain}</div><strong style={{ fontSize: 14 }}>{s.socialTitle}</strong><div style={{ fontSize: 13, color: '#4b5563' }}>{s.socialDescription}</div></div>
      </div>
      {field('Sharing title', c.seo.socialTitle, set('socialTitle'), 0, s.socialTitle)}
      {field('Sharing description', c.seo.socialDescription, set('socialDescription'), 2)}
      {field('Sharing picture (https address)', c.seo.imageUrl, set('imageUrl'), 0, 'Best at 1200 × 630. Empty: your page picture, or a card made from your name, headline and colour.')}
      {field('Search title', c.seo.title, set('title'), 0, s.title)}
      {field('Search description', c.seo.description, set('description'), 2)}
      {field('Logo (https address)', c.logoUrl, (v) => onChange((x) => ({ ...x, logoUrl: v })))}
      {field('Browser-tab icon (https address)', c.seo.faviconUrl, set('faviconUrl'), 0, 'Empty: the first letter of your business name.')}
      <label style={{ display: 'block', fontSize: 14, marginBottom: 8 }}><input type="checkbox" checked={c.seo.indexable} onChange={(e) => onChange((x) => ({ ...x, seo: { ...x.seo, indexable: e.target.checked } }))} /> Let search engines list this page (leave off for a page used only in adverts)</label>
      {c.seo.indexable && field('Canonical address (only if this offer lives on your own website too)', c.seo.canonicalUrl, set('canonicalUrl'), 0, url)}
      <p className="acq-sub" style={{ fontSize: 12, marginBottom: 0 }}>Publish to make changes visible. Platforms keep old previews for a while. {live && <a href={`https://developers.facebook.com/tools/debug/?q=${encodeURIComponent(url)}`} target="_blank" rel="noopener noreferrer">Ask Facebook and WhatsApp to read it again</a>}</p>
    </Card>
  );
}
