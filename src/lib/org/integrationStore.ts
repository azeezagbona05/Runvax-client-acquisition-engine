import { prisma } from '@/lib/prisma';
import { open, seal } from '@/lib/integrations/crypto';

/** Low-level access to organization-owned integrations. Server-only: `secrets` must never be put in a response. */
export type OrgProvider = 'mailbox' | 'wa' | 'webhooks' | 'gcal';
export const ORG_PROVIDERS: readonly OrgProvider[] = ['mailbox', 'wa', 'webhooks', 'gcal'];
export const isOrgProvider = (p: unknown): p is OrgProvider => typeof p === 'string' && (ORG_PROVIDERS as readonly string[]).includes(p);

export async function getOrgIntegration(orgId: string, provider: OrgProvider) {
  const row = await prisma.orgIntegration.findUnique({ where: { orgId_provider: { orgId, provider } } });
  if (!row) return null;
  return { ...row, secrets: open<Record<string, string>>(row.secret) ?? {}, metaObj: (row.meta ?? {}) as Record<string, unknown> };
}

export async function putOrgIntegration(orgId: string, provider: OrgProvider, connectedById: string, secrets: Record<string, string>, meta: Record<string, unknown>) {
  const data = { secret: seal(secrets), meta: meta as object, status: 'connected', statusDetail: null, connectedById, lastCheckedAt: new Date() };
  const existed = !!(await prisma.orgIntegration.findUnique({ where: { orgId_provider: { orgId, provider } }, select: { id: true } }));
  await prisma.orgIntegration.upsert({ where: { orgId_provider: { orgId, provider } }, create: { orgId, provider, ...data }, update: data });
  return { replaced: existed };
}

export async function markOrgStatus(orgId: string, provider: OrgProvider, status: 'connected' | 'error', detail: string | null) {
  await prisma.orgIntegration.updateMany({ where: { orgId, provider }, data: { status, statusDetail: detail ? detail.slice(0, 480) : null, lastCheckedAt: new Date() } });
}

export async function deleteOrgIntegration(orgId: string, provider: OrgProvider) {
  return (await prisma.orgIntegration.deleteMany({ where: { orgId, provider } })).count;
}
