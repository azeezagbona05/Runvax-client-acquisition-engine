import { NextRequest, NextResponse } from 'next/server';
import { salesRoute } from '@/lib/crm/sales/route';
import { saleActivity } from '@/lib/crm/sales/activity';

export const dynamic = 'force-dynamic';
type P = { params: { id: string } };
/** What happened to this sale and its documents. ?invoice= narrows it to one of its invoices. */
export const GET = (req: NextRequest, { params }: P) => salesRoute(req, 'sales.view', async (a) => NextResponse.json(await saleActivity(a, params.id, req.nextUrl.searchParams.get('invoice') || undefined)));
