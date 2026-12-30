/** Further emails and phones of one contact. They identify the person exactly as the main ones do, so a merged duplicate does not come back. */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { normEmail, normPhone } from './normalize';
import { type Actor, canWrite, CrmError, defaultCountry, logInteraction, visibleContacts } from './service';

type Db = Prisma.TransactionClient | typeof prisma;
const MAX = 10;

/** The live contact that has this email or phone, as its main one or a further one. */
export async function contactByIdentity(orgId: string, kind: 'email' | 'phone', norm: string, db: Db = prisma) {
  const main = await db.crmContact.findFirst({ where: { orgId, ...(kind === 'email' ? { emailNorm: norm } : { phoneNorm: norm }) } });
  return main ?? (await db.crmContactIdentity.findUnique({ where: { orgId_kind_norm: { orgId, kind, norm } }, include: { contact: true } }))?.contact ?? null;
}

async function editable(a: Actor, contactId: string) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const c = await prisma.crmContact.findFirst({ where: { id: contactId, orgId: a.orgId, deletedAt: null, ...visibleContacts(a) }, select: { id: true } });
  if (!c) throw new CrmError(404, 'Contact not found');
}

export async function addIdentity(a: Actor, contactId: string, p: { kind?: unknown; value?: unknown }) {
  await editable(a, contactId);
  const kind = p.kind === 'phone' ? 'phone' : p.kind === 'email' ? 'email' : null;
  if (!kind) throw new CrmError(400, 'Choose email or phone.');
  const value = String(p.value ?? '').trim().slice(0, 190);
  const norm = kind === 'email' ? normEmail(value) : normPhone(value, await defaultCountry(a.orgId));
  if (!norm) throw new CrmError(400, kind === 'email' ? 'That email address does not look right.' : 'That phone number does not look right.');
  const has = await contactByIdentity(a.orgId, kind, norm);
  if (has?.id === contactId) throw new CrmError(409, 'This contact already has that one.');
  if (has) throw new CrmError(409, 'Another contact already has that email or phone. Merge them from Duplicates instead.');
  if ((await prisma.crmContactIdentity.count({ where: { contactId } })) >= MAX) throw new CrmError(409, `A contact can have up to ${MAX} further emails and phones.`);
  const row = await prisma.crmContactIdentity.create({ data: { orgId: a.orgId, contactId, kind, value, norm, createdById: a.userId } })
    .catch((e) => { if ((e as { code?: string }).code === 'P2002') throw new CrmError(409, 'Another contact already has that email or phone.'); throw e; });
  await logInteraction(prisma, { orgId: a.orgId, contactId, kind: 'system', summary: `${kind === 'email' ? 'Email' : 'Phone'} added: ${value}`, actorId: a.userId });
  return { id: row.id };
}

export async function removeIdentity(a: Actor, contactId: string, id: string) {
  await editable(a, contactId);
  const row = await prisma.crmContactIdentity.findFirst({ where: { id, contactId, orgId: a.orgId } });
  if (!row) throw new CrmError(404, 'Not found');
  await prisma.crmContactIdentity.delete({ where: { id } });
  await logInteraction(prisma, { orgId: a.orgId, contactId, kind: 'system', summary: `${row.kind === 'email' ? 'Email' : 'Phone'} removed: ${row.value}`, actorId: a.userId });
}

/** Everything the retired record was known by moves to the one that is kept. Call after the kept record has taken what it was missing. */
export async function moveIdentities(tx: Prisma.TransactionClient, orgId: string, drop: { id: string; email: string | null; emailNorm: string | null; phone: string | null; phoneNorm: string | null }, keep: { id: string; emailNorm: string | null; phoneNorm: string | null }, actorId: string) {
  await tx.crmContactIdentity.updateMany({ where: { orgId, contactId: drop.id }, data: { contactId: keep.id } });
  for (const [kind, value, norm, kept] of [['email', drop.email, drop.emailNorm, keep.emailNorm], ['phone', drop.phone, drop.phoneNorm, keep.phoneNorm]] as const) {
    if (norm && norm !== kept) await tx.crmContactIdentity.upsert({ where: { orgId_kind_norm: { orgId, kind, norm } }, create: { orgId, contactId: keep.id, kind, value: value ?? norm, norm, createdById: actorId }, update: { contactId: keep.id } });
  }
}
