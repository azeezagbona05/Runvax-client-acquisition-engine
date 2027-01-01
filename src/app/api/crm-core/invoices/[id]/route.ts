import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { CrmError } from '@/lib/crm/core/service';
import { sendDocument } from '@/lib/crm/sales/documents';
import { cancelInvoice, getInvoice, issueInvoice, setDue } from '@/lib/crm/sales/invoices';

export const dynamic = 'force-dynamic';
type P = { params: { id: string } };
export const maxDuration = 60;
export const GET = (req: NextRequest, { params }: P) => salesRoute(req, 'sales.view', async (a) => NextResponse.json(await getInvoice(a, params.id)));
/** { action: issue | send | remind | due | cancel } */
export const PATCH = (req: NextRequest, { params }: P) => salesRoute(req, 'invoices.manage', async (a) => {
  const b = await body(req);
  switch (b.action) {
    case 'issue': await issueInvoice(a, params.id, b.dueAt); return NextResponse.json({ ok: true });
    case 'send': return NextResponse.json(await sendDocument(a, 'invoice', params.id, { via: b.via, to: b.to, message: b.message, conversationId: b.conversationId }));
    case 'remind': return NextResponse.json(await sendDocument(a, 'invoice', params.id, { via: b.via, to: b.to, message: b.message, conversationId: b.conversationId, reminder: true }));
    case 'due': await setDue(a, params.id, b.dueAt); return NextResponse.json({ ok: true });
    case 'cancel': await cancelInvoice(a, params.id, b.reason); return NextResponse.json({ ok: true });
    default: throw new CrmError(400, 'Unknown action');
  }
});
