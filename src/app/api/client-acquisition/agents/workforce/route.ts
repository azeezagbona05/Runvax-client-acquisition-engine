import { NextRequest, NextResponse } from 'next/server';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { guardInstalled } from '@/lib/v2Setup';
import { loadTeam } from '@/lib/agents/team';

export const dynamic = 'force-dynamic';

/** GET ?days=7|30|90: the selected workspace's AI employees, their work, schedule and results. Read-only. */
async function handleGet(req: NextRequest) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  const asked = Number(new URL(req.url).searchParams.get('days'));
  return NextResponse.json(await loadTeam(await u.scope(), u.userId, [7, 30, 90].includes(asked) ? asked : 30));
}

export const GET = (req: NextRequest) => guardInstalled(() => handleGet(req));
