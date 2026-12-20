import { decode } from '../text';

/**
 * Turns a fetched HTML page into what can be learned from it. One pass over the tags (no DOM, nothing is executed), producing:
 *   text         the page's own content, without menus
 *   boilerplate  header / footer / sidebar text: kept apart because that is where phone numbers and opening hours often live, but
 *                it is repeated on every page, so it is never turned into chunks
 *   jsonLd       the page's structured data blocks, parsed as data
 *   meta         description, site name, language
 * Content a visitor cannot see (hidden, aria-hidden, display:none, zero-size, off-screen) is dropped: it is the usual way to hide
 * instructions meant for an AI. Invisible and direction-changing Unicode is removed for the same reason.
 */
export interface Readable {
  title: string; text: string; boilerplate: string;
  jsonLd: unknown[]; meta: { description: string; siteName: string; lang: string };
  hiddenRemoved: number; needsJs: boolean;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'table', 'ul', 'ol', 'dl', 'dt', 'dd', 'address', 'main', 'figure', 'figcaption', 'details', 'summary', 'br', 'hr']);
const HIDDEN_STYLE = /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px|pt|em|rem|%)?\s*(?:;|"|'|$)|opacity\s*:\s*0(?:\.0+)?\s*(?:;|"|'|$)|(?:left|top|text-indent)\s*:\s*-\d{3,}|width\s*:\s*0(?:px)?\s*;[^"']*height\s*:\s*0|clip\s*:\s*rect\(\s*0/i;
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;
const MAX_JSONLD = 20, MAX_JSONLD_BYTES = 200_000;

const attr = (attrs: string, name: string): string | null => {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
};
const hasFlag = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}(?:\\s|=|$)`, 'i').test(attrs);
const isHidden = (attrs: string) => hasFlag(attrs, 'hidden') || /^true$/i.test(attrs.match(/aria-hidden\s*=\s*["']?(\w+)/i)?.[1] ?? '') || HIDDEN_STYLE.test(attrs.match(/style\s*=\s*("[^"]*"|'[^']*')/i)?.[1] ?? '') || /type\s*=\s*["']?hidden/i.test(attrs);

function readJsonLd(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi))) {
    if (out.length >= MAX_JSONLD) break;
    if (!/application\/ld\+json/i.test(m[1]) || m[2].length > MAX_JSONLD_BYTES) continue;
    try { out.push(JSON.parse(m[2].replace(/^\s*<!--|-->\s*$/g, '').trim())); } catch { /* a broken block is skipped, never repaired */ }
  }
  return out;
}

function readMeta(html: string): Readable['meta'] {
  const head = html.slice(0, 200_000); const meta: Record<string, string> = {};
  for (const m of Array.from(head.matchAll(/<meta\b([^>]*)>/gi))) {
    const key = (attr(m[1], 'name') ?? attr(m[1], 'property') ?? '').toLowerCase(); const content = attr(m[1], 'content');
    if (key && content !== null && !(key in meta)) meta[key] = decode(content).replace(/\s+/g, ' ').trim();
  }
  return { description: (meta['description'] || meta['og:description'] || '').slice(0, 500), siteName: (meta['og:site_name'] || meta['application-name'] || '').slice(0, 160), lang: (head.match(/<html\b[^>]*\blang\s*=\s*["']?([a-zA-Z-]+)/i)?.[1] ?? '').slice(0, 12) };
}

export function readablePage(htmlIn: string): Readable {
  const html = htmlIn.slice(0, 1_500_000);
  const jsonLd = readJsonLd(html); const meta = readMeta(html);
  const title = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim()).slice(0, 160);
  const noscript = (html.match(/<noscript[^>]*>([\s\S]*?)<\/noscript>/i)?.[1] ?? '').replace(/<[^>]+>/g, ' ');
  const body = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<![^>]*>|<\?[\s\S]*?\?>/g, ' ').replace(/<head\b[\s\S]*?<\/head\s*>/gi, ' ')
    .replace(/<(script|style|noscript|svg|iframe|template|canvas|object|embed|select|textarea|button)\b[\s\S]*?<\/\1\s*>/gi, ' ');

  const main: string[] = []; const side: string[] = [];
  let hidden: { tag: string; depth: number } | null = null; let hiddenRemoved = 0;
  const regions: string[] = []; // open nav / header / footer / aside / form elements, innermost last
  const target = () => { const r = regions[regions.length - 1]; return r === 'nav' ? null : r ? side : main; };
  const push = (s: string) => { const t = target(); if (t) t.push(s); };
  const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  let last = 0; let m: RegExpExecArray | null;
  while ((m = tag.exec(body))) {
    const text = body.slice(last, m.index); last = m.index + m[0].length;
    if (hidden) hiddenRemoved += text.trim().length; else if (text) push(text);
    const closing = m[1] === '/'; const name = m[2].toLowerCase(); const attrs = m[3] ?? '';
    if (hidden) { if (name === hidden.tag && !VOID.has(name)) { hidden.depth += closing ? -1 : 1; if (hidden.depth === 0) hidden = null; } continue; }
    if (!closing && !VOID.has(name) && !/\/\s*$/.test(attrs) && isHidden(attrs)) { hidden = { tag: name, depth: 1 }; continue; }
    if (!closing && isHidden(attrs)) continue; // a hidden void element has no text to hide
    if (name === 'nav' || name === 'header' || name === 'footer' || name === 'aside') {
      if (!closing) regions.push(name); else { const i = regions.lastIndexOf(name); if (i >= 0) regions.length = i; }
    }
    if (BLOCK.has(name)) push('\n');
    if (name === 'li' && !closing) push('• ');
  }
  if (!hidden) push(body.slice(last));

  const clean = (parts: string[]) => decode(parts.join('')).replace(INVISIBLE, '').split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).filter((l) => l.length > 1).join('\n').replace(/\n{3,}/g, '\n\n');
  const text = clean(main); const boilerplate = clean(side);
  // A page whose real content only appears once a browser runs its scripts: almost no text, and a root element or a "turn on JavaScript" notice.
  const shell = /<div\b[^>]*\bid\s*=\s*["'](?:root|__next|app|___gatsby|__nuxt)["']/i.test(html) || /javascript/i.test(noscript) || /<app-root\b/i.test(html);
  return { title, text, boilerplate, jsonLd, meta, hiddenRemoved, needsJs: shell && text.length < 400 };
}

/** The pages together: is there enough readable text to build knowledge from, or does the site need its scripts to show anything? */
export function assessReadable(pages: Array<{ text: string; needsJs: boolean }>): { enough: boolean; chars: number; reason: 'ok' | 'needs_js' | 'too_little' } {
  const chars = pages.reduce((n, p) => n + p.text.length, 0);
  if (chars >= 600 && pages.some((p) => p.text.length >= 200)) return { enough: true, chars, reason: 'ok' };
  return { enough: false, chars, reason: pages.some((p) => p.needsJs) ? 'needs_js' : 'too_little' };
}
