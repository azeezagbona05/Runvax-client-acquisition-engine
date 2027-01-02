/** What an organization sells: products, services, categories and units. Everything belongs to one organization; nothing is shared between them. */
import { Prisma, type CrmUnit } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { CrmError, type Actor } from '../core/service';
import { cleanText } from '../core/normalize';
import { decStr, parseDec, PRICE_DP, QTY_DP } from './money';
import { may, need } from './route';
import { rateOf, salesSettings } from './settings';

const unique = (e: unknown) => (e as { code?: string })?.code === 'P2002';

// ── Units ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** [name, decimal places it can be sold in]. */
export const STANDARD_UNITS: [string, number][] = [
  ['Piece', 0], ['Unit', 0], ['Pack', 0], ['Box', 0], ['Carton', 0], ['Bag', 0], ['Bottle', 0], ['Kilogram', 3], ['Gram', 0], ['Litre', 3], ['Metre', 3], ['Square metre', 3],
  ['Plot', 2], ['Acre', 4], ['Hectare', 4], ['Plate', 0], ['Portion', 0], ['Hour', 2], ['Day', 1], ['Month', 0], ['Session', 0], ['Project', 0],
];
export async function listUnits(orgId: string): Promise<CrmUnit[]> {
  const find = () => prisma.crmUnit.findMany({ where: { orgId }, orderBy: { name: 'asc' } });
  const rows = await find();
  if (rows.some((u) => u.standard)) return rows;
  await prisma.crmUnit.createMany({ data: STANDARD_UNITS.map(([name, decimals]) => ({ orgId, name, decimals, standard: true })), skipDuplicates: true });
  return find();
}

export async function saveUnit(a: Actor, id: string | null, p: { name?: unknown; decimals?: unknown; active?: unknown }) {
  need(a, 'products.manage');
  const name = p.name === undefined ? undefined : cleanText(p.name, 40);
  if (name === null || (!id && !name)) throw new CrmError(400, 'Give the unit a name.');
  const decimals = p.decimals === undefined ? undefined : Number(p.decimals);
  if (decimals !== undefined && (!Number.isInteger(decimals) || decimals < 0 || decimals > QTY_DP)) throw new CrmError(400, `Decimal places are a whole number from 0 to ${QTY_DP}.`);
  if (id && !(await prisma.crmUnit.count({ where: { id, orgId: a.orgId } }))) throw new CrmError(404, 'Unit not found');
  if (!id && (await prisma.crmUnit.count({ where: { orgId: a.orgId } })) >= 200) throw new CrmError(409, 'You can have up to 200 units.');
  try {
    const row = id
      ? await prisma.crmUnit.update({ where: { id }, data: { ...(name ? { name } : {}), ...(decimals !== undefined ? { decimals } : {}), ...(p.active !== undefined ? { active: p.active === true } : {}) } })
      : await prisma.crmUnit.create({ data: { orgId: a.orgId, name: name!, decimals: decimals ?? 0 } });
    await auditOrg(prisma, { orgId: a.orgId, actorType: 'user', actorId: a.userId, action: 'crm.unit.saved', targetType: 'crm_unit', targetId: row.id, targetName: row.name, meta: { decimals: row.decimals, active: row.active } });
    return row;
  } catch (e) { if (unique(e)) throw new CrmError(409, 'You already have a unit with that name.'); throw e; }
}

// ── Categories ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const listCategories = (orgId: string) => prisma.crmProductCategory.findMany({ where: { orgId }, orderBy: { name: 'asc' }, select: { id: true, name: true, _count: { select: { products: true } } } });

