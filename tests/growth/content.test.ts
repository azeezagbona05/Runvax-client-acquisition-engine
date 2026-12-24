import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

const session = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: session.get }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));

import { blocked, blogLinks, checkDraft, claimsToVerify, similarity, slugify, suggestLinks, toFrontmatter, withinWeek, wordCount, type PostRef } from '@/lib/growth/contentShared';
import { buildInventory, clusters } from '@/lib/growth/contentInventory';
import { GET, POST } from '@/app/api/growth/content/route';

const posts: PostRef[] = [
  { slug: 'cold-email-guide', title: 'The cold email guide', tags: ['cold email'], category: 'Outreach' },
  { slug: 'follow-up-leads', title: 'How to follow up with leads', tags: ['follow up leads'], category: 'Outreach' },
  { slug: 'crm-basics', title: 'CRM basics for agencies', tags: ['crm'], category: 'CRM' },
  { slug: 'pipeline-stages', title: 'Pipeline stages explained', tags: ['pipeline'], category: 'CRM' },
];
const para = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const good = `Following up with a lead means sending a short message after silence. ${para(700)}\n\n## Steps\n\nSee [guide](/blog/cold-email-guide), [follow](/blog/follow-up-leads) and [crm](/blog/crm-basics).`;
const draft = { title: 'Follow up with a lead', slug: 'follow-up-with-a-lead', description: 'A practical guide to following up with a lead after silence, with timing and wording that stays respectful and clear.', body: good, keyword: 'follow up lead' };

describe('draft checks', () => {
  it('passes a sound draft with only claim-free text', () => {
    const c = checkDraft(draft, { posts });
    expect(blocked(c)).toBe(false);
    expect(c.map((x) => x.code)).not.toContain('broken_links');
  });
  it('blocks the things that would break or embarrass the site', () => {
    const bad = checkDraft({ ...draft, slug: 'cold-email-guide', description: '', body: '# Title\n\nshort [x](/blog/nope) <script>alert(1)</script>' }, { posts });
    expect(bad.filter((c) => c.level === 'block').map((c) => c.code)).toEqual(expect.arrayContaining(['slug_taken', 'description_missing', 'too_short', 'h1_in_body', 'broken_links', 'unsafe_html']));
  });
  it('blocks a slug used by another pipeline item and an invalid slug', () => {
    expect(checkDraft({ ...draft, slug: 'mine' }, { posts, otherSlugs: ['mine'] }).map((c) => c.code)).toContain('slug_in_pipeline');
    expect(checkDraft({ ...draft, slug: 'Bad Slug' }, { posts }).map((c) => c.code)).toContain('slug_invalid');
  });
  it('warns about a near-duplicate title and a late keyword', () => {
    const c = checkDraft({ ...draft, title: 'How to follow up with leads', body: `${para(200)} ${good}` }, { posts }).map((x) => x.code);
    expect(c).toContain('similar_title'); expect(c).toContain('keyword_late');
  });
  it('lists sentences with numbers and strong claims for a human', () => {
    const found = claimsToVerify('Plain advice that has no numbers in it at all. Customers report 40% more replies after switching. We guarantee better results for every user.');
    expect(found).toHaveLength(2);
  });
});

describe('helpers', () => {
  it('finds blog links in markdown and html, once each', () => {
    expect(blogLinks('[a](/blog/one) [b](https://runvax.com/blog/two/) <a href="/blog/one">x</a> [c](/pricing)')).toEqual(['one', 'two']);
  });
  it('suggests the most related posts first and none when unrelated', () => {
    expect(suggestLinks('cold email follow up', posts, 2).map((p) => p.slug)).toEqual(['cold-email-guide', 'follow-up-leads']);
    expect(suggestLinks('quantum physics', posts)).toEqual([]);
  });
  it('slugifies, counts words and compares titles', () => {
    expect(slugify('  Hello, World! — Part 2 ')).toBe('hello-world-part-2');
    expect(wordCount('## Heading\n\nOne two [three](/x).')).toBe(4);
    expect(similarity('cold email tips', 'cold email tips')).toBe(1);
  });
  it('counts reviews in the last seven days only', () => {
    const now = new Date('2026-12-24T00:00:00Z');
    expect(withinWeek([new Date('2026-12-20'), new Date('2026-12-01'), null], now)).toBe(1);
  });
  it('writes frontmatter that is published on merge', () => {
    const f = toFrontmatter({ ...draft, tags: ['a'] }, new Date('2026-12-24T10:00:00Z'));
    expect(f).toContain('draft: false'); expect(f).toContain('date: "2026-12-24"'); expect(f).toContain('title: "Follow up with a lead"');
  });
});

describe('inventory of the real blog', () => {
  const inv = buildInventory(new Map());
  it('reads every live post with sane numbers', () => {
    expect(inv.length).toBeGreaterThan(100);
    for (const p of inv.slice(0, 20)) { expect(p.words).toBeGreaterThan(0); expect(p.linksIn).toBeGreaterThanOrEqual(0); expect(p.orphan).toBe(p.linksIn === 0); }
  });
  it('flags posts near page one when search data is present', () => {
    const slug = inv[0].slug;
    const withPerf = buildInventory(new Map([[slug, { clicks: 1, impressions: 100, position: 12 }]])).find((p) => p.slug === slug)!;
    expect(withPerf.perf?.position).toBe(12);
    if (!withPerf.orphan) expect(withPerf.action).toMatch(/page one/);
  });
  it('groups into clusters that add up', () => {
    const c = clusters(inv, false);
    expect(c.reduce((a, x) => a + x.posts, 0)).toBe(inv.length);
    expect(c[0].clicks).toBeNull();
  });
});

describe('admin only', () => {
  it('refuses signed-out and non-admin callers on both methods', async () => {
    const post = () => POST(new NextRequest('http://localhost/api/growth/content', { method: 'POST', body: '{"action":"create","keyword":"x y z"}' }));
    session.get.mockResolvedValue(null);
    expect((await GET()).status).toBe(401); expect((await post()).status).toBe(401);
    session.get.mockResolvedValue({ user: { id: 'u', email: 'someone@example.test' } });
    expect((await GET()).status).toBe(403); expect((await post()).status).toBe(403);
  });
});
