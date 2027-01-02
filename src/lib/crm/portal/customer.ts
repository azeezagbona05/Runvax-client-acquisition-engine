/**
 * The customer's side of the portal. A portal customer is a signed-in person with a CrmPortalAccess row: never a member of the organization, and no staff
 * route accepts them. Every function takes the access row that was looked up for THIS signed-in person, and every query is limited to its organization and
 * contact. What is returned is picked field by field: internal notes, cost prices, commission, salespeople and other customers are never selected.
 */
import bcrypt from 'bcryptjs';
import { Prisma, type CrmPortalAccess } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { requireVerifiedUser } from '@/lib/requireUser';
import { sharedRateLimit } from '@/lib/sharedLimit';
import { CrmError, logInteraction } from '../core/service';
import { cleanText } from '../core/normalize';
import { notify, whoFor } from '../core/notify';
import { bookingPageSettings } from '../scheduling/bookingPage';
import { getSettings } from '../scheduling/service';
import { manageUrl } from '../scheduling/manage';
import { fileResponse } from '../sales/files';
import { crmSalesEnabled } from '../sales/flag';
import { invoiceState } from '../sales/invoices';
import { stateOf } from '../sales/sales';
import { businessDetails, salesSettings } from '../sales/settings';
import type { DocSnapshot } from '../sales/docTypes';
import { hashToken } from './staff';

const fail = (e: unknown) => {
  if (e instanceof CrmError) return NextResponse.json({ error: e.message, ...(e.code ? { code: e.code } : {}) }, { status: e.status });
  console.error('[portal]', e instanceof Error ? e.message.slice(0, 200) : 'error');
  return NextResponse.json({ error: 'Something went wrong.' }, { status: 500 });
};
const off = () => NextResponse.json({ error: 'Not found' }, { status: 404 });
/** Somebody signed in, whoever they are. */
export async function portalUser(req: NextRequest, fn: (userId: string) => Promise<Response>): Promise<Response> {
  if (!crmSalesEnabled()) return off();
  const u = await requireVerifiedUser(req); if (!u.ok) return u.response;
  try { return await fn(u.userId); } catch (e) { return fail(e); }
}
/** Somebody signed in who may open this one account. Somebody else's id, a removed one and a made-up one all answer the same. */
export const portalRoute = (req: NextRequest, accessId: string, fn: (x: CrmPortalAccess) => Promise<Response>) => portalUser(req, async (userId) => {
  const x = await openAccess(userId, accessId); if (!x) throw new CrmError(404, 'Account not found');
  return fn(x);
});
/** For people who are not signed in yet: only the invitation routes. */
export async function portalPublic(fn: () => Promise<Response>): Promise<Response> { if (!crmSalesEnabled()) return off(); try { return await fn(); } catch (e) { return fail(e); } }

async function openAccess(userId: string, id: string): Promise<CrmPortalAccess | null> {
  const x = await prisma.crmPortalAccess.findFirst({ where: { id, userId, status: 'active', org: { status: 'active' } } });
  if (!x || !(await prisma.crmContact.count({ where: { id: x.contactId, orgId: x.orgId, deletedAt: null } }))) return null;
  if (!x.lastSeenAt || Date.now() - x.lastSeenAt.getTime() > 600_000) await prisma.crmPortalAccess.update({ where: { id }, data: { lastSeenAt: new Date() } });
  return x;
}
const log = (x: Pick<CrmPortalAccess, 'orgId' | 'userId' | 'contactId'>, action: string, target: { type: string; id: string; name?: string }) => auditOrg(prisma, { orgId: x.orgId, actorType: 'customer', actorId: x.userId, actorLabel: 'Customer (portal)', action, targetType: target.type, targetId: target.id, targetName: target.name });

// ── Accepting an invitation ──────────────────────────────────────────────────────────────────────────────────────────

