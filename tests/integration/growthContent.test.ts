/** The content pipeline's rules against a real MySQL (disposable, local): what may be approved, and when a pull request may open. */
import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import { NextRequest } from 'next/server';

const session = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: session.get }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
const gh = vi.hoisted(() => ({ open: vi.fn(async () => 'https://github.com/x/y/pull/1') }));
vi.mock('@/lib/github', () => ({ getGithubConfig: () => ({ token: 't', repo: 'x/y' }), openContentDraftPR: gh.open }));

import { prisma } from '@/lib/prisma';
import { GET, POST } from '@/app/api/growth/content/route';

process.env.ADMIN_EMAILS = 'boss@example.test';
const call = async (body: Record<string, unknown>) => {
  const res = await POST(new NextRequest('http://localhost/api/growth/content', { method: 'POST', body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() as { error?: string; id?: string; url?: string } };
};
const para = Array.from({ length: 750 }, (_, i) => `word${i}`).join(' ');
const text = `A lead is a person who might buy. ${para}\n\n## Steps\n\n[a](/blog/ai-agency-client-acquisition-playbook) [b](/blog/ai-for-client-acquisition-guide) [c](/blog/signals-a-local-business-needs-an-ai-agent)`;

beforeAll(async () => { session.get.mockResolvedValue({ user: { id: 'u', email: 'boss@example.test', isAdmin: true } }); await prisma.growthContent.deleteMany(); });
afterAll(async () => { await prisma.growthContent.deleteMany(); await prisma.$disconnect(); });

describe('content pipeline', () => {
  it('walks an item from idea to an opened pull request, refusing each shortcut', async () => {
    const created = await call({ action: 'create', keyword: 'what is a lead' });
    const id = created.body.id!;
    expect(created.status).toBe(200);

    // A short draft cannot be approved.
    await call({ action: 'save', id, title: 'What is a lead', slug: 'what-is-a-lead-xyz', description: 'x'.repeat(100), body: 'too short' });
    expect((await call({ action: 'approve', id })).status).toBe(409);

    // A sound draft still needs a fact check on this exact text.
    expect((await call({ action: 'save', id, body: text })).status).toBe(200);
    const row = await prisma.growthContent.findUnique({ where: { id } });
    expect(row?.status).toBe('draft');
    const noFacts = await call({ action: 'approve', id, acknowledged: true });
    expect(noFacts.status).toBe(409); expect(noFacts.body.error).toMatch(/fact check/i);

    // Simulate a completed fact check (the AI call itself is not made in tests), then approval.
    const st = row!.checks as object;
    await prisma.growthContent.update({ where: { id }, data: { checks: { ...st, factIssues: [], factCheckedBody: text } } });
    // This text has no numbers or strong claims, so no acknowledgement is needed.
    const ok = await call({ action: 'approve', id });
    expect(ok.body.error ?? '').toBe('');
    expect((await prisma.growthContent.findUnique({ where: { id } }))?.approvedBy).toBe('boss@example.test');

    // Editing withdraws the approval and the fact check.
    await call({ action: 'save', id, body: `${text} more` });
    const edited = await prisma.growthContent.findUnique({ where: { id } });
    expect(edited?.status).toBe('draft'); expect(edited?.approvedBy).toBeNull();
    expect((edited!.checks as { factIssues: unknown }).factIssues).toBeNull();
    expect((await call({ action: 'open_pr', id })).status).toBe(409);

    // Approve again and open the pull request.
    await prisma.growthContent.update({ where: { id }, data: { checks: { ...(edited!.checks as object), factIssues: [], factCheckedBody: `${text} more` } } });
    expect((await call({ action: 'approve', id, acknowledged: true })).status).toBe(200);
    const pr = await call({ action: 'open_pr', id });
    expect(pr.status).toBe(200);
    expect(gh.open).toHaveBeenCalledTimes(1);
    const arg = gh.open.mock.calls[0] as unknown as [unknown, { files: Array<{ path: string; content: string }> }];
    expect(arg[1].files[0].path).toBe('content/blog/what-is-a-lead-xyz.mdx');
    expect(arg[1].files[0].content.startsWith('---\ntitle: "What is a lead"')).toBe(true);
    expect((await call({ action: 'save', id, body: 'x' })).status).toBe(409); // locked once a PR is open
  });

  it('demands an acknowledgement when the text makes numeric claims', async () => {
    const id = (await call({ action: 'create', keyword: 'claims check post' })).body.id!;
    const claimed = `${text}\n\nCustomers report 40% more replies.`;
    await call({ action: 'save', id, title: 'Claims check post', slug: 'claims-check-xyz', description: 'd'.repeat(100), body: claimed });
    const row = await prisma.growthContent.findUnique({ where: { id } });
    await prisma.growthContent.update({ where: { id }, data: { checks: { ...(row!.checks as object), factIssues: [], factCheckedBody: claimed } } });
    expect((await call({ action: 'approve', id })).status).toBe(409);
    expect((await call({ action: 'approve', id, acknowledged: true })).status).toBe(200);
    await prisma.growthContent.delete({ where: { id } });
  });

  it('stops at the weekly limit', async () => {
    process.env.GROWTH_MAX_POSTS_PER_WEEK = '1';
    const made = await call({ action: 'create', keyword: 'second post idea' });
    const id = made.body.id!;
    await prisma.growthContent.update({ where: { id }, data: { status: 'approved', slug: 'second-post-xyz', title: 'Second post', description: 'd'.repeat(100), body: text, approvedBy: 'boss@example.test' } });
    const r = await call({ action: 'open_pr', id });
    expect(r.status).toBe(429);
    delete process.env.GROWTH_MAX_POSTS_PER_WEEK;
  });

  it('lists items and the inventory', async () => {
    const res = await GET(); const j = await res.json() as { items: unknown[]; inventory: unknown[]; limit: { used: number } };
    expect(j.items.length).toBe(2); expect(j.inventory.length).toBeGreaterThan(100); expect(j.limit.used).toBe(1);
  });
});
