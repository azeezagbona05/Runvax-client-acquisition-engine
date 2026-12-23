import type { WhatsAppDeployment } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { recordAuditSafe } from '@/lib/audit/service';
import { WaError } from './connections';

/**
 * Which AI agent answers on which WhatsApp number. The agent is the organization's own chat agent (the same `assistant` kind Telegram uses);
 * WhatsApp adds no engine of its own. One agent may serve several numbers; a number has at most one ACTIVE deployment (enforced by a unique key).
 */

const clean = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/<[^>]*>/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, n) : '');
export interface DeploymentSettings { welcomeMessage: string }
export const sanitizeSettings = (raw: unknown): DeploymentSettings => { const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>; return { welcomeMessage: clean(r.welcomeMessage, 600) }; };

const audit = (orgId: string, userId: string | null, action: string, d: Pick<WhatsAppDeployment, 'id' | 'name'>, meta?: Record<string, unknown>) =>
  recordAuditSafe(prisma, { orgId, actorType: userId ? 'user' : 'system', actorId: userId ?? undefined, action, targetType: 'whatsapp_deployment', targetId: d.id, targetName: d.name, meta });

export const publicDeployment = (d: WhatsAppDeployment, extra: { agentName?: string | null; phone?: { displayPhone: string | null; verifiedName: string | null } | null } = {}) => ({
  id: d.id, name: d.name, status: d.status, phoneRowId: d.phoneRowId, agentId: d.agentId, agentName: extra.agentName ?? null, phone: extra.phone ?? null,
  settings: sanitizeSettings(d.settings), activatedAt: d.activatedAt, lastMessageAt: d.lastMessageAt, lastErrorAt: d.lastErrorAt, lastErrorCode: d.lastErrorCode, createdAt: d.createdAt,
});

/** The organization's chat agents. Personal agents and other organizations' agents are never listed. */
export async function listAssignableAgents(orgId: string) {
  return prisma.customAgent.findMany({ where: { orgId, kind: 'assistant' }, select: { id: true, name: true, status: true }, orderBy: { createdAt: 'desc' } });
}
async function assignable(orgId: string, agentId: unknown) {
  const a = typeof agentId === 'string' && agentId ? await prisma.customAgent.findFirst({ where: { id: agentId, orgId, kind: 'assistant' }, select: { id: true, name: true, status: true } }) : null;
  if (!a) throw new WaError(400, 'Choose one of this organization’s chat agents.', 'bad_agent');
  return a;
}
/** A number usable for a deployment: in this organization, on a connection that is still connected. */
async function usableNumber(orgId: string, phoneRowId: unknown) {
  const p = typeof phoneRowId === 'string' ? await prisma.whatsAppPhoneNumber.findFirst({ where: { id: phoneRowId, orgId, liveKey: { not: null } }, include: { connection: true } }) : null;
  if (!p) throw new WaError(404, 'WhatsApp number not found.');
  if (p.connection.status !== 'connected') throw new WaError(409, 'This WhatsApp connection needs attention before an agent can be deployed. Reconnect it first.', 'connection_not_ready');
  return p;
}
async function mustGet(orgId: string, id: string) {
  const d = await prisma.whatsAppDeployment.findFirst({ where: { id, orgId, deletedAt: null } });
  if (!d) throw new WaError(404, 'Deployment not found.');
  return d;
}