async function liveInvite(token: unknown) {
  const i = typeof token === 'string' && token.length <= 100 && token ? await prisma.crmPortalInvite.findUnique({ where: { tokenHash: hashToken(token) }, include: { org: { select: { status: true } } } }) : null;
  if (!i || i.org.status !== 'active') throw new CrmError(404, 'This link is not valid. Ask the business to send you a new one.');
  if (i.status === 'accepted') throw new CrmError(410, 'This link was already used. Sign in to open your account.', 'used');
  if (i.status !== 'pending') throw new CrmError(410, 'This link no longer works. Ask the business to send you a new one.');
  if (i.expiresAt < new Date()) throw new CrmError(410, 'This link has expired. Ask the business to send you a new one.');
  if (!(await prisma.crmContact.count({ where: { id: i.contactId, orgId: i.orgId, deletedAt: null } }))) throw new CrmError(410, 'This link no longer works. Ask the business to send you a new one.');
  return i;
}
export async function peekInvite(token: unknown) {
  const i = await liveInvite(token), b = await businessDetails(i.orgId);
  return { business: b.name, email: i.email, hasAccount: !!(await prisma.user.count({ where: { email: i.email } })) };
}
async function claim(tx: Prisma.TransactionClient, i: { id: string; orgId: string; contactId: string; invitedById: string | null }, userId: string) {
  if ((await tx.crmPortalInvite.updateMany({ where: { id: i.id, status: 'pending', expiresAt: { gt: new Date() } }, data: { status: 'accepted', liveKey: null, acceptedAt: new Date() } })).count !== 1) throw new CrmError(410, 'This link was already used. Sign in to open your account.', 'used');
  const x = await tx.crmPortalAccess.upsert({ where: { orgId_userId: { orgId: i.orgId, userId } }, create: { orgId: i.orgId, userId, contactId: i.contactId, invitedById: i.invitedById }, update: { contactId: i.contactId, status: 'active', revokedAt: null, revokedById: null, invitedById: i.invitedById } });
  await auditOrg(tx, { orgId: i.orgId, actorType: 'customer', actorId: userId, actorLabel: 'Customer (portal)', action: 'crm.portal.accepted', targetType: 'crm_contact', targetId: i.contactId });
  await logInteraction(tx, { orgId: i.orgId, contactId: i.contactId, kind: 'system', summary: 'Opened their customer portal account' });
  return x.id;
}
/** With an account already: signed in, and as the very address the invitation went to. */
export async function acceptSignedIn(userId: string, token: unknown): Promise<{ accessId: string }> {
  const i = await liveInvite(token), u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (u?.email?.toLowerCase() !== i.email) throw new CrmError(403, `This invitation is for ${i.email}. Sign in with that address to open it.`, 'other_account');
  return { accessId: await prisma.$transaction((tx) => claim(tx, i, userId)) };
}
/** Without one: the link came to their mailbox, which is the proof a verification email would give. */
export async function acceptNew(p: { token?: unknown; name?: unknown; password?: unknown; terms?: unknown }, ip: string | null): Promise<{ email: string }> {
  const i = await liveInvite(p.token), name = cleanText(p.name, 120), pw = typeof p.password === 'string' ? p.password : '';
  if (!name) throw new CrmError(400, 'Enter your name.');
  if (pw.length < 8 || pw.length > 200) throw new CrmError(400, 'Use a password of at least 8 characters.');
  if (p.terms !== true) throw new CrmError(400, 'You must accept the Terms and Privacy Policy.');
  if (await prisma.user.count({ where: { email: i.email } })) throw new CrmError(409, 'You already have an account with this address. Sign in to continue.', 'has_account');
  const password = await bcrypt.hash(pw, 12);
  try {
    await prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { name, email: i.email, password, plan: 'free', emailVerified: new Date(), registrationIp: ip, termsAcceptedAt: new Date() } });
      await tx.lifecycleEmail.create({ data: { userId: u.id, key: 'optout' } }); // they came for this business, not for RUNVAX's own tips and offers
      await claim(tx, i, u.id);
    });
  } catch (e) { if ((e as { code?: string })?.code === 'P2002') throw new CrmError(409, 'You already have an account with this address. Sign in to continue.', 'has_account'); throw e; }
  return { email: i.email };
}

// ── What they see ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Their businesses. Each is opened on its own; nothing is ever added up across them. */
export async function myAccounts(userId: string) {
  const rows = await prisma.crmPortalAccess.findMany({ where: { userId, status: 'active', org: { status: 'active' } }, orderBy: { createdAt: 'asc' } });
  const live = new Set((await prisma.crmContact.findMany({ where: { id: { in: rows.map((r) => r.contactId) }, deletedAt: null }, select: { id: true } })).map((c) => c.id));
  return Promise.all(rows.filter((r) => live.has(r.contactId)).map(async (r) => ({ id: r.id, business: (await businessDetails(r.orgId)).name, unread: await prisma.crmPortalMessage.count({ where: { orgId: r.orgId, contactId: r.contactId, fromStaff: true, readAt: null } }) })));
}

