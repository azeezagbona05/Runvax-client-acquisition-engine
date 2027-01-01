import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { sendDocument } from '@/lib/crm/sales/documents';
import { getReceipt } from '@/lib/crm/sales/receipts';

export const dynamic = 'force-dynamic';
type P = { params: { id: string } };
export const maxDuration = 60;
export const GET = (req: NextRequest, { params }: P) => salesRoute(req, 'sales.view', async (a) => NextResponse.json(await getReceipt(a, params.id)));
/** Sends it. A receipt is never changed. */
export const POST = (req: NextRequest, { params }: P) => salesRoute(req, 'receipts.issue', async (a) => { const b = await body(req); return NextResponse.json(await sendDocument(a, 'receipt', params.id, { via: b.via, to: b.to, message: b.message, conversationId: b.conversationId })); });
