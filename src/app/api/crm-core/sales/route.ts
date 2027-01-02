import { NextRequest, NextResponse } from 'next/server';
import { body, num } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { createSale, listSales } from '@/lib/crm/sales/sales';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // it may wait a few seconds for the customer's message to go
export const GET = (req: NextRequest) => salesRoute(req, 'sales.view', async (a) => {
  const q = req.nextUrl.searchParams, s = (k: string) => q.get(k) || undefined;
  return NextResponse.json(await listSales(a, { q: s('q'), status: s('status'), salesperson: s('salesperson'), contactId: s('contactId'), opportunityId: s('opportunityId'), productId: s('productId'), from: s('from'), to: s('to'), sort: s('sort'), limit: num(q.get('limit'), 50), offset: num(q.get('offset'), 0) }));
});
export const POST = (req: NextRequest) => salesRoute(req, 'sales.create', async (a) => { const r = await createSale(a, await body(req)); return NextResponse.json(r, { status: r.repeated ? 200 : 201 }); });
