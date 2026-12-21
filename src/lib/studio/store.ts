import { prisma } from '@/lib/prisma';
import type { Role } from '@/lib/org/roles';
import { atLeast } from '@/lib/org/roles';
import { cleanLine, sanitizeAdContent, sanitizeBrief, sanitizeStrategy } from './sanitize';
import type { StudioPlan } from './types';

export const STATUSES = ['draft', 'active', 'archived'] as const;
export const canEdit = (role: Role) => atLeast(role, 'agent');

/** Every read and write is keyed by the server-resolved orgId, so another organization's id is simply "not found". */
/** Landing pages, newest first, with their publish state and how many enquiries each has had. */
export const listLandingPages = (orgId: string) => prisma.campaignStudio.findMany({ where: { orgId, status: { not: 'archived' } }, orderBy: { updatedAt: 'desc' }, take: 100, select: { id: true, name: true, updatedAt: true, outreachCampaignId: true, page: { select: { slug: true, status: true } }, forms: { where: { kind: 'embed' }, select: { status: true } }, _count: { select: { submissions: true } } } });

/** Email campaigns this person may connect a page of this organization to: ones they can already open, never another organization's. */
const linkable = (orgId: string, scope: Record<string, unknown>) => ({ AND: [scope, { OR: [{ orgId: null }, { orgId }] }] });
export const linkableCampaigns = (orgId: string, scope: Record<string, unknown>) => prisma.outreachCampaign.findMany({ where: linkable(orgId, scope), orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, name: true } });
export const findLinkable = (orgId: string, scope: Record<string, unknown>, id: string) => prisma.outreachCampaign.findFirst({ where: { AND: [{ id }, linkable(orgId, scope)] }, select: { id: true, name: true } });

/** Connects a landing page to a campaign, or disconnects it (null). Returns null when either one is not the caller's. */
export async function connectCampaign(orgId: string, studioId: string, campaignId: unknown, scope: Record<string, unknown>) {
  const cur = await prisma.campaignStudio.findFirst({ where: { id: studioId, orgId }, select: { id: true } });
  if (!cur) return null;
  if (campaignId !== null && (typeof campaignId !== 'string' || !(await findLinkable(orgId, scope, campaignId)))) return null;
  return prisma.campaignStudio.update({ where: { id: cur.id }, data: { outreachCampaignId: campaignId as string | null } });
}

export const getStudio = (orgId: string, id: string) => prisma.campaignStudio.findFirst({ where: { id, orgId } });

export async function createStudio(orgId: string, userId: string, prompt: string, plan: StudioPlan, outreachCampaignId: string | null = null) {
  return prisma.campaignStudio.create({ data: { orgId, createdById: userId, outreachCampaignId, name: plan.strategy.name.slice(0, 160), prompt: prompt.slice(0, 1500), brief: plan.brief as object, strategy: plan.strategy as object, adContent: plan.adContent as object, source: plan.source } });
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
