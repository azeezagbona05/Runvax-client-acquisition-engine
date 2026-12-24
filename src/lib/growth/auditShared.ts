// Website Health: page checks that work on plain HTML. No server imports, so the browser can also summarise results.
export type Severity = 'error' | 'warning' | 'notice';
export interface Issue { code: string; severity: Severity; message: string }
export interface PageAudit {
  url: string; status: number; finalUrl: string; redirected: boolean; ms: number;
  title: string; description: string; h1Count: number; canonical: string; noindex: boolean;
  words: number; imagesMissingAlt: number; hasJsonLd: boolean; hasOgImage: boolean; internalLinks: number;
  issues: Issue[]; fetchError?: string;
}

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const meta = (html: string, attr: 'name' | 'property', key: string) => {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const k = tag.match(new RegExp(`${attr}\\s*=\\s*["']${key}["']`, 'i'));
    if (!k) continue;
    const c = tag.match(/content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i);
    return decode(c?.[1] ?? c?.[2] ?? '');
  }
  return '';
};

/** Checks one fetched page. `origin` is the site's own origin, used to count internal links. */
export function auditHtml(input: { url: string; status: number; finalUrl: string; ms: number; html: string; origin: string }): PageAudit {
  const { html, origin } = input;
  const head = html.match(/<head[\s\S]*?<\/head>/i)?.[0] ?? html;
  const title = decode(head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, '') ?? '');
  const description = meta(head, 'name', 'description');
  const robots = meta(head, 'name', 'robots').toLowerCase();
  const canonical = (head.match(/<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*>/i)?.[0].match(/href\s*=\s*["']([^"']+)["']/i)?.[1] ?? '').trim();
  const body = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const text = decode(body.replace(/<[^>]+>/g, ' '));
  const words = text ? text.split(' ').length : 0;
  const imgs = body.match(/<img\b[^>]*>/gi) ?? [];
  const imagesMissingAlt = imgs.filter((t) => !/\balt\s*=\s*["'][^"']+["']/i.test(t) && !/\brole\s*=\s*["']presentation["']/i.test(t)).length;
  const h1Count = (body.match(/<h1\b/gi) ?? []).length;
  const internalLinks = (body.match(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi) ?? []).filter((a) => {
    const href = a.match(/href\s*=\s*["']([^"'#]+)["']/i)?.[1] ?? '';
    return href.startsWith('/') && !href.startsWith('//') || href.startsWith(origin);
  }).length;
  const noindex = /noindex/.test(robots);
  const hasJsonLd = /<script[^>]*application\/ld\+json/i.test(html);
  const hasOgImage = !!meta(head, 'property', 'og:image');

  const issues: Issue[] = [];
  const add = (code: string, severity: Severity, message: string) => issues.push({ code, severity, message });
  if (input.status >= 500) add('server_error', 'error', `The page returned ${input.status}.`);
  else if (input.status >= 400) add('not_found', 'error', `The page returned ${input.status}.`);
  if (input.status === 200) {
    if (!title) add('title_missing', 'error', 'No title tag.');
    else if (title.length < 20) add('title_short', 'warning', `Title is only ${title.length} characters.`);
    else if (title.length > 65) add('title_long', 'warning', `Title is ${title.length} characters; Google usually cuts it near 60.`);
    if (!description) add('description_missing', 'warning', 'No meta description.');
    else if (description.length < 70) add('description_short', 'notice', `Meta description is only ${description.length} characters.`);
    else if (description.length > 165) add('description_long', 'notice', `Meta description is ${description.length} characters; Google usually cuts it near 160.`);
    if (h1Count === 0) add('h1_missing', 'warning', 'No H1 heading.');
    else if (h1Count > 1) add('h1_multiple', 'notice', `${h1Count} H1 headings.`);
    if (!canonical) add('canonical_missing', 'warning', 'No canonical link.');
    else {
      try {
        const c = new URL(canonical, input.finalUrl); const f = new URL(input.finalUrl);
        if (c.origin + c.pathname.replace(/\/$/, '') !== f.origin + f.pathname.replace(/\/$/, '')) add('canonical_other', 'notice', `Canonical points to ${c.pathname || '/'}, not this page.`);
      } catch { add('canonical_invalid', 'warning', 'The canonical link is not a valid URL.'); }
    }
    if (noindex) add('noindex', 'error', 'The page tells search engines not to index it.');
    if (words < 250) add('thin_content', 'notice', `Only ${words} words of text.`);
    if (imagesMissingAlt) add('image_alt', 'notice', `${imagesMissingAlt} image${imagesMissingAlt === 1 ? '' : 's'} without alt text.`);
    if (!hasOgImage) add('og_image_missing', 'notice', 'No social sharing image (og:image).');
    if (!hasJsonLd) add('no_structured_data', 'notice', 'No structured data (JSON-LD).');
    if (internalLinks < 3) add('few_internal_links', 'notice', `Only ${internalLinks} internal links.`);
    if (input.ms > 3000) add('slow_response', 'warning', `Server took ${Math.round(input.ms)} ms to answer.`);
  }
  if (input.finalUrl !== input.url) add('redirect', 'notice', `Redirects to ${input.finalUrl.replace(origin, '') || '/'}. A sitemap should list the final address.`);
  return { url: input.url, status: input.status, finalUrl: input.finalUrl, redirected: input.finalUrl !== input.url, ms: Math.round(input.ms), title, description, h1Count, canonical, noindex, words, imagesMissingAlt, hasJsonLd, hasOgImage, internalLinks, issues };
}

/** Issues that only show up across pages: the same title or description on several. */
export function duplicateIssues(pages: PageAudit[]): Map<string, Issue[]> {
  const out = new Map<string, Issue[]>();
  const push = (url: string, i: Issue) => out.set(url, [...(out.get(url) ?? []), i]);
  for (const field of ['title', 'description'] as const) {
    const groups = new Map<string, string[]>();
    for (const p of pages) if (p.status === 200 && p[field]) groups.set(p[field].toLowerCase(), [...(groups.get(p[field].toLowerCase()) ?? []), p.url]);
    for (const urls of Array.from(groups.values())) if (urls.length > 1) for (const u of urls) push(u, { code: `${field}_duplicate`, severity: 'warning', message: `The same ${field} is used on ${urls.length - 1} other page${urls.length === 2 ? '' : 's'}.` });
  }
  return out;
}

export function summarise(pages: PageAudit[]) {
  const dupes = duplicateIssues(pages);
  const all = pages.map((p) => ({ ...p, issues: [...p.issues, ...(dupes.get(p.url) ?? [])] }));
  const byCode = new Map<string, { code: string; severity: Severity; message: string; pages: number }>();
  for (const p of all) for (const i of p.issues) {
    const e = byCode.get(i.code) ?? { code: i.code, severity: i.severity, message: i.message.replace(/\d+/g, 'N'), pages: 0 };
    e.pages++; byCode.set(i.code, e);
  }
  const rank: Record<string, number> = { error: 0, warning: 1, notice: 2 };
  const count = (s: Severity) => all.reduce((a, p) => a + p.issues.filter((i) => i.severity === s).length, 0);
  return {
    pages: all,
    checked: all.length,
    healthy: all.filter((p) => !p.issues.some((i) => i.severity !== 'notice')).length,
    errors: count('error'), warnings: count('warning'), notices: count('notice'),
    byIssue: Array.from(byCode.values()).sort((a, b) => rank[a.severity] - rank[b.severity] || b.pages - a.pages),
  };
}
