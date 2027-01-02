/**
 * Commission. When a sale is confirmed, the rules in force are written onto it as a plan; from then on only the plan counts, so changing a rule never
 * changes an earlier sale. After anything that matters (confirmed, paid, refunded, reversed, cancelled) the amount due is worked out again and only the
 * DIFFERENCE is added as a new line with the sum behind it. Nothing that was approved or paid is ever altered: a refund adds a negative line.
 * Calculating, approving and paying are three separate steps.
 */
import { Prisma, type CrmCommissionRule } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { canSeeAll, CrmError, teamOf, type Actor } from '../core/service';
import { cleanText } from '../core/normalize';
import { currencyDp, decStr, divRound, minor, parseDec, percentOf, RATE_DP, share, sum } from './money';
import { may, need } from './route';
import { salesSettings } from './settings';
import type { Tx } from './sales';

const ZERO = BigInt(0);
export const BASES = ['fixed', 'sale', 'collected'] as const;
export const BASIS_LABEL: Record<string, string> = { fixed: 'A fixed amount for each sale', sale: 'A percentage of the sale', collected: 'A percentage of the money received' };

interface Part { ruleId: string; name: string; basis: string; value: string; earnedOn: string; /** What the percentage is taken from: the lines this rule covers, after discount and before tax. */ base: string; lines: string[] }
interface Plan { userId: string; parts: Part[] }

/** The most particular rule wins: a person before a product, a product before a category, then the general rule. Newest first when two are equal. Pure. */
export function pickRule<T extends Pick<CrmCommissionRule, 'userId' | 'productId' | 'categoryId' | 'createdAt'>>(rules: T[], userId: string, line: { productId: string | null; categoryId: string | null }): T | null {
  const fits = rules.filter((r) => (!r.userId || r.userId === userId) && (!r.productId || r.productId === line.productId) && (!r.categoryId || r.categoryId === line.categoryId));
  const score = (r: T) => (r.userId ? 4 : 0) + (r.productId ? 2 : 0) + (r.categoryId ? 1 : 0);
  return fits.sort((x, y) => score(y) - score(x) || y.createdAt.getTime() - x.createdAt.getTime())[0] ?? null;
}

/** What one part of the plan comes to right now. Pure, in the currency's smallest unit. */
export function dueFor(p: Pick<Part, 'basis' | 'value' | 'earnedOn' | 'base'>, s: { status: string; total: bigint; paid: bigint; refunded: bigint; credited?: bigint }, dp: number): bigint {
  if (s.status !== 'confirmed') return ZERO;
  const off = s.credited ?? ZERO, back = s.refunded + off, gone = s.refunded > ZERO && s.refunded >= s.paid, base = minor(p.base, dp);
  if (p.basis === 'collected') return s.total === ZERO ? ZERO : share(percentOf(base, parseDec(p.value, RATE_DP) ?? ZERO), s.paid - s.refunded, s.total);
  const earned = !gone && (p.earnedOn === 'confirmed' || s.paid >= s.total - off);
  if (!earned) return ZERO;
  if (p.basis === 'fixed') return minor(p.value, dp);
  const whole = percentOf(base, parseDec(p.value, RATE_DP) ?? ZERO);
  return back > ZERO && s.total > ZERO ? divRound(whole * (s.total - back), s.total) : whole; // what was credited or given back was not sold in the end
}

async function makePlan(tx: Tx, saleId: string) {
  const s = await tx.crmSale.findUniqueOrThrow({ where: { id: saleId }, include: { items: { orderBy: { position: 'asc' } } } });
  let plan: Plan | null = null;
  if (s.salespersonId) {
    const on = s.saleDate, rules = await tx.crmCommissionRule.findMany({ where: { orgId: s.orgId, active: true, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: on } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: on } }] }] } });
    const dp = currencyDp(s.currency), by = new Map<string, { rule: CrmCommissionRule; base: bigint; lines: string[] }>();
    for (const i of s.items) {
      const r = pickRule(rules, s.salespersonId, i); if (!r) continue;
      const g = by.get(r.id) ?? { rule: r, base: ZERO, lines: [] };
      g.base += minor(i.total, dp) - minor(i.tax, dp); g.lines.push(i.name.slice(0, 80)); by.set(r.id, g);
    }
    plan = { userId: s.salespersonId, parts: Array.from(by.values()).map((g) => ({ ruleId: g.rule.id, name: g.rule.name, basis: g.rule.basis, value: g.rule.value.toFixed(), earnedOn: g.rule.earnedOn, base: decStr(g.base, dp), lines: g.lines.slice(0, 20) })) };
  }
  await tx.crmSale.update({ where: { id: saleId }, data: { commissionPlan: plan?.parts.length ? (plan as unknown as Prisma.InputJsonValue) : Prisma.DbNull } });
}