/** Agreed sales only. A draft or a sale still being talked about is the business's own working note. */
const SEEN = { confirmedAt: { not: null }, status: { in: ['confirmed', 'cancelled'] } } satisfies Prisma.CrmSaleWhereInput;
const mine = (x: CrmPortalAccess) => ({ orgId: x.orgId, contactId: x.contactId });
const fileWhere = (x: CrmPortalAccess): Prisma.CrmFileWhereInput => ({ ...mine(x), shared: true, deletedAt: null, kind: { in: ['customer', 'sale'] } });
const saleRow = { id: true, number: true, saleDate: true, status: true, paymentStatus: true, currency: true, total: true, paid: true, credited: true, refunded: true, outstanding: true, items: { select: { name: true }, orderBy: { position: 'asc' }, take: 3 } } satisfies Prisma.CrmSaleSelect;
type SaleRow = Prisma.CrmSaleGetPayload<{ select: typeof saleRow }>;
const showSale = (s: SaleRow) => ({ id: s.id, number: s.number, date: s.saleDate, state: stateOf(s), currency: s.currency, total: s.total.toFixed(), paid: s.paid.toFixed(), credited: s.credited.toFixed(), refunded: s.refunded.toFixed(), outstanding: s.outstanding.toFixed(), what: s.items.map((i) => i.name).join(', ') });
const showInvoice = (i: Prisma.CrmInvoiceGetPayload<{ include: { sale: true } }>) => ({ id: i.id, number: i.number, state: invoiceState(i, i.sale), issuedAt: i.issuedAt, dueAt: i.dueAt, currency: i.currency, total: i.total.toFixed(), outstanding: i.status === 'cancelled' ? '0' : i.sale.outstanding.toFixed(), saleId: i.saleId, saleNumber: i.sale.number });

