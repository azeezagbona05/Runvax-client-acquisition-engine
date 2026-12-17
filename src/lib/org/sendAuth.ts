import { atLeast, type Role } from './roles';

/**
 * Who may SEND a campaign (decision D3, final):
 *   - the campaign's creator, for their own campaigns
 *   - managers, admins and owners, for any campaign in their organization
 *   - agents never send campaigns created by someone else; viewers never send
 * Enforced on the server, on every send path a person can trigger (email batch, run, WhatsApp batch). The daily cron keeps acting as the
 * campaign's creator.
 *
 * Security limit that follows from "no silent fallback between senders": a campaign that sends from its creator's PERSONAL mailbox or
 * WhatsApp number can only ever be sent by that creator, whatever the role of the person asking. A manager would otherwise be sending
 * with another person's credentials. They can send any campaign that uses the organization's mailbox / number.
 */
export type SendVerdict = { ok: true } | { ok: false; status: 403; error: string };
export function sendVerdict(actor: { userId: string; role: string | null }, c: { userId: string; senderKind: string; waSenderKind?: string; channel?: 'email' | 'whatsapp' }): SendVerdict {
  if (actor.role === 'viewer') return { ok: false, status: 403, error: 'Your role is read-only and cannot send campaigns.' };
  if (c.userId === actor.userId) return { ok: true };
  if (!actor.role || !atLeast(actor.role as Role, 'manager')) return { ok: false, status: 403, error: 'Only the person who created this campaign, or a manager, admin or owner, can send it.' };
  const kind = c.channel === 'whatsapp' ? c.waSenderKind : c.senderKind;
  if (kind !== 'org') return { ok: false, status: 403, error: c.channel === 'whatsapp' ? "This campaign sends from its creator's own WhatsApp number. Only they can send it." : "This campaign sends from its creator's own mailbox. Only they can send it." };
  return { ok: true };
}
