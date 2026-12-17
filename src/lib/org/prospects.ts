import { prisma } from '@/lib/prisma';
import { atLeast, type Role } from './roles';
import { readOnly, type OwnerScope } from './scope';

/**
 * Saved prospects (the classic pipeline) belong to the ORGANIZATION and are shared by every member (decision D1). `scope.where` is
 * `{ userId }` while organization reads are off (the old behaviour), and the active organization's rows when they are on.
 *
 *  read    every member, including viewers
 *  write   every member except viewers
 *  delete  SOFT delete by owner / admin / manager only (agents and viewers cannot); records who and when; flag off: the row's owner, as before
 *  duplicate check: one saved record per business per organization (a teammate saving the same business gets the existing record)
 * Plan limits (maxProspects) still count the person's own saves: plans and credits stay user-owned until Phase 5.
 */
export const visibleProspect = (id: string, scope: OwnerScope) => ({ AND: [{ id }, scope.where] });
export const findVisibleProspect = (id: string, scope: OwnerScope) => prisma.prospect.findFirst({ where: visibleProspect(id, scope) });
export const prospectsReadOnly = (scope: Pick<OwnerScope, 'role'>) => readOnly(scope);
/** Approved policy: owner, admin and manager may delete; agent and viewer may not. With organization reads off (no role) the row's owner may, as before. */
export const mayDeleteProspect = (scope: Pick<OwnerScope, 'role'>, p: { userId: string }, userId: string) =>
  scope.role ? atLeast(scope.role as Role, 'manager') : p.userId === userId;

/** A soft-deleted record for this business in this organization, if any (the prisma extension hides these unless `deletedAt` is named). */
export const findTombstone = (businessId: string, orgId: string) => prisma.prospect.findFirst({ where: { orgId, businessId, deletedAt: { not: null } } });

/** The existing saved record for this business in the caller's scope (organization-wide when reads are on), if any. */
export const findExistingProspect = (businessId: string, scope: OwnerScope) => prisma.prospect.findFirst({ where: { AND: [{ businessId }, scope.where] }, orderBy: { savedAt: 'asc' } });