/** What happened lately, newest first. Only things the other pages show too. */
async function activity(x: CrmPortalAccess) {
  const w = mine(x), n = 8, by = { orgId: x.orgId, sale: w };
  const [sales, invoices, payments, credits] = await Promise.all([
    prisma.crmSale.findMany({ where: { ...w, ...SEEN }, orderBy: { confirmedAt: 'desc' }, take: n, select: { id: true, number: true, confirmedAt: true, total: true, currency: true } }),
    prisma.crmInvoice.findMany({ where: { ...by, issuedAt: { not: null } }, orderBy: { issuedAt: 'desc' }, take: n, select: { id: true, number: true, status: true, issuedAt: true, total: true, currency: true, saleId: true } }),
    prisma.crmPayment.findMany({ where: { ...by, status: { in: ['recorded', 'confirmed', 'reversed'] } }, orderBy: { createdAt: 'desc' }, take: n, select: { id: true, number: true, kind: true, status: true, createdAt: true, amount: true, currency: true, saleId: true, receipt: { select: { number: true } } } }),
    prisma.crmCreditNote.findMany({ where: { ...by, status: 'issued' }, orderBy: { issuedAt: 'desc' }, take: n, select: { id: true, number: true, issuedAt: true, amount: true, currency: true, saleId: true } }),
  ]);
  return [
    ...sales.map((s) => ({ id: s.id, at: s.confirmedAt!, what: `Purchase ${s.number}`, amount: s.total.toFixed(), currency: s.currency, saleId: s.id })),
    ...invoices.map((i) => ({ id: i.id, at: i.issuedAt!, what: `Invoice ${i.number}${i.status === 'cancelled' ? ' (cancelled)' : ''}`, amount: i.total.toFixed(), currency: i.currency, saleId: i.saleId })),
    ...payments.map((p) => ({ id: p.id, at: p.createdAt, what: p.kind === 'refund' ? 'Refund to you' : p.kind === 'reversal' ? 'A payment entry was corrected' : p.status === 'recorded' ? 'Payment noted, being checked' : p.status === 'reversed' ? 'Payment entered by mistake' : `Payment received${p.receipt ? `, receipt ${p.receipt.number}` : ''}`, amount: p.amount.toFixed(), currency: p.currency, saleId: p.saleId })),
    ...credits.map((c) => ({ id: c.id, at: c.issuedAt, what: `Credit note ${c.number}`, amount: c.amount.toFixed(), currency: c.currency, saleId: c.saleId })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, n);
}

export async function dashboard(x: CrmPortalAccess) {
  const w = mine(x), now = new Date();
  const [b, c, cfg, tz, booking, sums, recent, due, next, unread, notices, files, latest] = await Promise.all([
    businessDetails(x.orgId), prisma.crmContact.findFirstOrThrow({ where: { id: x.contactId, orgId: x.orgId }, select: { name: true, email: true, phone: true, address: true } }), salesSettings(x.orgId), getSettings(x.orgId), bookingPageSettings(x.orgId),
    prisma.crmSale.aggregate({ where: { ...w, ...SEEN, status: 'confirmed' }, _count: true, _sum: { total: true, paid: true, credited: true, refunded: true, outstanding: true } }),
    prisma.crmSale.findMany({ where: { ...w, ...SEEN }, orderBy: { saleDate: 'desc' }, take: 5, select: saleRow }),
    prisma.crmInvoice.findMany({ where: { orgId: x.orgId, status: 'issued', sale: { ...w, paymentStatus: { in: ['unpaid', 'partially_paid'] } } }, include: { sale: true }, orderBy: { dueAt: 'asc' }, take: 5 }),
    prisma.crmAppointment.findMany({ where: { ...w, startsAt: { gt: now }, status: { in: ['confirmed', 'pending_confirmation', 'requested'] } }, orderBy: { startsAt: 'asc' }, take: 3, select: { id: true, startsAt: true, status: true, serviceName: true } }),
    prisma.crmPortalMessage.count({ where: { ...w, kind: 'message', fromStaff: true, readAt: null } }), prisma.crmPortalMessage.findMany({ where: { ...w, kind: 'notice' }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, body: true, href: true, createdAt: true, readAt: true } }),
    prisma.crmFile.count({ where: fileWhere(x) }), activity(x),
  ]);
  const d = (v: Prisma.Decimal | null) => v?.toFixed() ?? '0';
  return {
    business: { name: b.name, email: b.email, phone: b.phone, website: b.website, address: b.address, hasLogo: !!b.logoFileId, paymentInstructions: b.paymentInstructions }, me: c, currency: cfg.currency, timezone: tz.timezone, bookingUrl: booking.on && booking.ready ? booking.url : null,
    totals: { purchases: sums._count, total: d(sums._sum.total), paid: d(sums._sum.paid), credited: d(sums._sum.credited), refunded: d(sums._sum.refunded), outstanding: d(sums._sum.outstanding) }, recent: recent.map(showSale), due: due.map(showInvoice), appointments: next, unread, notices, files, activity: latest, catalogue: cfg.portalCatalogue,
  };
}
export const SECTIONS = ['sales', 'invoices', 'receipts', 'payments', 'documents', 'appointments', 'messages', 'products'] as const;
const PAGE = 50;
/** Products the business chose to show. Never the cost, and nothing at all unless it switched its catalogue on for customers. */
const shown = (x: CrmPortalAccess): Prisma.CrmProductWhereInput => ({ orgId: x.orgId, active: true, inPortal: true });
const showsProducts = async (x: CrmPortalAccess) => { const s = await salesSettings(x.orgId); if (!s.portalCatalogue) throw new CrmError(404, 'Page not found'); return s; };

