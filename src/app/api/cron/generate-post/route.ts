import { NextRequest, NextResponse } from 'next/server';
import { guardCron } from '@/lib/cron';
import { getAllPosts } from '@/lib/blog';
import { getGithubConfig, openContentDraftPR } from '@/lib/github';
import { draftBatch, toMdx } from '@/lib/nova';
import { logAgentActivity } from '@/lib/agentActivity';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';
export const maxDuration = 300; // a full post can take longer than a minute to write

// Nova (SEO agent) working while nobody's watching: every day, drafts six
// blog posts and opens one PR — never publishes directly. This is a statically
// built site, so a running function can't write into the live deployment;
// merging the PR is the human review step that actually ships the posts.
// Called by Vercel Cron daily, 9am WAT (8am UTC).
// Configure in vercel.json: { "crons": [{ "path": "/api/cron/generate-post", "schedule": "0 8 * * *" }] }

// Runvax admin account — AgentActivity requires a userId, and this cron has
// no per-user context, so its own entries are attributed to the platform
// account whose email is ADMIN_EMAILS[0] (falls back gracefully if unset).
async function platformUserId(): Promise<string | null> {
  const email = (process.env.ADMIN_EMAILS ?? '').split(',')[0]?.trim().toLowerCase();
  if (!email) return null;
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  return user?.id ?? null;
}

export async function GET(req: NextRequest) {
  if (!guardCron(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!process.env.OPENAI_API_KEY) {
    return NextResponse.json({ error: 'OPENAI_API_KEY not configured' }, { status: 500 });
  }

  const githubConfig = getGithubConfig();
  if (!githubConfig) {
    console.error('[/api/cron/generate-post] GITHUB_TOKEN / GITHUB_REPO not configured');
    return NextResponse.json({
      error: 'GITHUB_TOKEN / GITHUB_REPO not configured — Nova can draft but cannot open a PR yet.',
    }, { status: 500 });
  }

  try {
    const posts = await draftBatch(process.env.OPENAI_API_KEY, getAllPosts());
    if (!posts.length) throw new Error('No post could be drafted');

    const date = new Date().toISOString().slice(0, 10);
    const list = posts.map((p) => `- **${p.title}**: ${p.description}`).join('\n');
    const prUrl = await openContentDraftPR(githubConfig, {
      branch: `nova/${date}`,
      files: posts.map((p) => ({ path: `content/blog/${p.slug}.mdx`, content: toMdx(p) })),
      prTitle: `Nova: ${posts.length} new posts for ${date}`,
      prBody: `Drafted by Nova (SEO agent). Check every product claim, delete any post you do not want, then merge to publish. Close the PR to discard them all.\n\n${list}`,
    });

    const userId = await platformUserId();
    if (userId) {
      await logAgentActivity({
        userId,
        agentKey: 'seo',
        action: 'draft_prepared',
        title: `Drafted ${posts.length} new posts`,
        detail: prUrl,
      });
    }

    return NextResponse.json({ ok: true, count: posts.length, prUrl });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed';
    console.error('[/api/cron/generate-post]', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
