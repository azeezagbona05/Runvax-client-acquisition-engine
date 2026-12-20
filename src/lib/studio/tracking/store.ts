import { prisma } from '@/lib/prisma';
import { parseTracking, resolveTracking, type ResolvedTracking } from './config';

const ORG_KEY = 'org';
export const getTracking = (orgId: string, studioId: string | null) => prisma.campaignTracking.findUnique({ where: { orgId_scopeKey: { orgId, scopeKey: studioId ?? ORG_KEY } } });

/** Saves the organization default (studioId null) or one campaign's overrides. The campaign must belong to the organization. */
export async function saveTracking(orgId: string, studioId: string | null, userId: string, raw: unknown) {
  if (studioId && !(await prisma.campaignStudio.findFirst({ where: { id: studioId, orgId }, select: { id: true } }))) return null;
  const { values, errors } = parseTracking(raw);
  if (Object.keys(errors).length) return { errors };
  const scopeKey = studioId ?? ORG_KEY;
  const saved = await prisma.campaignTracking.upsert({ where: { orgId_scopeKey: { orgId, scopeKey } }, create: { orgId, scopeKey, studioId, updatedById: userId, ...values }, update: { updatedById: userId, ...values } });
  return { saved };
}

/** What a campaign's page actually loads. */
export async function effectiveTracking(orgId: string, studioId: string): Promise<ResolvedTracking> {
  const [org, own] = await Promise.all([getTracking(orgId, null), getTracking(orgId, studioId)]);
  return resolveTracking(org as never, own as never);
}
