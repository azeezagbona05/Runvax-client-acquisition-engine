import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { getProduct, saveProduct } from '@/lib/crm/sales/catalogue';

export const dynamic = 'force-dynamic';
type P = { params: { id: string } };
export const GET = (req: NextRequest, { params }: P) => salesRoute(req, 'products.view', async (a) => NextResponse.json(await getProduct(a, params.id)));
export const PATCH = (req: NextRequest, { params }: P) => salesRoute(req, 'products.manage', async (a) => NextResponse.json(await saveProduct(a, params.id, await body(req))));
