import { canonicalize } from '@/lib/knowledge/discovery/urls';

/**
 * What one HTML page says about itself, for SEO. Dependency-free and tolerant: real pages are messy, so every field has a safe default and
 * a broken page never throws. Nothing is executed and nothing is fetched here. Facts are small on purpose (they are stored per page).
 */
export interface Heading { level: number; text: string }
export interface PageLink { href: string; text: string; internal: boolean; nofollow: boolean }
export interface PageFacts {
  title: string; description: string; canonical: string | null; robots: string; noindex: boolean; lang: string; viewport: boolean;
  h1: string[]; headings: Heading[]; images: number; imagesMissingAlt: number; words: number; links: PageLink[]; schemaTypes: string[]; og: { title: boolean; image: boolean };
  /** The words of the page's own title, headings and first paragraph: used to match keywords and to suggest internal links. Never sent anywhere. */
  topic: string;
}

const decode = (s: string) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&#(\d+);/g, (_m, n: string) => { const c = Number(n); return c > 31 && c < 65536 ? String.fromCharCode(c) : ' '; }).replace(/\s+/g, ' ').trim();
const text = (html: string) => decode(html.replace(/<[^>]+>/g, ' '));
function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of Array.from(tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g))) { const k = m[1].toLowerCase(); if (!(k in out)) out[k] = decode(m[2] ?? m[3] ?? m[4] ?? ''); }
  return out;
}
const hasAttr = (tag: string, name: string) => new RegExp(`\\s${name}(?:\\s|=|/|>|$)`, 'i').test(tag);

export function parsePage(html: string, pageUrl: string): PageFacts {
  const head = html.slice(0, 200_000);
  const noScript = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, (m, t: string) => (t.toLowerCase() === 'script' && /application\/ld\+json/i.test(m.slice(0, 200)) ? m : ' '));
  const metas = Array.from(head.matchAll(/<meta\b[^>]*>/gi)).map((m) => attrs(m[0]));
  const meta = (name: string) => metas.find((a) => (a.name ?? a.property ?? '').toLowerCase() === name)?.content ?? '';
  const robots = meta('robots').toLowerCase();
  const links = Array.from(head.matchAll(/<link\b[^>]*>/gi)).map((m) => attrs(m[0]));
  const canonRaw = links.find((a) => (a.rel ?? '').toLowerCase().split(/\s+/).includes('canonical'))?.href;
  let canonical: string | null = null; if (canonRaw) { const c = canonicalize(canonRaw, pageUrl); canonical = c ? c.href : canonRaw.slice(0, 300); }
  const body = noScript.replace(/<head\b[\s\S]*?<\/head>/i, ' ');
  const headings: Heading[] = Array.from(body.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)).map((m) => ({ level: Number(m[1]), text: text(m[2]).slice(0, 160) })).filter((h) => h.text).slice(0, 80);
  const imgs = Array.from(body.matchAll(/<img\b[^>]*>/gi)).map((m) => m[0]);
  // An image with an alt attribute (even empty) is deliberately marked; a missing attribute is the problem. Tiny tracking pixels are ignored.
  const real = imgs.filter((t) => !/\b(?:width|height)\s*=\s*["']?[01]["']?(?:\s|\/|>)/i.test(t));
  const missing = real.filter((t) => !hasAttr(t, 'alt')).length;
  const anchors: PageLink[] = []; const base = canonicalize(pageUrl);
  for (const m of Array.from(body.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi))) {
    const a = attrs('<a ' + m[1] + '>'); const href = (a.href ?? '').trim();
    if (!href || /^(#|mailto:|tel:|javascript:|sms:|data:)/i.test(href)) continue;
    const u = canonicalize(href, pageUrl); if (!u) continue;
    anchors.push({ href: u.href, text: text(m[2]).slice(0, 80), internal: !!base && u.hostname.replace(/^www\./, '') === base.hostname.replace(/^www\./, ''), nofollow: /nofollow/i.test(a.rel ?? '') });
    if (anchors.length >= 400) break;
  }
  const schemaTypes = Array.from(new Set(Array.from(noScript.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)).flatMap((m) => Array.from(m[1].matchAll(/"@type"\s*:\s*"([A-Za-z]+)"/g)).map((x) => x[1])))).slice(0, 12);
  const main = text(body.replace(/<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1\s*>/gi, ' '));
  const firstP = text((body.match(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/i) ?? [])[1] ?? '');
  const title = decode((head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) ?? [])[1] ?? '').slice(0, 300);
  return {
    title, description: meta('description').slice(0, 400), canonical, robots, noindex: /\bnoindex\b/.test(robots) || /\bnone\b/.test(robots), lang: (html.match(/<html\b[^>]*\blang\s*=\s*["']?([A-Za-z-]+)/i) ?? [])[1] ?? '',
    viewport: metas.some((a) => (a.name ?? '').toLowerCase() === 'viewport'), h1: headings.filter((h) => h.level === 1).map((h) => h.text), headings, images: real.length, imagesMissingAlt: missing,
    words: main ? main.split(/\s+/).length : 0, links: anchors, schemaTypes, og: { title: !!meta('og:title'), image: !!meta('og:image') },
    topic: [title, ...headings.slice(0, 6).map((h) => h.text), firstP.slice(0, 200)].join(' ').slice(0, 600),
  };
}
