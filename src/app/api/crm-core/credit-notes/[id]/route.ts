import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { CrmError } from '@/lib/crm/core/service';
import { cancelCredit, getCredit } from '@/lib/crm/sales/credits';
import { sendDocument } from '@/lib/crm/sales/documents';

export const dynamic = 'force-dynamic';
type P = { params: { id: string } };
export const maxDuration = 60;
export const GET = (req: NextRequest, { params }: P) => salesRoute(req, 'sales.view', async (a) => NextResponse.json(await getCredit(a, params.id)));
/** { action: send | cancel }. What it says is never changed. */
export const PATCH = (req: NextRequest, { params }: P) => salesRoute(req, 'invoices.manage', async (a) => {
  const b = await body(req);
  switch (b.action) {
    case 'send': return NextResponse.json(await sendDocument(a, 'credit', params.id, { via: b.via, to: b.to, message: b.message, conversationId: b.conversationId }));
    case 'cancel': await cancelCredit(a, params.id, b.reason); return NextResponse.json({ ok: true });
    default: throw new CrmError(400, 'Unknown action');
  }
});
