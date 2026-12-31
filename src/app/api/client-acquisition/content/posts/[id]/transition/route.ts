import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { workspaceScope } from '@/lib/org/scope';
import { can, isRole } from '@/lib/org/roles';
import { isStatus, isTransition, permissionFor } from '@/lib/content/lifecycle';
import { FULL, transitionPost } from '@/lib/content/posts';
import { getPublishSettings } from '@/lib/content/mode';
import { presentStudioPost } from '@/lib/content/studio';
import { flush } from '@/lib/content/webhooks';

export const dynamic = 'force-dynamic';

/** POST { action, scheduledFor?, seenAt? } : one lifecycle step (submit_review, approve, schedule, publish, unpublish, archive, restore, ...). The role needed depends on the step. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  const orgId = workspaceScope(await u.scope()).orgId;
  if (!orgId) return NextResponse.json({ error: 'No workspace is selected.' }, { status: 400 });
  const m = await prisma.membership.findFirst({ where: { orgId, userId: u.userId, status: 'active' }, select: { role: true } });
  if (!m || !isRole(m.role)) return NextResponse.json({ error: 'Workspace not found.' }, { status: 404 });
  const { id } = await ctx.params;
  const b = await req.json().catch(() => ({})) as { action?: unknown; scheduledFor?: unknown; seenAt?: unknown };
  if (!isTransition(b.action)) return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  const cur = await prisma.blogPost.findFirst({ where: { id, orgId }, select: { status: true } });
  if (!cur) return NextResponse.json({ error: 'Article not found.' }, { status: 404 });
  if (!can(m.role, permissionFor(b.action, isStatus(cur.status) ? cur.status : 'draft'))) return NextResponse.json({ error: 'Your role in this organization cannot do that.' }, { status: 403 });
  const at = typeof b.scheduledFor === 'string' ? new Date(b.scheduledFor) : null;
  const seen = typeof b.seenAt === 'string' && !Number.isNaN(Date.parse(b.seenAt)) ? new Date(b.seenAt) : null;
  const r = await transitionPost(orgId, id, b.action, { type: 'user', id: u.userId }, (await getPublishSettings(orgId)).mode, { scheduledFor: at, seen });
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: r.status });
  await flush(orgId);
  const full = await prisma.blogPost.findUniqueOrThrow({ where: { id: r.post.id }, include: FULL });
  return NextResponse.json({ post: presentStudioPost(full, false) });
}
