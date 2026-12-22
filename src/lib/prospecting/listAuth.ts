import { NextRequest, NextResponse } from 'next/server';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { findList, listOrgId, mayWrite } from './leadListStore';
import type { OwnerScope } from '@/lib/org/scope';

type Fail = { ok: false; response: NextResponse };
export type ListCtx = { ok: true; userId: string; orgId: string; scope: OwnerScope; write: boolean };

/** The signed-in user, their organization and whether they may change lists. Lists never cross organizations. */
export async function listContext(req: NextRequest): Promise<ListCtx | Fail> {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user;
  const scope = await user.scope();
  const orgId = await listOrgId(scope, user.userId);
  if (!orgId) return { ok: false, response: NextResponse.json({ error: 'Your workspace is not ready for lead lists yet.' }, { status: 409 }) };
  return { ok: true, userId: user.userId, orgId, scope, write: mayWrite(scope) };
}
export const readOnlyResponse = () => NextResponse.json({ error: 'Viewers can look at lead lists but not change them.' }, { status: 403 });

/** A list of the caller's organization, or a 404 (the same answer for a list that belongs to someone else). */
export async function listOr404(ctx: ListCtx, id: string) {
  const list = await findList(ctx.orgId, id);
  return list ? { list } : { response: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
}
