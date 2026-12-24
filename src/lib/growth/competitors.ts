// Competitor Intelligence: public pages only (home page, sitemap), read politely, stored in SiteSetting (no new table).
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { safeFetch } from '@/lib/safeFetch';

export interface Competitor { domain: string; name: string }
export interface Snapshot {
  at: string; title: string; description: string; h1: string;
  mentionsPricing: boolean; pricingUrl: string | null; sitemapUrls: number | null; blogUrls: number | null;
  recent: string[]; // up to 100 newest sitemap URLs, newest first
  newSincePrevious: string[]; previousAt: string | null; changes: string[]; error?: string;
}

export const MAX_COMPETITORS = 10;
const LIST_KEY = 'growth_competitors';
export const DEFAULTS: Competitor[] = [
  { domain: 'apollo.io', name: 'Apollo' }, { domain: 'clay.com', name: 'Clay' }, { domain: 'hunter.io', name: 'Hunter' },
];
const snapKey = (domain: string) => `gcomp_${crypto.createHash('sha1').update(domain).digest('hex').slice(0, 20)}`;

/** Accepts "https://www.Apollo.io/pricing", "apollo.io" and returns "apollo.io", or null if it is not a domain. */
export function cleanDomain(input: string): string | null {
  const raw = input.trim().toLowerCase();
  if (!raw || raw.length > 100) return null;
  let host: string;
  try { host = new URL(/^https?:\/\//.test(raw) ? raw : `https://${raw}`).hostname; } catch { return null; }
  host = host.replace(/^www\./, '');
  return /^(?=.{4,100}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host) ? host : null;
}

export async function listCompetitors(): Promise<Competitor[]> {
  const row = await prisma.siteSetting.findUnique({ where: { key: LIST_KEY } }).catch(() => null);
  if (!row) return DEFAULTS;
  try { const v = JSON.parse(row.value) as Competitor[]; return Array.isArray(v) ? v.filter((c) => cleanDomain(c.domain)).slice(0, MAX_COMPETITORS) : DEFAULTS; } catch { return DEFAULTS; }
}
export async function saveCompetitors(list: Competitor[], actor: string, change: string) {
  const value = JSON.stringify(list.slice(0, MAX_COMPETITORS));
  await prisma.siteSetting.upsert({ where: { key: LIST_KEY }, create: { key: LIST_KEY, value, updatedBy: actor }, update: { value, updatedBy: actor } });
  await prisma.adminAuditLog.create({ data: { actorEmail: actor, action: 'growth_competitors', title: 'Competitor list changed', detail: change } }).catch(() => {});
}
export async function readSnapshot(domain: string): Promise<Snapshot | null> {
  const row = await prisma.siteSetting.findUnique({ where: { key: snapKey(domain) } }).catch(() => null);
  try { return row ? JSON.parse(row.value) as Snapshot : null; } catch { return null; }
}
async function writeSnapshot(domain: string, s: Snapshot) {
  const value = JSON.stringify(s);
  await prisma.siteSetting.upsert({ where: { key: snapKey(domain) }, create: { key: snapKey(domain), value }, update: { value } });
}
export async function deleteSnapshot(domain: string) { await prisma.siteSetting.deleteMany({ where: { key: snapKey(domain) } }); }

const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; RunvaxResearch/1.0)' };
async function text(url: string, max = 1_500_000): Promise<{ status: number; body: string } | null> {
  try {
    const res = await safeFetch(url, { headers: UA, signal: AbortSignal.timeout(12_000) });
    return { status: res.status, body: res.ok ? (await res.text()).slice(0, max) : '' };
  } catch { return null; }
}
const clean = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

export function parseHome(html: string) {
  const title = clean(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  let description = '';
  for (const t of html.match(/<meta\b[^>]*>/gi) ?? []) if (/name\s*=\s*["']description["']/i.test(t)) { description = clean(t.match(/content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i)?.slice(1).find(Boolean) ?? ''); break; }
  const h1 = clean(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '').slice(0, 200);
  const pricing = html.match(/href\s*=\s*["']([^"']*pricing[^"']*)["']/i)?.[1] ?? null;
  return { title: title.slice(0, 200), description: description.slice(0, 300), h1, pricingUrl: pricing, mentionsPricing: !!pricing };
}

/** Reads <loc> and <lastmod> from a sitemap; follows one level of sitemap index. */
export function parseSitemap(xml: string): { locs: Array<{ loc: string; lastmod: string }>; children: string[] } {
  if (/<sitemapindex/i.test(xml)) return { locs: [], children: Array.from(xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)).map((m) => m[1]) };
  const locs = Array.from(xml.matchAll(/<url>([\s\S]*?)<\/url>/g)).map((m) => ({ loc: m[1].match(/<loc>\s*([^<\s]+)\s*<\/loc>/)?.[1] ?? '', lastmod: m[1].match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/)?.[1] ?? '' })).filter((e) => e.loc);
  return { locs, children: [] };
}

async function sitemapEntries(domain: string) {
  const first = await text(`https://${domain}/sitemap.xml`, 5_000_000);
  if (!first?.body) return null;
  const top = parseSitemap(first.body);
  const all = [...top.locs];
  for (const child of top.children.slice(0, 6)) {
    const c = await text(child, 5_000_000);
    if (c?.body) all.push(...parseSitemap(c.body).locs);
  }
  return all;
}

export async function takeSnapshot(domain: string): Promise<Snapshot> {
  const previous = await readSnapshot(domain);
  const at = new Date().toISOString();
  const home = await text(`https://${domain}/`) ?? await text(`https://www.${domain}/`);
  if (!home || !home.body) {
    const s: Snapshot = { at, title: '', description: '', h1: '', mentionsPricing: false, pricingUrl: null, sitemapUrls: null, blogUrls: null, recent: [], newSincePrevious: [], previousAt: previous?.at ?? null, changes: [], error: home ? `The home page answered ${home.status}.` : 'The home page could not be reached (it may block automated visits).' };
    return s;
  }
  const entries = await sitemapEntries(domain);
  const sorted = entries ? [...entries].sort((a, b) => b.lastmod.localeCompare(a.lastmod)) : [];
  const recent = sorted.slice(0, 100).map((e) => e.loc);
  const known = new Set(previous?.recent ?? []);
  const snap: Snapshot = {
    at, ...parseHome(home.body),
    sitemapUrls: entries ? entries.length : null,
    blogUrls: entries ? entries.filter((e) => /\/(blog|resources|articles|learn)\//i.test(e.loc)).length : null,
    recent,
    newSincePrevious: previous ? recent.filter((u) => !known.has(u)).slice(0, 30) : [],
    previousAt: previous?.at ?? null,
    changes: [],
  };
  snap.changes = describeChanges(previous, snap);
  await writeSnapshot(domain, snap);
  return snap;
}

/** What changed since the previous snapshot, in plain words. */
export function describeChanges(prev: Snapshot | null, now: Snapshot): string[] {
  if (!prev || now.error) return [];
  const out: string[] = [];
  if (prev.title && prev.title !== now.title) out.push(`Home page title changed to “${now.title}”.`);
  if (prev.h1 && prev.h1 !== now.h1) out.push(`Main headline changed to “${now.h1}”.`);
  if (prev.description && prev.description !== now.description) out.push('Meta description changed.');
  if (prev.sitemapUrls !== null && now.sitemapUrls !== null && now.sitemapUrls !== prev.sitemapUrls) out.push(`Sitemap went from ${prev.sitemapUrls} to ${now.sitemapUrls} pages.`);
  if (now.newSincePrevious.length) out.push(`${now.newSincePrevious.length} new or recently updated page${now.newSincePrevious.length === 1 ? '' : 's'} in the sitemap.`);
  return out;
}
