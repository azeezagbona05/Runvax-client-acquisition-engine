/** A disposable organization with people in sales roles, for the sales and portal integration tests. */
import { prisma } from '@/lib/prisma';
import type { Actor } from '@/lib/crm/core/service';
import { resolveAccess } from '@/lib/crm/sales/access';
import type { Role } from '@/lib/org/roles';

/** Sales records hold on to their organization on purpose, so a test has to take them away first. */
export async function wipeOrgs(slugs: string[]) {
  const ids = (await prisma.organization.findMany({ where: { slug: { in: slugs } }, select: { id: true } })).map((o) => o.id), w = { where: { orgId: { in: ids } } };
  await prisma.crmCreditNote.deleteMany(w); await prisma.crmCustomerNotice.deleteMany(w); await prisma.crmReceipt.deleteMany(w); await prisma.crmInvoice.deleteMany(w); await prisma.crmPayment.deleteMany(w); await prisma.crmCommission.deleteMany(w); await prisma.crmSale.deleteMany(w); await prisma.crmProduct.deleteMany(w); await prisma.orgAuditLog.deleteMany(w);
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
}
export async function makePeople(ids: string[]) {
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  for (const id of ids) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date() } });
}
export async function makeOrg(slug: string, people: Record<string, Role>): Promise<string> {
  const first = Object.keys(people)[0], org = await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: first } });
  for (const [userId, role] of Object.entries(people)) await prisma.membership.create({ data: { orgId: org.id, userId, role, status: 'active' } });
  return org.id;
}
/** The person as the server sees them on a request: role and sales permissions read from the database now. */
export async function as(orgId: string, userId: string): Promise<Actor> {
  const m = await prisma.membership.findFirstOrThrow({ where: { orgId, userId } });
  return { orgId, userId, role: m.role as Role, access: await resolveAccess(orgId, userId, m.role as Role) };
}
/** Waits for work that is started after a save and not waited for. */
export async function until<T>(f: () => Promise<T | null | undefined | false>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const r = await f(); if (r) return r; if (Date.now() > end) throw new Error('It did not happen in time'); await new Promise((ok) => setTimeout(ok, 40)); }
}
