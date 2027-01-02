import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { recordPayment } from '@/lib/crm/sales/payments';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // it may wait a few seconds for the customer's message to go
type P = { params: { id: string } };
export const POST = (req: NextRequest, { params }: P) => salesRoute(req, 'payments.record', async (a) => { const r = await recordPayment(a, params.id, await body(req)); return NextResponse.json(r, { status: r.repeated ? 200 : 201 }); });
