import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rateLimiter';
import { getAllPosts } from '@/lib/blog';
import { getGithubConfig, openContentDraftPR } from '@/lib/github';
import { searchConsoleMissing } from '@/lib/growth/google';
import { section } from '@/lib/growth/metrics';
import { blogPerformance, buildInventory, clusters } from '@/lib/growth/contentInventory';
import { factCheck, makeBrief, writeDraft, type Brief } from '@/lib/growth/contentAgent';
import { blocked, checkDraft, claimsToVerify, DEFAULT_WEEKLY_LIMIT, slugify, suggestLinks, toFrontmatter, withinWeek, type Check, type PostRef } from '@/lib/growth/contentShared';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;
const headers = { 'Cache-Control': 'no-store' };

interface Stored { checks: Check[]; claims: string[]; factIssues: Array<{ statement: string; problem: string }> | null; factCheckedBody: string | null; acknowledged: boolean }
const EMPTY: Stored = { checks: [], claims: [], factIssues: null, factCheckedBody: null, acknowledged: false };
const weeklyLimit = () => { const n = Number(process.env.GROWTH_MAX_POSTS_PER_WEEK); return Number.isInteger(n) && n > 0 && n <= 14 ? n : DEFAULT_WEEKLY_LIMIT; };
const err = (message: string, status = 400) => NextResponse.json({ error: message }, { status });
const postRefs = (): PostRef[] => getAllPosts().map((p) => ({ slug: p.slug, title: p.title, tags: p.tags, category: p.category }));
const stored = (v: unknown): Stored => ({ ...EMPTY, ...((v && typeof v === 'object') ? v as Partial<Stored> : {}) });
const tagsOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

export async function GET() {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const perf = await section(blogPerformance, searchConsoleMissing());
  const inventory = buildInventory(perf.status === 'ok' ? perf.data : new Map());
  let items: Array<Record<string, unknown>> = []; let tableMissing = false; let used = 0;
  try {
    const rows = await prisma.growthContent.findMany({ orderBy: { updatedAt: 'desc' }, take: 200 });
    const live = new Set(inventory.map((p) => p.slug));
    items = rows.map((r) => ({ ...r, live: r.status === 'pr_open' && live.has(r.slug), state: stored(r.checks) }));
    used = withinWeek(rows.map((r) => r.prOpenedAt));
  } catch { tableMissing = true; }
  return NextResponse.json({
    items, tableMissing, inventory, clusters: clusters(inventory, perf.status === 'ok'),
    performance: perf.status === 'ok' ? { status: 'ok' } : perf,
    limit: { weekly: weeklyLimit(), used },
    config: { openai: !!process.env.OPENAI_API_KEY, github: !!getGithubConfig() },
  }, { headers });
}

