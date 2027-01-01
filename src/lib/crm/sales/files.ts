/**
 * Files people attach to the CRM. RUNVAX has no separate file store, so the bytes are kept in the database in a table of their own, with a size
 * limit per file and per organization. A file is only ever read back through a permission check, and only as a type that cannot run anything.
 */
import { Prisma, type CrmFile } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { CrmError, maySeeContact, type Actor } from '../core/service';
import { cleanText } from '../core/normalize';
import { adminOnly, may, need } from './route';

export const MAX_FILE = 4 * 1024 * 1024; // the host refuses larger requests
export const MAX_ORG = 500 * 1024 * 1024;
export const FILE_KINDS = ['logo', 'product', 'sale', 'payment', 'customer'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

const OFFICE: Record<string, string> = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
/** What the bytes really are. What the browser says they are is not believed. */
export function sniff(b: Uint8Array, name: string): string | null {
  const at = (o: number, ...x: number[]) => x.every((v, i) => b[o + i] === v), ext = (name.split('.').pop() ?? '').toLowerCase();
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return 'application/pdf';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x50, 0x4b, 0x03, 0x04) && OFFICE[ext]) return OFFICE[ext];
  if ((ext === 'txt' || ext === 'csv') && !b.subarray(0, 4096).includes(0)) { try { new TextDecoder('utf-8', { fatal: true }).decode(b); return ext === 'csv' ? 'text/csv' : 'text/plain'; } catch { return null; } }
  return null;
}
const safeName = (v: string) => (v.replace(/[\u0000-\u001f\u007f"\\/<>|:*?]+/g, '_').replace(/^\.+/, '').trim() || 'file').slice(-180);

const view = (f: CrmFile) => ({ id: f.id, kind: f.kind, name: f.name, mime: f.mime, size: f.size, shared: f.shared, downloadable: f.downloadable, contactId: f.contactId, saleId: f.saleId, paymentId: f.paymentId, uploadedById: f.uploadedById, createdAt: f.createdAt });

/** The record a file hangs on, checked against what this person may see. */
async function parent(a: Actor, kind: FileKind, ids: { contactId?: string | null; saleId?: string | null; paymentId?: string | null }): Promise<{ contactId?: string | null; saleId?: string; paymentId?: string }> {
  if (kind === 'logo' || kind === 'product') return {};
  if (kind === 'customer') {
    if (!ids.contactId || !(await prisma.crmContact.count({ where: { id: ids.contactId, orgId: a.orgId, deletedAt: null } })) || !(await maySeeContact(a, ids.contactId))) throw new CrmError(404, 'Contact not found');
    return { contactId: ids.contactId };
  }
  const { saleScope } = await import('./sales');
  const pay = kind === 'payment' && ids.paymentId ? await prisma.crmPayment.findFirst({ where: { id: ids.paymentId, orgId: a.orgId }, select: { id: true, saleId: true } }) : null;
  const saleId = kind === 'payment' ? pay?.saleId : ids.saleId;
  const sale = saleId ? await prisma.crmSale.findFirst({ where: { AND: [{ id: saleId }, saleScope(a)] }, select: { id: true, contactId: true } }) : null;
  if (!sale) throw new CrmError(404, kind === 'payment' ? 'Payment not found' : 'Sale not found');
  return { contactId: sale.contactId, saleId: sale.id, ...(pay ? { paymentId: pay.id } : {}) };
}

export async function uploadFile(a: Actor, p: { kind: unknown; name: string; bytes: Uint8Array; contactId?: string | null; saleId?: string | null; paymentId?: string | null; shared?: boolean }) {
  const kind = FILE_KINDS.find((k) => k === p.kind);
  if (!kind) throw new CrmError(400, 'Unknown kind of file.');
  if (kind === 'logo') adminOnly(a, 'change the logo'); else if (kind === 'product') need(a, 'products.manage'); else if (kind === 'payment') need(a, 'payments.record');
  else if (kind === 'sale') { if (!may(a, 'sales.create') && !may(a, 'invoices.manage')) need(a, 'sales.create'); } else if (a.role === 'viewer') need(a, 'portal.manage');
  if (p.shared) need(a, 'portal.manage');
  if (!p.bytes.length) throw new CrmError(400, 'That file is empty.');
  if (p.bytes.length > MAX_FILE) throw new CrmError(413, 'That file is too large (the limit is 4 MB).');
  const name = safeName(p.name), mime = sniff(p.bytes, name);
  if (!mime) throw new CrmError(415, 'Use a PDF, picture (PNG, JPG or WebP), Word, Excel, CSV or text file.');
  if (kind === 'logo' && mime !== 'image/png' && mime !== 'image/jpeg') throw new CrmError(415, 'Use a PNG or JPG picture for the logo, so it can be printed on invoices.');
  if (kind === 'product' && !mime.startsWith('image/')) throw new CrmError(415, 'Use a PNG, JPG or WebP picture.');
  const on = await parent(a, kind, p);
  const used = (await prisma.crmFile.aggregate({ where: { orgId: a.orgId, deletedAt: null }, _sum: { size: true } }))._sum.size ?? 0;
  if (used + p.bytes.length > MAX_ORG) throw new CrmError(409, 'Your organization has used all its file space (500 MB). Remove files you no longer need.');
  const f = await prisma.$transaction(async (tx) => {
    const row = await tx.crmFile.create({ data: { orgId: a.orgId, kind, ...on, name, mime, size: p.bytes.length, shared: !!p.shared && !!on.contactId, uploadedById: a.userId, blob: { create: { data: Buffer.from(p.bytes) } } } });
    await auditOrg(tx, { orgId: a.orgId, actorType: 'user', actorId: a.userId, action: 'crm.file.added', targetType: 'crm_file', targetId: row.id, targetName: name, meta: { kind, shared: row.shared } });
    return row;
  }, { timeout: 20_000 });
  return view(f);
}

async function load(a: Actor, id: string) {
  const f = await prisma.crmFile.findFirst({ where: { id, orgId: a.orgId, deletedAt: null } });
  if (!f) throw new CrmError(404, 'File not found');
  await parent(a, f.kind as FileKind, f);
  return f;
}
export async function readFile(a: Actor, id: string) {
  const f = await load(a, id);
  return { file: f, data: (await prisma.crmFileBlob.findUniqueOrThrow({ where: { fileId: id } })).data };
}
export async function listFiles(a: Actor, f: { contactId?: string; saleId?: string }) {
  const where: Prisma.CrmFileWhereInput = { orgId: a.orgId, deletedAt: null };
  if (f.saleId) { await parent(a, 'sale', f); where.saleId = f.saleId; }
  else if (f.contactId) { await parent(a, 'customer', f); where.contactId = f.contactId; where.kind = 'customer'; } // files on a sale are listed with that sale
  else throw new CrmError(400, 'Choose a customer or a sale.');
  return (await prisma.crmFile.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 })).map(view);
}
export async function changeFile(a: Actor, id: string, p: { shared?: unknown; downloadable?: unknown; name?: unknown }) {
  need(a, 'portal.manage');
  const f = await load(a, id);
  if (p.shared === true && !f.contactId) throw new CrmError(409, 'This file does not belong to a customer.');
  const data = { ...(p.shared !== undefined ? { shared: p.shared === true } : {}), ...(p.downloadable !== undefined ? { downloadable: p.downloadable === true } : {}), ...(cleanText(p.name, 180) ? { name: safeName(cleanText(p.name, 180)!) } : {}) };
  const row = await prisma.crmFile.update({ where: { id }, data });
  if (row.shared !== f.shared || row.downloadable !== f.downloadable) await auditOrg(prisma, { orgId: a.orgId, actorType: 'user', actorId: a.userId, action: row.shared ? 'crm.file.shared' : 'crm.file.unshared', targetType: 'crm_file', targetId: id, targetName: row.name, meta: { downloadable: row.downloadable } });
  return view(row);
}
/** Taken out of sight and its bytes freed. That it existed, and who removed it, stays on record. Proof of a payment is never removed. */
export async function removeFile(a: Actor, id: string) {
  const f = await load(a, id);
  if (f.kind === 'payment') throw new CrmError(409, 'Files attached to a payment are kept with the financial record.');
  if (f.kind === 'logo') adminOnly(a, 'remove the logo'); else if (f.kind === 'product') need(a, 'products.manage'); else if (f.uploadedById !== a.userId) need(a, 'portal.manage'); else if (a.role === 'viewer' && !may(a, 'invoices.manage')) need(a, 'portal.manage');
  await prisma.$transaction(async (tx) => {
    await tx.crmFile.update({ where: { id }, data: { deletedAt: new Date(), shared: false } });
    await tx.crmFileBlob.deleteMany({ where: { fileId: id } });
    await auditOrg(tx, { orgId: a.orgId, actorType: 'user', actorId: a.userId, action: 'crm.file.removed', targetType: 'crm_file', targetId: id, targetName: f.name });
  });
}

/** Pictures open in the page; everything else downloads. Nothing in the file can run or load anything. */
export function fileResponse(f: { name: string; mime: string }, data: Uint8Array, download = false): Response {
  const inline = !download && f.mime.startsWith('image/');
  const ascii = f.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return new Response(Buffer.from(data), { headers: { 'Content-Type': f.mime, 'Content-Length': String(data.length), 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'", 'Cache-Control': 'private, no-store' } });
}
