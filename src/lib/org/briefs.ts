import type { NextRequest } from 'next/server';
import { ORG_COOKIE, ORG_HEADER, resolveOrgContext } from './context';
import { buildScope, orgScopedReads } from './scope';

/**
 * Which organization a daily brief (Atlas / Billing) is for. `undefined` means the ORIGINAL behaviour: the person's own AtlasBrief / BillingBrief rows,
 * which keeps all personal history untouched. A business organization (organization reads on) gets its own brief per person in OrgBrief, built from
 * the organization's shared prospects, and readable only by that person: it is never shared with other members or other organizations.
 */
export interface BriefTarget { orgId: string; orgName?: string; prospectWhere: Record<string, unknown> }

export async function briefTarget(req: NextRequest | null, userId: string): Promise<BriefTarget | undefined> {
  if (!orgScopedReads()) return undefined;
  try {
    const requested = req ? (req.headers.get(ORG_HEADER) ?? req.cookies.get(ORG_COOKIE)?.value ?? null) : null;
    const ctx = await resolveOrgContext(userId, requested);
    if (!ctx || ctx.orgKind === 'personal') return undefined;
    return { orgId: ctx.orgId, prospectWhere: buildScope(userId, ctx, true).where };
  } catch { return undefined; }
}