export async function section(x: CrmPortalAccess, what: string, page = 0, q = ''): Promise<unknown> {
  const w = mine(x), slice = { take: PAGE + 1, skip: PAGE * Math.min(200, Math.max(0, page)) }, more = <T, R>(rows: T[], f: (r: T) => R) => ({ rows: rows.slice(0, PAGE).map(f), more: rows.length > PAGE });
  switch (what) {
    case 'sales': return more(await prisma.crmSale.findMany({ where: { ...w, ...SEEN }, orderBy: [{ saleDate: 'desc' }, { id: 'desc' }], ...slice, select: saleRow }), showSale);
    case 'invoices': return more(await prisma.crmInvoice.findMany({ where: { orgId: x.orgId, issuedAt: { not: null }, sale: w }, orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }], ...slice, include: { sale: true } }), showInvoice);
    case 'receipts': return more(await prisma.crmReceipt.findMany({ where: { orgId: x.orgId, sale: w }, orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }], ...slice, select: { id: true, number: true, kind: true, amount: true, currency: true, issuedAt: true, saleId: true, snapshot: true, sale: { select: { number: true } } } }), ({ sale, snapshot, ...r }) => ({ ...r, amount: r.amount.toFixed(), saleNumber: sale.number, invoiceNumber: (snapshot as unknown as DocSnapshot).payment?.invoice ?? null }));
    // A payment somebody entered by mistake was never theirs to see; one still being checked is, so they know it was noted.
    case 'payments': return more(await prisma.crmPayment.findMany({ where: { orgId: x.orgId, status: { not: 'rejected' }, sale: w }, orderBy: [{ paidAt: 'desc' }, { id: 'desc' }], ...slice, select: { id: true, number: true, kind: true, status: true, amount: true, currency: true, methodLabel: true, reference: true, paidAt: true, saleId: true, sale: { select: { number: true } }, receipt: { select: { id: true, number: true } } } }), ({ sale, ...r }) => ({ ...r, amount: r.amount.toFixed(), saleNumber: sale.number }));
    case 'documents': return more(await prisma.crmFile.findMany({ where: fileWhere(x), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...slice, select: { id: true, name: true, mime: true, size: true, downloadable: true, createdAt: true } }), (r) => r);
    case 'appointments': return { ...more(await prisma.crmAppointment.findMany({ where: w, orderBy: [{ startsAt: 'desc' }, { id: 'desc' }], ...slice, select: { id: true, startsAt: true, endsAt: true, status: true, serviceName: true } }), (r) => ({ ...r, manageUrl: r.startsAt && r.startsAt > new Date() && ['confirmed', 'pending_confirmation', 'requested'].includes(r.status) ? manageUrl(r) : null })), timezone: (await getSettings(x.orgId)).timezone };
    case 'messages': {
      const rows = await prisma.crmPortalMessage.findMany({ where: { ...w, kind: 'message' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...slice, select: { id: true, body: true, fromStaff: true, createdAt: true } });
      await prisma.crmPortalMessage.updateMany({ where: { ...w, kind: 'message', fromStaff: true, readAt: null }, data: { readAt: new Date() } });
      return more(rows, (r) => r);
    }
    case 'products': {
      const s = await showsProducts(x), find = q.trim().slice(0, 100);
      return { currency: s.currency, taxLabel: s.taxLabel, ...more(await prisma.crmProduct.findMany({ where: { AND: [shown(x), ...(find ? [{ OR: [{ name: { contains: find } }, { description: { contains: find } }, { category: { name: { contains: find } } }] }] : [])] }, orderBy: [{ name: 'asc' }, { id: 'asc' }], ...slice, select: { id: true, name: true, description: true, kind: true, price: true, taxRate: true, taxInclusive: true, imageFileId: true, unit: { select: { name: true } }, category: { select: { name: true } } } }),
        ({ unit, category, imageFileId, taxRate, ...p }) => { const rate = (taxRate ?? s.defaultTaxRate)?.toFixed() ?? '0'; return { ...p, price: p.price.toFixed(), taxRate: rate, unit: unit.name, category: category?.name ?? null, picture: !!imageFileId }; }) };
    }
    default: throw new CrmError(404, 'Page not found');
  }
}
/** A product's picture, for a product they may see. */
export async function openPicture(x: CrmPortalAccess, productId: string): Promise<Response> {
  await showsProducts(x);
  const p = await prisma.crmProduct.findFirst({ where: { ...shown(x), id: productId }, select: { imageFileId: true } });
  const f = p?.imageFileId ? await prisma.crmFile.findFirst({ where: { id: p.imageFileId, orgId: x.orgId, kind: 'product', deletedAt: null }, include: { blob: true } }) : null;
  if (!f?.blob) throw new CrmError(404, 'No picture');
  return fileResponse(f, f.blob.data);
}
export async function oneSale(x: CrmPortalAccess, id: string) {
  const s = await prisma.crmSale.findFirst({ where: { id, ...mine(x), ...SEEN }, select: { ...saleRow, subtotal: true, discountTotal: true, taxTotal: true, taxIncluded: true, customerNote: true, items: { orderBy: { position: 'asc' }, select: { name: true, description: true, sku: true, quantity: true, unitName: true, unitPrice: true, discount: true, tax: true, total: true } } } });
  if (!s) throw new CrmError(404, 'Purchase not found');
  const by = { orgId: x.orgId, saleId: id }, [invoices, payments, credits] = await Promise.all([
    prisma.crmInvoice.findMany({ where: { ...by, issuedAt: { not: null } }, orderBy: { issuedAt: 'asc' }, include: { sale: true } }),
    prisma.crmPayment.findMany({ where: { ...by, status: { not: 'rejected' } }, orderBy: [{ paidAt: 'asc' }, { createdAt: 'asc' }], select: { id: true, number: true, kind: true, status: true, amount: true, currency: true, methodLabel: true, reference: true, paidAt: true, receipt: { select: { id: true, number: true } } } }),
    prisma.crmCreditNote.findMany({ where: by, orderBy: { issuedAt: 'asc' }, select: { id: true, number: true, status: true, amount: true, currency: true, reason: true, issuedAt: true } }),
  ]);
  const d = (v: Prisma.Decimal) => v.toFixed();
  return { invoices: invoices.map(showInvoice), payments: payments.map((p) => ({ ...p, amount: p.amount.toFixed() })), credits: credits.map((c) => ({ ...c, amount: c.amount.toFixed() })), sale: { ...showSale(s), subtotal: d(s.subtotal), discountTotal: d(s.discountTotal), taxTotal: d(s.taxTotal), taxIncluded: d(s.taxIncluded), taxLabel: (await salesSettings(x.orgId)).taxLabel, note: s.customerNote, items: s.items.map((i) => ({ name: i.name, description: i.description, sku: i.sku, quantity: d(i.quantity), unit: i.unitName, unitPrice: d(i.unitPrice), discount: d(i.discount), tax: d(i.tax), total: d(i.total) })) } };
}
export async function readNotices(x: CrmPortalAccess) { await prisma.crmPortalMessage.updateMany({ where: { ...mine(x), kind: 'notice', readAt: null }, data: { readAt: new Date() } }); }

