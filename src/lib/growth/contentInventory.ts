// The live blog as data: every post with its size, age, links in and out, and (when Search Console is connected) how it performs.
import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import { SITE_URL } from '@/lib/seo';
import { searchQuery } from './google';
import { gscWindows } from './searchInsights';
import { blogLinks, wordCount } from './contentShared';

const DIR = path.join(process.cwd(), 'content/blog');
const DAY = 86_400_000;

export interface InventoryPost {
  slug: string; title: string; category: string; tags: string[]; date: string; updated: string | null; ageDays: number; words: number;
  linksOut: number; linksIn: number; orphan: boolean; stale: boolean;
  perf: { clicks: number; impressions: number; ctr: number; position: number } | null;
  action: string | null;
}

export function readPosts(now = new Date()) {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.mdx'));
  return files.map((f) => {
    const slug = f.replace(/\.mdx$/, '');
    const { data, content } = matter(fs.readFileSync(path.join(DIR, f), 'utf8'));
    return { slug, data, content, draft: data.draft === true, now };
  }).filter((p) => !p.draft && p.data.title);
}

/** Posts with link counts. `perf` is keyed by slug and may be empty. */
export function buildInventory(perf: Map<string, { clicks: number; impressions: number; position: number }>, now = new Date()): InventoryPost[] {
  const posts = readPosts(now);
  const slugs = new Set(posts.map((p) => p.slug));
  const inbound = new Map<string, number>();
  const out = new Map<string, string[]>();
  for (const p of posts) {
    const targets = blogLinks(p.content).filter((s) => s !== p.slug && slugs.has(s));
    out.set(p.slug, targets);
    for (const t of targets) inbound.set(t, (inbound.get(t) ?? 0) + 1);
  }
  return posts.map((p) => {
    const date = String(p.data.date ?? ''); const updated = p.data.updated ? String(p.data.updated) : null;
    const ageDays = Math.max(0, Math.floor((now.getTime() - new Date(updated ?? date).getTime()) / DAY));
    const g = perf.get(p.slug);
    const linksIn = inbound.get(p.slug) ?? 0;
    const orphan = linksIn === 0;
    const stale = ageDays > 180;
    const row = g ? { clicks: g.clicks, impressions: g.impressions, ctr: g.impressions ? g.clicks / g.impressions : 0, position: g.position } : null;
    let action: string | null = null;
    if (orphan) action = 'No other post links here. Add links from related posts.';
    else if (row && row.position >= 8 && row.position <= 20 && row.impressions >= 20) action = 'Close to page one. Refresh and strengthen this post.';
    else if (row && row.position <= 10.5 && row.impressions >= 30 && row.ctr < 0.01) action = 'Seen on page one but rarely clicked. Rewrite the title and description.';
    else if (stale && row && row.impressions > 0) action = 'Over six months old and still shown in search. Update it.';
    else if (g === undefined && perf.size > 0 && ageDays > 60) action = 'No search impressions in the period. Check it is indexed and worth keeping.';
    return { slug: p.slug, title: String(p.data.title), category: String(p.data.category ?? 'Guide'), tags: Array.isArray(p.data.tags) ? p.data.tags.map(String) : [], date, updated, ageDays, words: wordCount(p.content), linksOut: (out.get(p.slug) ?? []).length, linksIn, orphan, stale, perf: row, action };
  }).sort((a, b) => (a.action ? 0 : 1) - (b.action ? 0 : 1) || b.ageDays - a.ageDays);
}

/** Search Console clicks by blog slug for the last 90 days. Empty map when not connected. */
export async function blogPerformance(): Promise<Map<string, { clicks: number; impressions: number; position: number }>> {
  const w = gscWindows(90);
  const rows = await searchQuery(w.from, w.to, 'page', 5000);
  const map = new Map<string, { clicks: number; impressions: number; position: number }>();
  for (const r of rows) {
    const m = r.key.replace(SITE_URL, '').match(/^\/blog\/([a-z0-9-]+)\/?$/);
    if (m) map.set(m[1], { clicks: r.clicks, impressions: r.impressions, position: r.position });
  }
  return map;
}

export interface Cluster { name: string; posts: number; clicks: number | null; impressions: number | null; orphans: number; stale: number; linksIn: number; words: number }

export function clusters(inv: InventoryPost[], hasPerf: boolean): Cluster[] {
  const by = new Map<string, InventoryPost[]>();
  for (const p of inv) by.set(p.category, [...(by.get(p.category) ?? []), p]);
  return Array.from(by.entries()).map(([name, ps]) => ({
    name, posts: ps.length,
    clicks: hasPerf ? ps.reduce((a, p) => a + (p.perf?.clicks ?? 0), 0) : null,
    impressions: hasPerf ? ps.reduce((a, p) => a + (p.perf?.impressions ?? 0), 0) : null,
    orphans: ps.filter((p) => p.orphan).length, stale: ps.filter((p) => p.stale).length,
    linksIn: ps.reduce((a, p) => a + p.linksIn, 0), words: Math.round(ps.reduce((a, p) => a + p.words, 0) / ps.length),
  })).sort((a, b) => b.posts - a.posts);
}
