/**
 * What is kept of an erased customer: a keyed hash of each email and phone, per organization, so nobody messages them again by mistake.
 * The details themselves cannot be read back. The key is CRM_DNC_KEY, or NEXTAUTH_SECRET when that is not set. Changing the key in use makes the
 * list unreadable, so before changing NEXTAUTH_SECRET put its old value in CRM_DNC_KEY.
 */
import crypto from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { normEmail, normPhone } from './normalize';

type Db = Prisma.TransactionClient | typeof prisma;
export type DetailKind = 'email' | 'phone';
export interface Detail { kind: DetailKind; /** Normalised: lower-case email, or phone digits with the country code. */ norm: string }

const key = () => process.env.CRM_DNC_KEY || process.env.NEXTAUTH_SECRET || null;
const hash = (secret: string, orgId: string, d: Detail) => crypto.createHmac('sha256', secret).update(`crm-dnc:${orgId}:${d.kind}:${d.norm}`).digest('hex');

export async function keepOut(db: Db, orgId: string, details: Detail[]): Promise<void> {
  const secret = key();
  if (!secret) throw new Error('NEXTAUTH_SECRET is required to record who must not be contacted');
  if (details.length) await db.crmDoNotContact.createMany({ data: details.map((d) => ({ orgId, kind: d.kind, hash: hash(secret, orgId, d) })), skipDuplicates: true });
}

/** Which of these belong to someone who was erased. Throws when it cannot tell, so a sender refuses rather than sends. */
export async function keptOut(orgId: string, details: Detail[]): Promise<Detail[]> {
  if (!details.length) return [];
  const secret = key();
  if (!secret) { if (await prisma.crmDoNotContact.count({ where: { orgId } })) throw new Error('The do-not-contact list cannot be read without its key'); return []; }
  const by = new Map(details.map((d) => [hash(secret, orgId, d), d]));
  const rows = await prisma.crmDoNotContact.findMany({ where: { orgId, hash: { in: Array.from(by.keys()) } }, select: { hash: true } });
  return rows.flatMap((r) => by.get(r.hash) ?? []);
}

/** They have asked to be contacted again, and the team recorded it. */
export async function letBackIn(orgId: string, contactId: string, kind: DetailKind): Promise<void> {
  const secret = key();
  if (!secret) return;
  const c = await prisma.crmContact.findFirst({ where: { id: contactId, orgId }, select: { emailNorm: true, phoneNorm: true, identities: { where: { kind }, select: { norm: true } } } });
  const norms = [kind === 'email' ? c?.emailNorm : c?.phoneNorm, ...(c?.identities ?? []).map((i) => i.norm)].filter((n): n is string => !!n);
  if (norms.length) await prisma.crmDoNotContact.deleteMany({ where: { orgId, kind, hash: { in: norms.map((norm) => hash(secret, orgId, { kind, norm })) } } });
}

/** The same question for a phone number as somebody typed it, for senders outside the CRM. */
export async function phoneKeptOut(scope: { userId: string; orgId?: string | null }, phone: string): Promise<boolean> {
  const orgId = scope.orgId ?? (await prisma.organization.findUnique({ where: { legacyOwnerUserId: scope.userId }, select: { id: true } }))?.id;
  if (!orgId) return false;
  const { defaultCountry } = await import('./service');
  const norm = normPhone(phone, await defaultCountry(orgId));
  return !!norm && (await keptOut(orgId, [{ kind: 'phone', norm }])).length > 0;
}
export const detailsOf = (emails: unknown[], phones: unknown[], country: string): Detail[] => {
  const out = new Map<string, Detail>();
  for (const e of emails) { const norm = normEmail(e); if (norm) out.set(`e${norm}`, { kind: 'email', norm }); }
  for (const p of phones) { const norm = normPhone(p, country); if (norm) out.set(`p${norm}`, { kind: 'phone', norm }); }
  return Array.from(out.values());
};
