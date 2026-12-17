import { prisma } from '@/lib/prisma';
import { can, type Role } from './roles';
import { loadMailbox, type UserMailbox } from '@/lib/outreachSender';
import { loadOrgMailbox, NO_ORG_WA_MESSAGE } from './integrations';

/**
 * Which mailbox a campaign sends from is an EXPLICIT choice, stored on the campaign (`senderKind`):
 *   'personal'  the creator's own mailbox (the default; every existing campaign). Replies arrive in that person's inbox.
 *   'org'       the organization's shared mailbox, managed by owners/admins. Replies arrive in the shared inbox and are filed on the same contact.
 * There is never a silent fallback from one to the other: a campaign whose chosen sender is missing does not send.
 */
export type SenderKind = 'personal' | 'org';
export const isSenderKind = (v: unknown): v is SenderKind => v === 'personal' || v === 'org';

/** The mailbox this campaign must use, or null when its chosen sender is not available. */
export async function mailboxForCampaign(c: { senderKind: string; orgId: string | null }, userId: string): Promise<UserMailbox | null> {
  if (c.senderKind === 'org') return c.orgId ? loadOrgMailbox(c.orgId) : null;
  return loadMailbox(userId);
}

export const NO_ORG_MAILBOX_MESSAGE = "This campaign sends from the organization's shared mailbox, which is not connected. An owner or admin can connect it in Integrations.";

/** Validates a requested sender for a campaign being created or edited by someone with `role` in `scopeOrgId`. */
export async function checkSenderChoice(requested: unknown, a: { orgId: string | null; role: string | null }): Promise<{ ok: true; kind: SenderKind | undefined } | { ok: false; error: string; status: number }> {
  if (requested === undefined) return { ok: true, kind: undefined };
  if (!isSenderKind(requested)) return { ok: false, status: 400, error: 'Sender must be "personal" or "org".' };
  if (requested === 'personal') return { ok: true, kind: 'personal' };
  if (!a.orgId) return { ok: false, status: 400, error: 'There is no organization to send from.' };
  if (!a.role || !can(a.role as Role, 'integration.use')) return { ok: false, status: 403, error: 'Your role cannot send from the shared mailbox.' };
  const row = await prisma.orgIntegration.findUnique({ where: { orgId_provider: { orgId: a.orgId, provider: 'mailbox' } }, select: { status: true } });
  if (!row || row.status !== 'connected') return { ok: false, status: 409, error: NO_ORG_MAILBOX_MESSAGE };
  return { ok: true, kind: 'org' };
}

/** Validates the WhatsApp sender for a campaign. Same rules as the mailbox: explicit, role-checked, no silent fallback. */
export async function checkWaSenderChoice(requested: unknown, a: { orgId: string | null; role: string | null }): Promise<{ ok: true; kind: SenderKind | undefined } | { ok: false; error: string; status: number }> {
  if (requested === undefined) return { ok: true, kind: undefined };
  if (!isSenderKind(requested)) return { ok: false, status: 400, error: 'WhatsApp sender must be "personal" or "org".' };
  if (requested === 'personal') return { ok: true, kind: 'personal' };
  if (!a.orgId) return { ok: false, status: 400, error: 'There is no organization to send from.' };
  if (!a.role || !can(a.role as Role, 'integration.use')) return { ok: false, status: 403, error: "Your role cannot send from the organization's WhatsApp number." };
  const row = await prisma.orgIntegration.findUnique({ where: { orgId_provider: { orgId: a.orgId, provider: 'wa' } }, select: { status: true } });
  if (!row || row.status !== 'connected') return { ok: false, status: 409, error: NO_ORG_WA_MESSAGE };
  return { ok: true, kind: 'org' };
}
