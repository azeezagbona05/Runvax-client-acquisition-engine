/** How an organization sells: currency, tax, what its documents say and how they are numbered. */
import type { CrmSalesSettings, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { CrmError, type Actor } from '../core/service';
import { cleanText, normEmail } from '../core/normalize';
import { decStr, parseDec, RATE_DP } from './money';
import { adminOnly } from './route';
import { canMail, cleanNotices, noticesOf } from './noticeSettings';

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

export interface PayMethod { key: string; label: string; active: boolean }
export const STANDARD_METHODS: PayMethod[] = [['bank_transfer', 'Bank transfer'], ['cash', 'Cash'], ['card', 'Card'], ['mobile_money', 'Mobile money'], ['cheque', 'Cheque'], ['other', 'Other']].map(([key, label]) => ({ key, label, active: true }));
export const methodsOf = (s: Pick<CrmSalesSettings, 'paymentMethods'>): PayMethod[] => (Array.isArray(s.paymentMethods) && s.paymentMethods.length ? (s.paymentMethods as unknown as PayMethod[]) : STANDARD_METHODS);

/** The organization's settings, made from the defaults the first time they are needed. Its pipelines already say which currency it works in. */
export async function salesSettings(orgId: string, db: Db = prisma): Promise<CrmSalesSettings> {
  const row = await db.crmSalesSettings.findUnique({ where: { orgId } });
  if (row) return row;
  const pipe = await db.crmPipeline.findFirst({ where: { orgId, archivedAt: null }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { currency: true } });
  await db.crmSalesSettings.createMany({ data: [{ orgId, currency: pipe?.currency ?? 'USD' }], skipDuplicates: true }); // two first visits at once: one row
  return db.crmSalesSettings.findUniqueOrThrow({ where: { orgId } });
}

const SERIES = { sale: ['salePrefix', 'nextSale'], invoice: ['invoicePrefix', 'nextInvoice'], receipt: ['receiptPrefix', 'nextReceipt'], payment: ['paymentPrefix', 'nextPayment'], credit: ['creditPrefix', 'nextCredit'] } as const;
export type Series = keyof typeof SERIES;
/** The next number in a series. The row stays locked until the transaction ends, so two people never get the same one and a failure leaves no gap. */
export async function nextNumber(tx: Tx, orgId: string, series: Series): Promise<string> {
  await salesSettings(orgId, tx);
  await tx.$queryRaw`SELECT orgId FROM CrmSalesSettings WHERE orgId = ${orgId} FOR UPDATE`;
  const [prefix, next] = SERIES[series];
  // Read by the update itself: an ordinary read here could still see the value from before another sale was saved.
  const s = await tx.crmSalesSettings.update({ where: { orgId }, data: { [next]: { increment: 1 } } });
  return `${s[prefix]}${String(s[next] - 1).padStart(s.numberPadding, '0')}`;
}

/** What goes at the top of a document. Falls back to what the organization already told RUNVAX. */
export async function businessDetails(orgId: string, db: Db = prisma) {
  const [s, org] = await Promise.all([salesSettings(orgId, db), db.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: { select: { businessName: true, website: true } } } })]);
  return { name: s.businessName || org?.settings?.businessName || org?.name || 'Your business', address: s.address, email: s.email, phone: s.phone, website: s.website || org?.settings?.website || null, taxId: s.taxId, taxLabel: s.taxLabel, logoFileId: s.logoFileId, footer: s.footer, paymentInstructions: s.paymentInstructions, terms: s.terms };
}

export async function getSalesSettings(a: Actor) {
  const { channelReady } = await import('../automation/messages');
  const [s, biz, whatsapp, telegram] = await Promise.all([salesSettings(a.orgId), businessDetails(a.orgId), channelReady(a.orgId, 'whatsapp'), channelReady(a.orgId, 'telegram')]);
  const { orgId: _o, updatedById: _u, createdAt: _c, updatedAt: _a, ...rest } = s;
  return { ...rest, defaultTaxRate: s.defaultTaxRate?.toString() ?? null, paymentMethods: methodsOf(s), customerNotices: noticesOf(s), channels: { email: canMail(), whatsapp, telegram }, shownAs: biz.name, currencyLocked: await currencyLocked(a.orgId), canChange: a.role === 'owner' || a.role === 'admin' };
}
/** Once something has been sold, the currency stays: changing it would silently reprice the past. */
const currencyLocked = async (orgId: string) => (await prisma.crmSale.count({ where: { orgId, status: { not: 'draft' } }, take: 1 })) > 0;

