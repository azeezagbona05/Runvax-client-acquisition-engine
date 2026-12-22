import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { workspaceScope } from '@/lib/org/scope';
import { can, isRole, type Action } from '@/lib/org/roles';

/**
 * Dashboard access to an organization's content. The organization is the selected workspace (resolved on the server from the
 * signed-in user's memberships), and the role comes from the membership row itself, so it holds whatever feature flags are set.
 */
export async function requireContentAccess(req: NextRequest, action: Action): Promise<{ ok: true; userId: string; orgId: string } | { ok: false; response: NextResponse }> {
  const u = await requireCampaignUser(req);
  if (!u.ok) return u;
  const orgId = workspaceScope(await u.scope()).orgId;
  if (!orgId) return { ok: false, response: NextResponse.json({ error: 'No workspace is selected.' }, { status: 400 }) };
  const m = await prisma.membership.findFirst({ where: { orgId, userId: u.userId, status: 'active' }, select: { role: true } });
  if (!m || !isRole(m.role)) return { ok: false, response: NextResponse.json({ error: 'Workspace not found.' }, { status: 404 }) };
  if (!can(m.role, action)) return { ok: false, response: NextResponse.json({ error: 'Your role in this organization cannot do that.' }, { status: 403 }) };
  return { ok: true, userId: u.userId, orgId };
}
