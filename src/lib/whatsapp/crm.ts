import { prisma } from '@/lib/prisma';

/**
 * A WhatsApp conversation is stored like any other chat (CustomAgentChat, mirrored to CrmConversation), keyed by this id. It carries the number's row id,
 * so the same customer writing to two of the organization's numbers is two conversations, and a staff reply always leaves from the number they wrote to.
 * The customer's WhatsApp id is their verified phone number (digits with country code), so unlike Telegram the CRM contact can be matched by phone from the first message.
 */
export const waExternalId = (phoneRowId: string, waId: string) => `wa:${phoneRowId}:${waId}`;
export function parseWaExternalId(x: string | null | undefined): { phoneRowId: string; waId: string } | null {
  const m = /^wa:([A-Za-z0-9]{10,40}):(\d{5,20})$/.exec(x ?? ''); return m ? { phoneRowId: m[1], waId: m[2] } : null;
}

/** How a WhatsApp customer is identified in the CRM: their phone (international form) and, when WhatsApp gave one, the name on their profile. Never used to merge on a name. */
export async function whatsappIdentity(externalId: string | null | undefined): Promise<{ phone: string; name: string; label: string } | null> {
  const p = parseWaExternalId(externalId); if (!p) return null;
  const c = await prisma.whatsAppContact.findUnique({ where: { phoneRowId_waId: { phoneRowId: p.phoneRowId, waId: p.waId } }, select: { profileName: true } });
  const phone = `+${p.waId}`; const name = (c?.profileName ?? '').trim();
  return { phone, name, label: name ? `${name} (${phone})` : phone };
}
