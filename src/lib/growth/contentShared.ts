// Content Command Centre: checks and helpers that need no server, so the browser and the tests can share them.
export const STATUSES = ['idea', 'brief', 'draft', 'approved', 'pr_open'] as const;
export type ContentStatus = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<ContentStatus, string> = { idea: 'Idea', brief: 'Brief ready', draft: 'Draft', approved: 'Approved', pr_open: 'Pull request open' };

/** Posts that may be sent for review per rolling 7 days. Search engines penalise mass-produced content. */
export const DEFAULT_WEEKLY_LIMIT = 3;

export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
export const wordCount = (md: string) => (md.replace(/```[\s\S]*?```/g, ' ').replace(/\]\([^)]*\)/g, ' ').replace(/[#>*_`|\-\[\]()]/g, ' ').match(/[A-Za-z0-9’']+/g) ?? []).length;
const tokens = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2));

/** 0..1 word overlap between two titles. */
export function similarity(a: string, b: string): number {
  const x = tokens(a); const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let both = 0; x.forEach((w) => { if (y.has(w)) both++; });
  return both / (x.size + y.size - both);
}

export interface PostRef { slug: string; title: string; tags: string[]; category: string }

/** Links from a markdown body to blog posts: `/blog/slug` in markdown or html. */
export function blogLinks(body: string): string[] {
  const out: string[] = [];
  const re = /\(\s*(?:https?:\/\/[^/)\s]+)?\/blog\/([a-z0-9-]+)\/?(?:#[^)\s]*)?\s*\)|href\s*=\s*["'](?:https?:\/\/[^/"']+)?\/blog\/([a-z0-9-]+)\/?["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) out.push(m[1] ?? m[2]);
  return Array.from(new Set(out));
}

/** Existing posts most worth linking to from a new one on `keyword`: shared tag or title words. */
export function suggestLinks(keyword: string, posts: PostRef[], limit = 6): PostRef[] {
  const k = tokens(keyword);
  return posts
    .map((p) => {
      const t = new Set<string>(); tokens(p.title).forEach((w) => t.add(w)); p.tags.forEach((g) => tokens(g).forEach((w) => t.add(w)));
      let score = 0; k.forEach((w) => { if (t.has(w)) score++; });
      return { p, score: score / Math.max(1, k.size) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.p);
}

export type Level = 'block' | 'warn' | 'info';
export interface Check { code: string; level: Level; message: string }
export interface Draft { title: string; slug: string; description: string; body: string; keyword: string }

/** Sentences a person must verify before publishing: numbers, money, and absolute or social-proof claims. */
export function claimsToVerify(body: string): string[] {
  const plain = body.replace(/```[\s\S]*?```/g, ' ').replace(/^#+\s.*$/gm, ' ');
  const sentences = plain.split(/(?<=[.!?])\s+|\n+/).map((s) => s.replace(/[*_`>]/g, '').trim()).filter((s) => s.length > 20);
  const flag = /(\d+\s?%|\$\s?\d|₦\s?\d|\b\d{2,}\b|\bguarantee|\bproven\b|\bcase stud|\btestimonial|\bcustomers? (?:say|report|saw)|\bresearch shows|\baccording to|\bon average\b|\b(?:always|never|every|all) (?:business|prospect|email))/i;
  return sentences.filter((s) => flag.test(s)).slice(0, 25);
}

/** The pre-publication checks. `block` stops approval; `warn` needs a human look; `info` is for context. */
export function checkDraft(d: Draft, ctx: { posts: PostRef[]; otherSlugs?: string[] }): Check[] {
  const out: Check[] = [];
  const add = (code: string, level: Level, message: string) => out.push({ code, level, message });
  const words = wordCount(d.body);
  const live = new Set(ctx.posts.map((p) => p.slug));
  const slugOk = /^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.slug);

  if (!d.title.trim()) add('title_missing', 'block', 'The post has no title.');
  else if (d.title.length > 65) add('title_long', 'warn', `The title is ${d.title.length} characters; Google usually cuts it near 60.`);
  if (!d.description.trim()) add('description_missing', 'block', 'The post has no description.');
  else if (d.description.length > 160) add('description_long', 'block', `The description is ${d.description.length} characters; keep it to 160 or fewer.`);
  else if (d.description.length < 70) add('description_short', 'warn', `The description is only ${d.description.length} characters.`);
  if (!slugOk) add('slug_invalid', 'block', 'The address may only use lowercase letters, numbers and single hyphens.');
  else if (live.has(d.slug)) add('slug_taken', 'block', 'A live post already uses this address.');
  else if (ctx.otherSlugs?.includes(d.slug)) add('slug_in_pipeline', 'block', 'Another item in the pipeline uses this address.');

  if (words < 600) add('too_short', 'block', `${words} words. Aim for 700 to 1,500.`);
  else if (words < 700) add('short', 'warn', `${words} words. Aim for 700 to 1,500.`);
  else if (words > 1800) add('too_long', 'warn', `${words} words. Over 1,800 is usually padding.`);
  if (/^#\s/m.test(d.body)) add('h1_in_body', 'block', 'The body has its own H1. The page title is the H1; use ## headings.');
  if (/^\s*---\s*$/m.test(d.body.split('\n').slice(0, 3).join('\n'))) add('frontmatter_in_body', 'block', 'The body starts with frontmatter. Remove it; it is added when the file is made.');
  if (!/^##\s/m.test(d.body)) add('no_headings', 'warn', 'No ## section headings.');

  const first = d.body.split(/\s+/).slice(0, 150).join(' ').toLowerCase();
  const kw = d.keyword.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  if (kw.length && !kw.every((w) => first.includes(w))) add('keyword_late', 'warn', 'The keyword is not answered in the first 150 words.');
  if (kw.length && !kw.every((w) => d.title.toLowerCase().includes(w))) add('keyword_title', 'info', 'The title does not contain every word of the keyword.');

  const links = blogLinks(d.body);
  const broken = links.filter((s) => !live.has(s));
  if (broken.length) add('broken_links', 'block', `These blog links go nowhere: ${broken.map((s) => `/blog/${s}`).join(', ')}.`);
  if (links.length - broken.length < 3) add('few_links', 'warn', `${links.length - broken.length} links to other posts. Link to at least 3 related posts.`);
  if (/\]\(\s*(?:\/\/|javascript:)/i.test(d.body)) add('bad_links', 'block', 'A link uses an unsafe address.');
  if (/<script|<iframe|on\w+\s*=\s*["']/i.test(d.body)) add('unsafe_html', 'block', 'The body contains script, iframe or event-handler HTML.');

  const near = ctx.posts.map((p) => ({ p, s: similarity(d.title, p.title) })).filter((x) => x.s >= 0.6).sort((a, b) => b.s - a.s)[0];
  if (near) add('similar_title', 'warn', `The title is very close to the live post “${near.p.title}”. Two pages for one search compete with each other.`);

  const dashes = (d.body.match(/—/g) ?? []).length;
  if (dashes > 8) add('dashes', 'info', `${dashes} em dashes. Heavy use reads as machine-written.`);
  if (/\b(delve|tapestry|in today'?s (?:fast-paced|digital)|game-?changer|unlock the power|seamlessly)\b/i.test(d.body)) add('stock_phrases', 'warn', 'Contains stock phrases that read as machine-written.');

  const claims = claimsToVerify(d.body);
  if (claims.length) add('claims', 'warn', `${claims.length} sentence${claims.length === 1 ? '' : 's'} with numbers or strong claims to verify.`);
  return out;
}

export const blocked = (checks: Check[]) => checks.some((c) => c.level === 'block');

export function toFrontmatter(d: Draft & { tags: string[] }, date = new Date()): string {
  return ['---', `title: ${JSON.stringify(d.title)}`, `description: ${JSON.stringify(d.description)}`, `date: "${date.toISOString().slice(0, 10)}"`, 'category: "RUNVAX"', `tags: ${JSON.stringify(d.tags)}`, 'draft: false', '---', ''].join('\n');
}

/** How many items entered review in the last 7 days. */
export const withinWeek = (dates: Array<Date | string | null>, now = new Date()) => dates.filter((d) => d && now.getTime() - new Date(d).getTime() < 7 * 86_400_000).length;
