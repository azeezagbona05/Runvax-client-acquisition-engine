import { NextRequest, NextResponse } from 'next/server';
import { body, num } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { listProducts, saveProduct } from '@/lib/crm/sales/catalogue';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => salesRoute(req, 'products.view', async (a) => {
  const q = req.nextUrl.searchParams;
  return NextResponse.json(await listProducts(a, { q: q.get('q') ?? '', kind: q.get('kind') ?? '', category: q.get('category') ?? '', status: q.get('status') ?? '', limit: num(q.get('limit'), 50), offset: num(q.get('offset'), 0) }));
});
export const POST = (req: NextRequest) => salesRoute(req, 'products.manage', async (a) => NextResponse.json(await saveProduct(a, null, await body(req)), { status: 201 }));