export async function saveCategory(a: Actor, id: string | null, nameIn: unknown) {
  need(a, 'products.manage');
  const name = cleanText(nameIn, 80);
  if (!name) throw new CrmError(400, 'Give the category a name.');
  if (id && !(await prisma.crmProductCategory.count({ where: { id, orgId: a.orgId } }))) throw new CrmError(404, 'Category not found');
  if (!id && (await prisma.crmProductCategory.count({ where: { orgId: a.orgId } })) >= 300) throw new CrmError(409, 'You can have up to 300 categories.');
  try { return id ? await prisma.crmProductCategory.update({ where: { id }, data: { name } }) : await prisma.crmProductCategory.create({ data: { orgId: a.orgId, name } }); }
  catch (e) { if (unique(e)) throw new CrmError(409, 'You already have a category with that name.'); throw e; }
}
/** Its products stay, without a category. */
export async function deleteCategory(a: Actor, id: string) {
  need(a, 'products.manage');
  if (!(await prisma.crmProductCategory.deleteMany({ where: { id, orgId: a.orgId } })).count) throw new CrmError(404, 'Category not found');
}

// ── Products and services ────────────────────────────────────────────────────────────────────────────────────────────

const shape = { unit: { select: { id: true, name: true, decimals: true } }, category: { select: { id: true, name: true } } } as const;
type Row = Prisma.CrmProductGetPayload<{ include: typeof shape }>;
/** Money as text, and the cost price only for people who may see it. */
const present = (a: Actor, r: Row) => { const { cost, orgId: _o, ...x } = r; return { ...x, price: r.price.toString(), taxRate: r.taxRate?.toString() ?? null, ...(may(a, 'products.cost') ? { cost: cost?.toString() ?? null } : {}) }; };

export async function listProducts(a: Actor, f: { q?: string; kind?: string; category?: string; status?: string; limit?: number; offset?: number }) {
  need(a, 'products.view');
  const q = f.q?.trim();
  const base: Prisma.CrmProductWhereInput[] = [{ orgId: a.orgId }, ...(f.kind === 'product' || f.kind === 'service' ? [{ kind: f.kind }] : []), ...(f.category === 'none' ? [{ categoryId: null }] : f.category ? [{ categoryId: f.category }] : []), ...(q ? [{ OR: [{ name: { contains: q } }, { sku: { contains: q } }, { description: { contains: q } }] }] : [])];
  const status = f.status === 'inactive' ? [{ active: false }] : f.status === 'all' ? [] : [{ active: true }];
  const where = { AND: [...base, ...status] };
  const [total, rows, inactive, s] = await Promise.all([
    prisma.crmProduct.count({ where }), prisma.crmProduct.findMany({ where, include: shape, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: Math.min(200, f.limit || 50), skip: f.offset ?? 0 }),
    prisma.crmProduct.count({ where: { AND: [...base, { active: false }] } }), salesSettings(a.orgId),
  ]);
  return { total, inactive, products: rows.map((r) => present(a, r)), currency: s.currency, taxLabel: s.taxLabel, defaultTaxRate: s.defaultTaxRate?.toString() ?? null, canManage: may(a, 'products.manage'), canSeeCost: may(a, 'products.cost') };
}

export async function getProduct(a: Actor, id: string) {
  need(a, 'products.view');
  const r = await prisma.crmProduct.findFirst({ where: { id, orgId: a.orgId }, include: shape });
  if (!r) throw new CrmError(404, 'Product not found');
  const s = await salesSettings(a.orgId);
  return { product: present(a, r), currency: s.currency, taxLabel: s.taxLabel, defaultTaxRate: s.defaultTaxRate?.toString() ?? null, canManage: may(a, 'products.manage'), canSeeCost: may(a, 'products.cost') };
}

const priceOf = (v: unknown, what: string) => { const n = parseDec(v, PRICE_DP); if (n === null || n < BigInt(0)) throw new CrmError(400, `Enter a ${what} of zero or more, with up to ${PRICE_DP} decimal places.`); return decStr(n, PRICE_DP); };