export async function listDeployments(orgId: string) {
  const ds = await prisma.whatsAppDeployment.findMany({ where: { orgId, deletedAt: null }, orderBy: { createdAt: 'desc' } });
  const agents = await prisma.customAgent.findMany({ where: { orgId, id: { in: ds.map((d) => d.agentId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  const phones = await prisma.whatsAppPhoneNumber.findMany({ where: { orgId, id: { in: ds.map((d) => d.phoneRowId) } }, select: { id: true, displayPhone: true, verifiedName: true } });
  return ds.map((d) => publicDeployment(d, { agentName: agents.find((a) => a.id === d.agentId)?.name, phone: phones.find((p) => p.id === d.phoneRowId) ?? null }));
}

/** A draft: chooses the number and agent, changes nothing live. */
export async function createDeployment(orgId: string, userId: string, input: { phoneRowId?: unknown; agentId?: unknown; name?: unknown; settings?: unknown }) {
  const phone = await usableNumber(orgId, input.phoneRowId); const agent = await assignable(orgId, input.agentId);
  const name = clean(input.name, 120) || `${agent.name} on ${phone.displayPhone ?? 'WhatsApp'}`;
  const d = await prisma.whatsAppDeployment.create({ data: { orgId, phoneRowId: phone.id, agentId: agent.id, name, status: 'draft', settings: sanitizeSettings(input.settings) as object, createdById: userId } });
  await audit(orgId, userId, 'integration.whatsapp.deployment_created', d, { agentId: agent.id, phoneRowId: phone.id });
  return publicDeployment(d, { agentName: agent.name });
}

export async function updateDeployment(orgId: string, userId: string, id: string, patch: { name?: unknown; agentId?: unknown; settings?: unknown }) {
  const d = await mustGet(orgId, id); const data: Record<string, unknown> = {}; let agentChanged = false;
  if (patch.name !== undefined) { const n = clean(patch.name, 120); if (!n) throw new WaError(400, 'Give the deployment a name.'); data.name = n; }
  if (patch.settings !== undefined) data.settings = { ...sanitizeSettings(d.settings), ...sanitizeSettings(patch.settings) };
  if (patch.agentId !== undefined) {
    const a = await assignable(orgId, patch.agentId);
    if (a.id !== d.agentId) { agentChanged = true; data.agentId = a.id; if (d.lastErrorCode === 'agent_deleted') { data.lastErrorCode = null; data.lastErrorAt = null; } }
    if (agentChanged && d.status === 'active' && a.status !== 'active') throw new WaError(400, `“${a.name}” is not active. Activate the agent first, or pause this deployment.`, 'agent_not_active');
  }
  const u = await prisma.whatsAppDeployment.update({ where: { id: d.id }, data });
  await audit(orgId, userId, agentChanged ? 'integration.whatsapp.agent_assigned' : 'integration.whatsapp.deployment_updated', u, agentChanged ? { from: d.agentId, to: u.agentId } : undefined);
  return publicDeployment(u);
}

/** Makes the agent answer on the number. Refused unless the agent is active, the connection is healthy, and no other agent is already live on that number. */
export async function activateDeployment(orgId: string, userId: string, id: string) {
  const d = await mustGet(orgId, id); const phone = await usableNumber(orgId, d.phoneRowId); const agent = await assignable(orgId, d.agentId);
  if (agent.status !== 'active') throw new WaError(400, `“${agent.name}” is not active yet. Activate the agent first, then the deployment.`, 'agent_not_active');
  try {
    const u = await prisma.whatsAppDeployment.update({ where: { id: d.id }, data: { status: 'active', activeKey: phone.id, activatedAt: d.activatedAt ?? new Date(), lastErrorAt: null, lastErrorCode: null } });
    await audit(orgId, userId, 'integration.whatsapp.deployment_activated', u, { agentId: agent.id });
    return publicDeployment(u, { agentName: agent.name });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw new WaError(409, 'Another agent is already answering on this number. Pause that deployment first.', 'number_in_use');
    throw e;
  }
}

export async function pauseDeployment(orgId: string, userId: string, id: string) {
  const d = await mustGet(orgId, id);
  const u = await prisma.whatsAppDeployment.update({ where: { id: d.id }, data: { status: 'paused', activeKey: null } });
  await audit(orgId, userId, 'integration.whatsapp.deployment_paused', u);
  return publicDeployment(u);
}

/** Removes the deployment from the list. Its conversations stay; the number becomes free for another agent. */
export async function deleteDeployment(orgId: string, userId: string, id: string) {
  const d = await mustGet(orgId, id);
  const u = await prisma.whatsAppDeployment.update({ where: { id: d.id }, data: { deletedAt: new Date(), status: 'paused', activeKey: null } });
  await audit(orgId, userId, 'integration.whatsapp.deployment_deleted', u);
  return { ok: true };
}

/** When an agent is deleted, its deployments stop answering and say why; nothing else is lost. */
export async function detachDeploymentsFromAgent(orgId: string | null, agentId: string): Promise<number> {
  if (!orgId) return 0;
  const r = await prisma.whatsAppDeployment.updateMany({ where: { orgId, agentId, deletedAt: null }, data: { agentId: null, status: 'paused', activeKey: null, lastErrorAt: new Date(), lastErrorCode: 'agent_deleted' } });
  return r.count;
}
