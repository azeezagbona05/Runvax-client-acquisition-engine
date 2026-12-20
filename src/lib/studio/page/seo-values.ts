import type { PageContent } from './content';

/** What search engines and link previews will show. Built only from the business's own page: RUNVAX is never a fallback. Safe in the browser. */
export interface SeoValues { siteName: string; title: string; description: string; socialTitle: string; socialDescription: string }

const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`);

export function seoValues(c: PageContent): SeoValues {
  const siteName = c.business || c.headline || 'Enquiries';
  const named = c.business && c.headline && !c.headline.toLowerCase().includes(c.business.toLowerCase()) ? `${c.headline} | ${c.business}` : c.headline || siteName;
  const title = c.seo.title || cut(named, 70);
  const description = c.seo.description || cut(c.subheadline || c.service.text || (c.business ? `Send ${c.business} your enquiry.` : 'Send your enquiry.'), 160);
  return { siteName, title, description, socialTitle: c.seo.socialTitle || title, socialDescription: c.seo.socialDescription || description };
}
