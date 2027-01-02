import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { CrmError } from '@/lib/crm/core/service';
import { confirmPayment, refundPayment, rejectPayment, reversePayment } from '@/lib/crm/sales/payments';
import { makeReceipt } from '@/lib/crm/sales/receipts';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // it may wait a few seconds for the customer's message to go
type P = { params: { id: string } };
/** { action: confirm | reject | refund | reverse | receipt }. A payment is never edited or deleted. */
export const PATCH = (req: NextRequest, { params }: P) => salesRoute(req, null, async (a) => {
  const b = await body(req);
  switch (b.action) {
    case 'confirm': await confirmPayment(a, params.id); return NextResponse.json({ ok: true });
    case 'reject': await rejectPayment(a, params.id, b.reason); return NextResponse.json({ ok: true });
    case 'refund': return NextResponse.json(await refundPayment(a, params.id, b));
    case 'reverse': await reversePayment(a, params.id, b.reason); return NextResponse.json({ ok: true });
    case 'receipt': return NextResponse.json(await makeReceipt(a, params.id));
    default: throw new CrmError(400, 'Unknown action');
  }
});