const PREFIX = /^[A-Za-z0-9/_.-]{0,12}$/;
export async function saveSalesSettings(a: Actor, p: Record<string, unknown>) {
  adminOnly(a, 'change document and payment settings');
  const cur = await salesSettings(a.orgId), data: Prisma.CrmSalesSettingsUpdateInput = {};
  const text = (k: 'businessName' | 'address' | 'phone' | 'website' | 'taxId' | 'footer' | 'paymentInstructions' | 'terms', max: number) => { if (p[k] !== undefined) data[k] = cleanText(p[k], max); };
  text('businessName', 160); text('address', 400); text('phone', 40); text('website', 255); text('taxId', 60); text('footer', 500); text('paymentInstructions', 1000); text('terms', 6000);
  if (p.email !== undefined) { const e = p.email ? normEmail(p.email) : null; if (p.email && !e) throw new CrmError(400, 'That email address does not look right.'); data.email = e; }
  if (p.taxLabel !== undefined) data.taxLabel = cleanText(p.taxLabel, 20) ?? 'Tax';
  if (p.defaultTaxRate !== undefined) data.defaultTaxRate = rateOf(p.defaultTaxRate);
  if (p.currency !== undefined && String(p.currency).toUpperCase() !== cur.currency) {
    const c = String(p.currency).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(c)) throw new CrmError(400, 'Use a three-letter currency code, such as USD or NGN.');
    if (await currencyLocked(a.orgId)) throw new CrmError(409, 'The currency cannot change once sales have been recorded in it.');
    data.currency = c;
  }
  for (const k of ['salePrefix', 'invoicePrefix', 'receiptPrefix', 'paymentPrefix', 'creditPrefix'] as const) if (p[k] !== undefined) {
    const v = String(p[k] ?? '').trim();
    if (!PREFIX.test(v)) throw new CrmError(400, 'A prefix is up to 12 letters, numbers, dots, dashes or slashes.');
    data[k] = v;
  }
  for (const k of ['nextSale', 'nextInvoice', 'nextReceipt', 'nextPayment', 'nextCredit'] as const) if (p[k] !== undefined) {
    const n = Number(p[k]);
    if (!Number.isInteger(n) || n < 1 || n > 999_999_999) throw new CrmError(400, 'The next number is a whole number.');
    if (n < cur[k]) throw new CrmError(409, 'The next number can only go up, so no number is ever used twice.');
    data[k] = n;
  }
  const whole = (k: 'numberPadding' | 'dueDays' | 'dueSoonDays', min: number, max: number, label: string) => { if (p[k] === undefined) return; const n = Number(p[k]); if (!Number.isInteger(n) || n < min || n > max) throw new CrmError(400, `${label} is a whole number from ${min} to ${max}.`); data[k] = n; };
  whole('numberPadding', 1, 9, 'The number of digits'); whole('dueDays', 0, 365, 'The days to pay'); whole('dueSoonDays', 0, 30, 'The days before an invoice is due');
  if (p.autoReceipt !== undefined) data.autoReceipt = p.autoReceipt === true;
  if (p.aiCatalogue !== undefined) data.aiCatalogue = p.aiCatalogue === true;
  if (p.portalCatalogue !== undefined) data.portalCatalogue = p.portalCatalogue === true;
  if (p.customerNotices !== undefined) data.customerNotices = cleanNotices(p.customerNotices) as unknown as Prisma.InputJsonValue;
  if (p.strictAssignment !== undefined) data.strictAssignment = p.strictAssignment === true;
  if (p.paymentMethods !== undefined) data.paymentMethods = cleanMethods(p.paymentMethods) as unknown as Prisma.InputJsonValue;
  if (p.logoFileId !== undefined) {
    if (p.logoFileId && !(await prisma.crmFile.count({ where: { id: String(p.logoFileId), orgId: a.orgId, kind: 'logo', deletedAt: null } }))) throw new CrmError(400, 'Upload the logo first.');
    data.logoFileId = p.logoFileId ? String(p.logoFileId) : null;
  }
  if (Object.keys(data).length) {
    const was = Object.fromEntries(Object.keys(data).map((k) => [k, (cur as unknown as Record<string, unknown>)[k] ?? null]));
    await prisma.$transaction(async (tx) => {
      await tx.crmSalesSettings.update({ where: { orgId: a.orgId }, data: { ...data, updatedById: a.userId } });
      await auditOrg(tx, { orgId: a.orgId, actorType: 'user', actorId: a.userId, action: 'crm.sales.settings', before: JSON.parse(JSON.stringify(was)), after: JSON.parse(JSON.stringify(data)) });
    });
  }
  return getSalesSettings(a);
}

export function rateOf(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const r = parseDec(v, RATE_DP);
  if (r === null || r < BigInt(0) || r > BigInt(100_000)) throw new CrmError(400, 'A tax rate is between 0 and 100 percent.');
  return decStr(r, RATE_DP);
}
function cleanMethods(v: unknown): PayMethod[] {
  const out: PayMethod[] = [];
  for (const m of Array.isArray(v) ? v.slice(0, 20) : []) {
    const label = cleanText((m as PayMethod)?.label, 40); if (!label) continue;
    const given = String((m as PayMethod).key ?? '');
    const key = /^[a-z0-9_]{1,24}$/.test(given) ? given : label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || `method_${out.length + 1}`;
    if (!out.some((x) => x.key === key)) out.push({ key, label, active: (m as PayMethod).active !== false });
  }
  if (!out.some((m) => m.active)) throw new CrmError(400, 'Keep at least one way to pay.');
  return out;
}