/** Brings the commission lines up to date with the sale. Call it while the sale is locked. Running it twice adds nothing. */
export async function syncCommission(tx: Tx, saleId: string, why: string, paymentId: string | null = null) {
  const s = await tx.crmSale.findUniqueOrThrow({ where: { id: saleId } }), plan = s.commissionPlan as unknown as Plan | null;
  if (!plan?.parts?.length) return;
  const dp = currencyDp(s.currency), rows = await tx.crmCommission.findMany({ where: { saleId } });
  const now = { status: s.status, total: minor(s.total, dp), paid: minor(s.paid, dp), refunded: minor(s.refunded, dp), credited: minor(s.credited, dp) };
  let n = rows.length;
  for (const p of plan.parts) {
    const due = dueFor(p, now, dp), had = sum(rows.filter((r) => r.status !== 'void' && r.userId === plan.userId && (r.calc as { ruleId?: string })?.ruleId === p.ruleId).map((r) => minor(r.amount, dp)));
    if (due === had) continue;
    const calc = { ...p, total: s.total.toFixed(), paid: s.paid.toFixed(), refunded: s.refunded.toFixed(), credited: s.credited.toFixed(), due: decStr(due, dp), before: decStr(had, dp), why };
    await tx.crmCommission.create({ data: { orgId: s.orgId, userId: plan.userId, saleId, paymentId, ruleId: (await tx.crmCommissionRule.count({ where: { id: p.ruleId } })) ? p.ruleId : null, key: `${saleId}:${n++}`, amount: decStr(due - had, dp), currency: s.currency, calc } });
  }
}
export async function earnForSale(tx: Tx, saleId: string) { await makePlan(tx, saleId); await syncCommission(tx, saleId, 'The sale was confirmed'); }
/** The salesperson or the lines changed before anything was approved: start again from the rules, keeping the earlier lines marked as void. */
export async function redoForSale(tx: Tx, saleId: string) {
  if (await tx.crmCommission.count({ where: { saleId, status: { in: ['approved', 'paid'] } } })) return;
  await tx.crmCommission.updateMany({ where: { saleId, status: 'earned' }, data: { status: 'void', voidReason: 'The sale was changed' } });
  await makePlan(tx, saleId); await syncCommission(tx, saleId, 'The sale was changed');
}
export const takeBackForSale = (tx: Tx, saleId: string, why: string) => syncCommission(tx, saleId, why);