type Body = { action?: string; id?: string; keyword?: string; title?: string; description?: string; slug?: string; body?: string; acknowledged?: boolean };

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const b = await req.json().catch(() => null) as Body | null;
  if (!b?.action) return err('Missing action.');
  const audit = (title: string, detail: string) => prisma.adminAuditLog.create({ data: { actorEmail: admin.email, action: 'growth_content', title, detail } }).catch(() => {});

  try {
    if (b.action === 'create') {
      const keyword = (b.keyword ?? '').trim().replace(/\s+/g, ' ');
      if (keyword.length < 3 || keyword.length > 120) return err('Enter the search this post should answer (3 to 120 characters).');
      const title = (b.title ?? '').trim().slice(0, 150) || keyword.replace(/^./, (c) => c.toUpperCase());
      const row = await prisma.growthContent.create({ data: { keyword, title, slug: slugify(title) || slugify(keyword), createdBy: admin.email, tags: [keyword] } });
      return NextResponse.json({ id: row.id }, { headers });
    }

    const row = b.id ? await prisma.growthContent.findUnique({ where: { id: b.id } }) : null;
    if (!row) return err('That item does not exist.', 404);
    const st = stored(row.checks);
    const others = async () => (await prisma.growthContent.findMany({ where: { id: { not: row.id } }, select: { slug: true } })).map((r) => r.slug);
    const recheck = async (d: { title: string; slug: string; description: string; body: string }) => checkDraft({ ...d, keyword: row.keyword }, { posts: postRefs(), otherSlugs: await others() });
    const ai = () => rateLimit(`growth-content-ai:${admin.email}`, { maxRequests: 20, windowMs: 3_600_000 }).ok;

    switch (b.action) {
      case 'delete': {
        await prisma.growthContent.delete({ where: { id: row.id } });
        await audit('Content item deleted', `${row.title} (${row.status})`);
        return NextResponse.json({ ok: true }, { headers });
      }
      case 'brief': {
        if (!process.env.OPENAI_API_KEY) return err('OPENAI_API_KEY is not set.', 409);
        if (row.status === 'approved' || row.status === 'pr_open') return err('This item is already approved.', 409);
        if (!ai()) return err('Too many AI requests this hour. Wait a while.', 429);
        const refs = postRefs();
        const brief = await makeBrief(row.keyword, suggestLinks(row.keyword, refs, 8), refs.map((p) => p.title));
        await prisma.growthContent.update({ where: { id: row.id }, data: { brief: brief as object, status: row.body ? row.status : 'brief' } });
        return NextResponse.json({ ok: true }, { headers });
      }
      case 'draft': {
        if (!process.env.OPENAI_API_KEY) return err('OPENAI_API_KEY is not set.', 409);
        if (!row.brief) return err('Make the brief first.', 409);
        if (row.status === 'approved' || row.status === 'pr_open') return err('This item is already approved.', 409);
        if (!ai()) return err('Too many AI requests this hour. Wait a while.', 429);
        const w = await writeDraft(row.keyword, row.title, row.brief as unknown as Brief);
        let slug = slugify(w.title) || row.slug; const taken = new Set([...getAllPosts().map((p) => p.slug), ...(await others())]);
        for (let i = 2; taken.has(slug); i++) slug = `${slugify(w.title).slice(0, 90)}-${i}`;
        const checks = await recheck({ ...w, slug });
        await prisma.growthContent.update({ where: { id: row.id }, data: { title: w.title.slice(0, 190), description: w.description.slice(0, 250), slug, tags: w.tags, body: w.body, status: 'draft', checks: { ...EMPTY, checks, claims: claimsToVerify(w.body) } as object } });
        await audit('Draft written', `${w.title} (${row.keyword})`);
        return NextResponse.json({ ok: true }, { headers });
      }
      case 'save': {
        if (row.status === 'pr_open') return err('A pull request is already open for this item.', 409);
        const d = { title: (b.title ?? row.title).trim().slice(0, 190), description: (b.description ?? row.description).trim().slice(0, 250), slug: slugify(b.slug ?? row.slug), body: (b.body ?? row.body ?? '').slice(0, 60_000) };
        const changedBody = d.body !== (row.body ?? '');
        const checks = d.body ? await recheck(d) : [];
        // Editing after approval or a fact check withdraws them: they applied to the old text.
        const next: Stored = { ...st, checks, claims: claimsToVerify(d.body), acknowledged: false, ...(changedBody ? { factIssues: null, factCheckedBody: null } : {}) };
        const status = d.body && (row.status === 'approved' || row.status === 'brief' || row.status === 'idea') ? 'draft' : row.status;
        await prisma.growthContent.update({ where: { id: row.id }, data: { ...d, status, checks: next as object, ...(row.status === 'approved' ? { approvedBy: null, approvedAt: null } : {}) } });
        return NextResponse.json({ ok: true }, { headers });
      }
      case 'factcheck': {
        if (!process.env.OPENAI_API_KEY) return err('OPENAI_API_KEY is not set.', 409);
        if (!row.body) return err('There is no draft to check.', 409);
        if (!ai()) return err('Too many AI requests this hour. Wait a while.', 429);
        const issues = await factCheck(row.body);
        await prisma.growthContent.update({ where: { id: row.id }, data: { checks: { ...st, factIssues: issues, factCheckedBody: row.body } as object } });
        return NextResponse.json({ ok: true }, { headers });
      }
      case 'approve': {
        if (row.status !== 'draft' || !row.body) return err('Only a draft can be approved.', 409);
        const checks = await recheck({ title: row.title, slug: row.slug, description: row.description, body: row.body });
        if (blocked(checks)) return err('Fix the blocking problems first.', 409);
        if (st.factIssues === null || st.factCheckedBody !== row.body) return err('Run the fact check on this exact text first.', 409);
        if ((st.factIssues.length || claimsToVerify(row.body).length) && !b.acknowledged) return err('Confirm you have checked the unsupported statements and the numbers and strong claims.', 409);
        await prisma.growthContent.update({ where: { id: row.id }, data: { status: 'approved', approvedBy: admin.email, approvedAt: new Date(), checks: { ...st, checks, acknowledged: true } as object } });
        await audit('Post approved', `${row.title} (/blog/${row.slug})`);
        return NextResponse.json({ ok: true }, { headers });
      }
      case 'unapprove': {
        if (row.status !== 'approved') return err('It is not approved.', 409);
        await prisma.growthContent.update({ where: { id: row.id }, data: { status: 'draft', approvedBy: null, approvedAt: null } });
        return NextResponse.json({ ok: true }, { headers });
      }
      case 'open_pr': {
        if (row.status !== 'approved' || !row.body) return err('Approve the draft first.', 409);
        const gh = getGithubConfig();
        if (!gh) return err('GITHUB_TOKEN and GITHUB_REPO are not set.', 409);
        const checks = await recheck({ title: row.title, slug: row.slug, description: row.description, body: row.body });
        if (blocked(checks)) return err('The draft no longer passes the checks. Edit it and approve again.', 409);
        const used = withinWeek((await prisma.growthContent.findMany({ where: { prOpenedAt: { not: null } }, select: { prOpenedAt: true } })).map((r) => r.prOpenedAt));
        if (used >= weeklyLimit()) return err(`The limit of ${weeklyLimit()} posts sent for review per week is reached. This protects the site from mass-produced content.`, 429);
        const date = new Date();
        const url = await openContentDraftPR(gh, {
          branch: `growth/${row.slug}-${date.toISOString().slice(0, 10)}`.slice(0, 120),
          files: [{ path: `content/blog/${row.slug}.mdx`, content: toFrontmatter({ title: row.title, slug: row.slug, description: row.description, body: row.body, keyword: row.keyword, tags: tagsOf(row.tags) }, date) + row.body + '\n' }],
          prTitle: `Growth: ${row.title}`,
          prBody: `Written for the search “${row.keyword}”. Approved by ${row.approvedBy} in the Growth Command Centre after the quality and fact checks. Merge to publish; close to discard.`,
        });
        await prisma.growthContent.update({ where: { id: row.id }, data: { status: 'pr_open', prUrl: url, prOpenedAt: new Date() } });
        await audit('Pull request opened', `${row.title}: ${url}`);
        return NextResponse.json({ url }, { headers });
      }
    }
    return err('Unknown action.');
  } catch (e) {
    console.error('[growth/content]', e instanceof Error ? e.message : e);
    const message = e instanceof Error ? e.message : 'That did not work.';
    return err(/prisma|invocation|P20\d\d/i.test(message) ? 'The database could not complete that. Is migration 61 applied?' : message.slice(0, 300), 500);
  }
}