export async function write(x: CrmPortalAccess, textIn: unknown) {
  const text = cleanText(textIn, 4000); if (!text) throw new CrmError(400, 'Write a message first.');
  if (!(await sharedRateLimit(`portal-msg:${x.id}`, { maxRequests: 30, windowMs: 3_600_000 })).ok) throw new CrmError(429, 'That is a lot of messages. Please wait a little.');
  const [m, c] = await Promise.all([prisma.crmPortalMessage.create({ data: { ...mine(x), fromUserId: x.userId, body: text } }), prisma.crmContact.findFirst({ where: { id: x.contactId, orgId: x.orgId }, select: { name: true, assigneeId: true } })]);
  await logInteraction(prisma, { ...mine(x), kind: 'reply', summary: `Wrote in the customer portal: ${text.slice(0, 160)}`, body: text });
  await notify(x.orgId, await whoFor(x.orgId, c?.assigneeId), { kind: 'portal', title: `${c?.name ?? 'A customer'} wrote in the portal`, body: text, href: `/crm/contacts/${x.contactId}`, key: `portal:${m.id}` });
  return { id: m.id };
}
export async function openFile(x: CrmPortalAccess, id: string): Promise<Response> {
  const f = await prisma.crmFile.findFirst({ where: { id, ...fileWhere(x) }, include: { blob: true } });
  if (!f?.blob) throw new CrmError(404, 'Document not found');
  if (!f.downloadable) throw new CrmError(403, 'The business has not allowed downloads of this document.');
  await log(x, 'crm.portal.document_opened', { type: 'crm_file', id, name: f.name });
  return fileResponse(f, f.blob.data, true);
}
export async function openPdf(x: CrmPortalAccess, kind: string, id: string, download: boolean): Promise<Response> {
  if (kind !== 'invoice' && kind !== 'receipt' && kind !== 'credit') throw new CrmError(404, 'Document not found');
  const { customerPdf } = await import('../sales/documents'), { pdfResponse } = await import('../sales/pdf'), f = await customerPdf(x.orgId, x.contactId, kind, id);
  await log(x, 'crm.portal.document_opened', { type: `crm_${kind}`, id, name: f.name });
  return pdfResponse(f.name, f.data, download);
}
export async function openLogo(x: CrmPortalAccess): Promise<Response> {
  const s = await salesSettings(x.orgId), f = s.logoFileId ? await prisma.crmFile.findFirst({ where: { id: s.logoFileId, orgId: x.orgId, kind: 'logo', deletedAt: null }, include: { blob: true } }) : null;
  if (!f?.blob) throw new CrmError(404, 'No logo');
  return fileResponse(f, f.blob.data);
}
