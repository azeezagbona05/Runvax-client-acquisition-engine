import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireCampaignUser } from '@/lib/campaignAuth';

export const dynamic = 'force-dynamic';

/** GET: the reviews and articles of the selected workspace's Visibility Agents, newest first. */
export async function GET(req: NextRequest) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  const posts = await prisma.customAgentPost.findMany({
    where: { agent: { ...(await u.scope()).agentWhere, kind: 'visibility' }, status: { not: 'rejected' } },
    orderBy: { createdAt: 'desc' }, take: 200,
    select: { id: true, agentId: true, title: true, summary: true, status: true, createdAt: true, publishedAt: true, agent: { select: { name: true } } },
  });
  return NextResponse.json({ posts: posts.map(({ agent, ...p }) => ({ ...p, agentName: agent.name })) });
}
