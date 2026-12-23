import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { workspaceScope } from '@/lib/org/scope';
import { can, isRole, type Role } from '@/lib/org/roles';
import { rateLimit } from '@/lib/rateLimiter';
import { OPERATIONAL, type Category } from './catalog';

export type Surface = 'activity' | 'security';
export interface ActivityAccess { ok: true; surface: Surface; userId: string; orgId: string; role: Role; /** null = every category. Otherwise the only categories this role may read. */ categories: readonly Category[] | null; /** IP address and browser details are for admins only. */ sensitive: boolean }

/**
 * Authorization for every activity-log endpoint. The organization and the role come from the signed-in user's own membership on the
 * server (the browser's organization header is only a request, never believed). Owners and admins read everything; managers read
 * operational activity only; agents, viewers and non-members get nothing.
 */
export async function requireActivityAccess(req: NextRequest, mode: 'read' | 'export' = 'read', surface: Surface = 'activity'): Promise<ActivityAccess | { ok: false; response: NextResponse }> {
  const u = await requireCampaignUser(req);
  if (!u.ok) return u;
  const orgId = workspaceScope(await u.scope()).orgId;
  if (!orgId) return { ok: false, response: NextResponse.json({ error: 'No workspace is selected.' }, { status: 400 }) };
  const m = await prisma.membership.findFirst({ where: { orgId, userId: u.userId, status: 'active', org: { status: 'active' } }, select: { role: true } });
  if (!m || !isRole(m.role)) return { ok: false, response: NextResponse.json({ error: 'Workspace not found.' }, { status: 404 }) };
  const full = can(m.role, 'audit.read');
  // Security & Audit is admin and owner only. Activity is open to managers too, limited to operational categories.
  const allowed = surface === 'security' ? (mode === 'export' ? can(m.role, 'audit.export') : full) : mode === 'export' ? can(m.role, 'audit.export') : full || can(m.role, 'audit.read_operational');
  if (!allowed) return { ok: false, response: NextResponse.json({ error: 'Your role in this organization cannot view the activity log.' }, { status: 403 }) };
  const rl = rateLimit(`activity:${surface}:${mode}:${u.userId}`, mode === 'export' ? { maxRequests: 5, windowMs: 60_000 } : { maxRequests: 120, windowMs: 60_000 });
  if (!rl.ok) return { ok: false, response: NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }) };
  return { ok: true, surface, userId: u.userId, orgId, role: m.role, categories: full ? null : OPERATIONAL, sensitive: full };
}
