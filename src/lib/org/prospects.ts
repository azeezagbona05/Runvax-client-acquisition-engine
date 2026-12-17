import { prisma } from '@/lib/prisma';
import { atLeast, type Role } from './roles';
import { readOnly, type OwnerScope } from './scope';

/**
 * Saved prospects (the classic pipeline) belong to the ORGANIZATION and are shared by every member (decision D1). `scope.where` is
 * `{ userId }` while organization reads are off (the old behaviour), and the active organization's rows when they are on.
 *
 *  read    every member, including viewers
 *  write   every member except viewers
 *  delete  the person who saved it, or a manager / admin / owner  (flag off: the owner of the row, as before)
 *  duplicate check: one saved record per business per organization (a teammate saving the same business gets the existing record)
 * Plan limits (maxProspects) still count the person's own saves: plans and credits stay user-owned until Phase 5.
 */
export const visibleProspect = (id: string, scope: OwnerScope) => ({ AND: [{ id }, scope.where] });
export const findVisibleProspect = (id: string, scope: OwnerScope) => prisma.prospect.findFirst({ where: visibleProspect(id, scope) });
export const prospectsReadOnly = (scope: Pick<OwnerScope, 'role'>) => readOnly(scope);
export const mayDeleteProspect = (scope: Pick<OwnerScope, 'role'>, p: { userId: string }, userId: string) =>
  p.userId === userId || (!!scope.role && atLeast(scope.role as Role, 'manager'));

/** The existing saved record for this business in the caller's scope (organization-wide when reads are on), if any. */
export const findExistingProspect = (businessId: string, scope: OwnerScope) => prisma.prospect.findFirst({ where: { AND: [{ businessId }, scope.where] }, orderBy: { savedAt: 'asc' } });