export interface ProductInput { name?: unknown; description?: unknown; sku?: unknown; kind?: unknown; categoryId?: unknown; unitId?: unknown; price?: unknown; cost?: unknown; taxRate?: unknown; taxInclusive?: unknown; imageFileId?: unknown; active?: unknown; inPortal?: unknown }
export async function saveProduct(a: Actor, id: string | null, p: ProductInput) {
  need(a, 'products.manage');
  const was = id ? await prisma.crmProduct.findFirst({ where: { id, orgId: a.orgId } }) : null;
  if (id && !was) throw new CrmError(404, 'Product not found');
  const d: Prisma.CrmProductUncheckedUpdateInput = {};
  if (p.name !== undefined || !id) { const name = cleanText(p.name, 200); if (!name) throw new CrmError(400, 'Give the product or service a name.'); d.name = name; }
  if (p.description !== undefined) d.description = cleanText(p.description, 4000);
  if (p.sku !== undefined) d.sku = cleanText(p.sku, 64);
  if (p.kind !== undefined) { if (p.kind !== 'product' && p.kind !== 'service') throw new CrmError(400, 'Choose product or service.'); d.kind = p.kind; }
  if (p.price !== undefined || !id) d.price = priceOf(p.price, 'price');
  if (p.cost !== undefined) { need(a, 'products.cost'); d.cost = p.cost === null || p.cost === '' ? null : priceOf(p.cost, 'cost'); }
  if (p.taxRate !== undefined) d.taxRate = rateOf(p.taxRate);
  if (p.taxInclusive !== undefined) d.taxInclusive = p.taxInclusive === true;
  if (p.active !== undefined) d.active = p.active === true;
  if (p.inPortal !== undefined) d.inPortal = p.inPortal === true;
  // Ids from the browser count only if they are this organization's.
  if (p.unitId !== undefined || !id) {
    const units = await listUnits(a.orgId), usual = (d.kind ?? was?.kind) === 'service' ? 'Session' : 'Piece';
    const u = p.unitId ? units.find((x) => x.id === String(p.unitId)) : units.find((x) => x.name === usual) ?? units[0];
    if (!u) throw new CrmError(400, 'Choose what it is sold by.');
    d.unitId = u.id;
  }
  if (p.categoryId !== undefined) { if (p.categoryId && !(await prisma.crmProductCategory.count({ where: { id: String(p.categoryId), orgId: a.orgId } }))) throw new CrmError(400, 'That category is not there any more.'); d.categoryId = p.categoryId ? String(p.categoryId) : null; }
  if (p.imageFileId !== undefined) { if (p.imageFileId && !(await prisma.crmFile.count({ where: { id: String(p.imageFileId), orgId: a.orgId, kind: 'product', deletedAt: null } }))) throw new CrmError(400, 'Upload the picture first.'); d.imageFileId = p.imageFileId ? String(p.imageFileId) : null; }
  if (!id && (await prisma.crmProduct.count({ where: { orgId: a.orgId } })) >= 20_000) throw new CrmError(409, 'You have reached the most products one organization can have.');
  try {
    const row = await prisma.$transaction(async (tx) => {
      const r = id ? await tx.crmProduct.update({ where: { id }, data: { ...d, updatedById: a.userId }, include: shape }) : await tx.crmProduct.create({ data: { ...(d as Prisma.CrmProductUncheckedCreateInput), orgId: a.orgId, createdById: a.userId, updatedById: a.userId }, include: shape });
      const seen = (x: { price: unknown; active: boolean; sku: string | null; name: string }) => ({ name: x.name, sku: x.sku, price: String(x.price), active: x.active });
      await auditOrg(tx, { orgId: a.orgId, actorType: 'user', actorId: a.userId, action: id ? 'crm.product.updated' : 'crm.product.created', targetType: 'crm_product', targetId: r.id, targetName: r.name, ...(was ? { before: seen(was) } : {}), after: seen(r) });
      return r;
    });
    return present(a, row);
  } catch (e) { if (unique(e)) throw new CrmError(409, 'Another product already has that code (SKU).'); throw e; }
}
