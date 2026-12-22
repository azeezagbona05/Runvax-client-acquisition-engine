import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { sanitizeConfig, PUBLISH_MODES, type PublishMode, type VisibilityConfig } from '@/lib/agents/kinds';

export interface PublishSettings { agentId: string | null; mode: PublishMode; paused: boolean; weeklyCap: number }

/** The organization's Visibility Agent (one per organization). A personal workspace also owns agents made before organizations existed. */
export async function orgAgent(orgId: string) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { legacyOwnerUserId: true } });
  const or: Prisma.CustomAgentWhereInput[] = [{ orgId }, ...(org?.legacyOwnerUserId ? [{ orgId: null, userId: org.legacyOwnerUserId }] : [])];
  return prisma.customAgent.findFirst({ where: { kind: 'visibility', OR: or }, orderBy: { createdAt: 'asc' } });
}

/** How this organization publishes. With no agent yet the safest mode applies: a person approves everything. */
export async function getPublishSettings(orgId: string): Promise<PublishSettings> {
  const a = await orgAgent(orgId);
  if (!a) return { agentId: null, mode: 'manual', paused: false, weeklyCap: 3 };
  const c = sanitizeConfig('visibility', a.config) as VisibilityConfig;
  return { agentId: a.id, mode: c.publishMode, paused: c.autopilotPaused, weeklyCap: c.weeklyCap };
}

export async function setPublishSettings(orgId: string, actorId: string, input: { publishMode?: unknown; autopilotPaused?: unknown; weeklyCap?: unknown }): Promise<PublishSettings | { error: string }> {
  const a = await orgAgent(orgId);
  if (!a) return { error: 'Set up your Visibility Agent first.' };
  const cur = sanitizeConfig('visibility', a.config) as VisibilityConfig;
  const next: VisibilityConfig = { ...cur };
  if (input.publishMode !== undefined) { if (!(PUBLISH_MODES as readonly unknown[]).includes(input.publishMode)) return { error: 'Choose manual, scheduled or autopilot.' }; next.publishMode = input.publishMode as PublishMode; }
  if (input.autopilotPaused !== undefined) next.autopilotPaused = input.autopilotPaused === true;
  if (input.weeklyCap !== undefined) { const n = Math.floor(Number(input.weeklyCap)); if (!(n >= 1 && n <= 14)) return { error: 'The weekly limit must be from 1 to 14 articles.' }; next.weeklyCap = n; }
  next.approval = next.publishMode === 'autopilot' ? 'auto' : 'review';
  await prisma.customAgent.update({ where: { id: a.id }, data: { config: next as unknown as Prisma.InputJsonValue } });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'content.settings', targetType: 'agent', targetId: a.id, meta: { mode: next.publishMode, paused: next.autopilotPaused, weeklyCap: next.weeklyCap } });
  return { agentId: a.id, mode: next.publishMode, paused: next.autopilotPaused, weeklyCap: next.weeklyCap };
}