// ── Rules ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function listRules(a: Actor) {
  if (!may(a, 'commissions.view')) need(a, 'commissions.manage');
  const [rows, s] = await Promise.all([prisma.crmCommissionRule.findMany({ where: { orgId: a.orgId }, orderBy: [{ active: 'desc' }, { createdAt: 'desc' }] }), salesSettings(a.orgId)]);
  const [products, categories] = await Promise.all([
    prisma.crmProduct.findMany({ where: { orgId: a.orgId, id: { in: rows.map((r) => r.productId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
    prisma.crmProductCategory.findMany({ where: { orgId: a.orgId }, select: { id: true, name: true } }),
  ]);
  const nm = (l: { id: string; name: string }[], id: string | null) => (id ? l.find((x) => x.id === id)?.name ?? 'Removed' : null);
  return { currency: s.currency, canManage: may(a, 'commissions.manage'), rules: rows.map(({ orgId: _o, ...r }) => ({ ...r, value: r.value.toFixed(), productName: nm(products, r.productId), categoryName: nm(categories, r.categoryId) })) };
}
export interface RuleInput { name?: unknown; basis?: unknown; value?: unknown; earnedOn?: unknown; userId?: unknown; productId?: unknown; categoryId?: unknown; startsAt?: unknown; endsAt?: unknown; active?: unknown }
export async function saveRule(a: Actor, id: string | null, p: RuleInput) {
  need(a, 'commissions.manage');
  const was = id ? await prisma.crmCommissionRule.findFirst({ where: { id, orgId: a.orgId } }) : null;
  if (id && !was) throw new CrmError(404, 'Rule not found');
  const get = <K extends keyof RuleInput>(k: K) => (p[k] !== undefined ? p[k] : (was as Record<string, unknown> | null)?.[k]);
  const name = cleanText(get('name'), 80); if (!name) throw new CrmError(400, 'Give the rule a name.');
  const basis = BASES.find((b) => b === get('basis')); if (!basis) throw new CrmError(400, 'Choose what the commission is based on.');
  const s = await salesSettings(a.orgId), raw = get('value'), v = parseDec(raw && typeof raw === 'object' ? String(raw) : raw, basis === 'fixed' ? currencyDp(s.currency) : RATE_DP);
  if (v === null || v <= ZERO) throw new CrmError(400, basis === 'fixed' ? 'Enter an amount of more than zero.' : 'Enter a percentage of more than zero.');
  if (basis !== 'fixed' && v > BigInt(100_000)) throw new CrmError(400, 'A percentage cannot be more than 100.');
  const userId = get('userId') ? String(get('userId')) : null, productId = get('productId') ? String(get('productId')) : null, categoryId = productId ? null : get('categoryId') ? String(get('categoryId')) : null;
  if (userId && userId !== was?.userId && !(await prisma.membership.count({ where: { orgId: a.orgId, userId, status: 'active' } }))) throw new CrmError(400, 'That person is not in this organization.');
  if (productId && productId !== was?.productId && !(await prisma.crmProduct.count({ where: { id: productId, orgId: a.orgId } }))) throw new CrmError(400, 'That product is not there any more.');
  if (categoryId && categoryId !== was?.categoryId && !(await prisma.crmProductCategory.count({ where: { id: categoryId, orgId: a.orgId } }))) throw new CrmError(400, 'That category is not there any more.');
  const day = (k: 'startsAt' | 'endsAt') => { const x = get(k); if (!x) return null; const d = new Date(x as string); if (isNaN(d.getTime())) throw new CrmError(400, 'Choose a real date.'); return d; };
  const startsAt = day('startsAt'), endsAt = day('endsAt');
  if (startsAt && endsAt && endsAt <= startsAt) throw new CrmError(400, 'The rule has to end after it starts.');
  const data = { name, basis, value: decStr(v, basis === 'fixed' ? currencyDp(s.currency) : RATE_DP), earnedOn: basis === 'collected' ? 'paid' : get('earnedOn') === 'confirmed' ? 'confirmed' : 'paid', userId, productId, categoryId, startsAt, endsAt, active: get('active') !== false };
  const { audit } = await import('./sales');
  return prisma.$transaction(async (tx) => {
    const r = id ? await tx.crmCommissionRule.update({ where: { id }, data }) : await tx.crmCommissionRule.create({ data: { ...data, orgId: a.orgId, createdById: a.userId } });
    await audit(tx, a, 'crm.commission.rule', { type: 'crm_commission_rule', id: r.id, name }, { ...(was ? { before: { basis: was.basis, value: was.value.toFixed(), active: was.active } } : {}), after: { basis, value: data.value, active: data.active } });
    return { id: r.id };
  });
}

// ── Lines ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Everybody sees their own. Other people's need the permission, and a team lead still sees only their team's. */
export const commissionScope = (a: Actor): Prisma.CrmCommissionWhereInput => ({ orgId: a.orgId, ...(!may(a, 'commissions.view') && !may(a, 'commissions.manage') ? { userId: a.userId } : canSeeAll(a) ? {} : { userId: { in: teamOf(a) } }) });

export async function listCommissions(a: Actor, f: { status?: string; userId?: string; from?: string; to?: string; limit?: number; offset?: number }) {
  const d = (v?: string) => { const x = v ? new Date(v) : null; return x && !isNaN(x.getTime()) ? x : null; }, from = d(f.from), to = d(f.to);
  const base: Prisma.CrmCommissionWhereInput = { AND: [commissionScope(a), ...(f.userId ? [{ userId: f.userId === 'me' ? a.userId : f.userId }] : []), ...(from ? [{ earnedAt: { gte: from } }] : []), ...(to ? [{ earnedAt: { lt: to } }] : [])] };
  const where = f.status ? { AND: [base, { status: f.status }] } : { AND: [base, { status: { not: 'void' } }] };
  const [total, rows, sums, s] = await Promise.all([
    prisma.crmCommission.count({ where }), prisma.crmCommission.findMany({ where, orderBy: [{ earnedAt: 'desc' }, { id: 'desc' }], take: Math.min(200, f.limit || 50), skip: f.offset ?? 0 }),
    prisma.crmCommission.groupBy({ by: ['status'], where: base, _sum: { amount: true } }), salesSettings(a.orgId),
  ]);
  const sales = await prisma.crmSale.findMany({ where: { orgId: a.orgId, id: { in: rows.map((r) => r.saleId) } }, select: { id: true, number: true, customerName: true } });
  const { names } = await import('./sales');
  return {
    total, me: a.userId, mayOwn: a.role === 'owner' || a.role === 'admin', currency: s.currency, canManage: may(a, 'commissions.manage'), seesOthers: may(a, 'commissions.view') || may(a, 'commissions.manage'),
    sums: Object.fromEntries(['earned', 'approved', 'paid'].map((k) => [k, sums.find((x) => x.status === k)?._sum.amount?.toFixed() ?? '0'])), people: await names(a.orgId, rows.map((r) => r.userId)),
    commissions: rows.map((r) => { const sale = sales.find((x) => x.id === r.saleId); return { id: r.id, userId: r.userId, saleId: r.saleId, saleNumber: sale?.number ?? '', customerName: sale?.customerName ?? '', amount: r.amount.toFixed(), currency: r.currency, status: r.status, earnedAt: r.earnedAt, approvedAt: r.approvedAt, paidAt: r.paidAt, paidNote: r.paidNote, voidReason: r.voidReason, calc: r.calc }; }),
  };
}

const FROM: Record<string, string[]> = { approve: ['earned'], unapprove: ['approved'], pay: ['approved'] };
/** Approve, undo an approval, or mark as paid out. RUNVAX records the payout; it does not move the money. */
export async function decideCommissions(a: Actor, idsIn: unknown, action: unknown, noteIn?: unknown): Promise<number> {
  need(a, 'commissions.manage');
  const ids = (Array.isArray(idsIn) ? idsIn : []).map(String).slice(0, 500), from = FROM[String(action)];
  if (!ids.length || !from) throw new CrmError(400, 'Choose at least one line.');
  const boss = a.role === 'owner' || a.role === 'admin', { audit } = await import('./sales');
  return prisma.$transaction(async (tx) => {
    const rows = await tx.crmCommission.findMany({ where: { AND: [commissionScope(a), { id: { in: ids } }] } });
    if (rows.length !== new Set(ids).size) throw new CrmError(404, 'One of those lines is not there any more.');
    if (!boss && rows.some((r) => r.userId === a.userId)) throw new CrmError(403, 'Somebody else has to approve or pay your own commission.');
    const now = new Date(), note = cleanText(noteIn, 200);
    const data = action === 'approve' ? { status: 'approved', approvedById: a.userId, approvedAt: now } : action === 'pay' ? { status: 'paid', paidById: a.userId, paidAt: now, paidNote: note } : { status: 'earned', approvedById: null, approvedAt: null };
    const n = (await tx.crmCommission.updateMany({ where: { id: { in: ids }, orgId: a.orgId, status: { in: from } }, data })).count;
    if (n !== rows.length) throw new CrmError(409, 'Some of those lines changed just now. Look at the list again.');
    await audit(tx, a, `crm.commission.${action === 'approve' ? 'approved' : action === 'pay' ? 'paid' : 'unapproved'}`, { type: 'crm_commission', id: ids[0], name: `${n} commission line${n === 1 ? '' : 's'}` }, { meta: { count: n, people: Array.from(new Set(rows.map((r) => r.userId))).slice(0, 50), note } });
    return n;
  });
}
