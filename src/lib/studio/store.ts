import { prisma } from '@/lib/prisma';
import type { Role } from '@/lib/org/roles';
import { atLeast } from '@/lib/org/roles';
import { cleanLine, sanitizeAdContent, sanitizeBrief, sanitizeStrategy } from './sanitize';
import type { StudioPlan } from './types';

export const STATUSES = ['draft', 'active', 'archived'] as const;
export const canEdit = (role: Role) => atLeast(role, 'agent');

/** Every read and write is keyed by the server-resolved orgId, so another organization's id is simply "not found". */
export const listStudios = (orgId: string) => prisma.campaignStudio.findMany({ where: { orgId, status: { not: 'archived' } }, orderBy: { updatedAt: 'desc' }, take: 100, select: { id: true, name: true, status: true, source: true, updatedAt: true, createdAt: true, brief: true } });
export const getStudio = (orgId: string, id: string) => prisma.campaignStudio.findFirst({ where: { id, orgId } });

export async function createStudio(orgId: string, userId: string, prompt: string, plan: StudioPlan) {
  return prisma.campaignStudio.create({ data: { orgId, createdById: userId, name: plan.strategy.name.slice(0, 160), prompt: prompt.slice(0, 1500), brief: plan.brief as object, strategy: plan.strategy as object, adContent: plan.adContent as object, source: plan.source } });
}

export async function updateStudio(orgId: string, id: string, b: Record<string, unknown>) {
  const cur = await getStudio(orgId, id); if (!cur) return null;
  const data: Record<string, unknown> = {};
  const brief = b.brief !== undefined ? sanitizeBrief(b.brief) : sanitizeBrief(cur.brief);
  if (b.brief !== undefined) data.brief = brief;
  if (b.strategy !== undefined) data.strategy = sanitizeStrategy(b.strategy, brief.objective);
  // Hand edits are the user's own words: their text is allowed to contain anything they type, so the claim filter is not applied to it.
  if (b.adContent !== undefined) data.adContent = sanitizeAdContent(b.adContent, JSON.stringify(b.adContent)).content;
  const name = cleanLine(b.name, 160); if (name) data.name = name;
  if (typeof b.status === 'string' && (STATUSES as readonly string[]).includes(b.status)) data.status = b.status;
  if (!Object.keys(data).length) return cur;
  return prisma.campaignStudio.update({ where: { id: cur.id }, data });
}

export async function replacePlan(orgId: string, id: string, plan: StudioPlan) {
  const cur = await getStudio(orgId, id); if (!cur) return null;
  return prisma.campaignStudio.update({ where: { id: cur.id }, data: { brief: plan.brief as object, strategy: plan.strategy as object, adContent: plan.adContent as object, source: plan.source } });
}
