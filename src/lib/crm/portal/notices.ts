/** Small notices shown to a customer in their portal. Written only when somebody can read them, and never twice for the same thing. */
import { prisma } from '@/lib/prisma';

export async function portalNotice(orgId: string, contactId: string, n: { body: string; href?: string; key: string }): Promise<void> {
  try {
    if (!(await prisma.crmPortalAccess.count({ where: { orgId, contactId, status: 'active' } }))) return;
    await prisma.crmPortalMessage.createMany({ data: [{ orgId, contactId, kind: 'notice', fromStaff: true, body: n.body.slice(0, 500), href: n.href ?? null, dedupeKey: n.key.slice(0, 120) }], skipDuplicates: true });
  } catch (e) { console.error('[portal] notice failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); }
}
