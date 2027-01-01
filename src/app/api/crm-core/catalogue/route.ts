import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { deleteCategory, listCategories, listUnits, saveCategory, saveUnit } from '@/lib/crm/sales/catalogue';
import { may } from '@/lib/crm/sales/route';

/** Units and categories. */
export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => salesRoute(req, 'products.view', async (a) => { const [units, categories] = await Promise.all([listUnits(a.orgId), listCategories(a.orgId)]); return NextResponse.json({ units: units.map(({ orgId: _o, ...u }) => u), categories, canManage: may(a, 'products.manage') }); });
export const POST = (req: NextRequest) => salesRoute(req, 'products.manage', async (a) => {
  const b = await body(req), id = typeof b.id === 'string' && b.id ? b.id : null;
  const r = b.what === 'category' ? await saveCategory(a, id, b.name) : await saveUnit(a, id, b);
  return NextResponse.json({ id: r.id, name: r.name });
});
export const DELETE = (req: NextRequest) => salesRoute(req, 'products.manage', async (a) => { await deleteCategory(a, String((await body(req)).id ?? '')); return NextResponse.json({ ok: true }); });
