import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { cancelSale, getSale, setSaleStatus, updateSale } from '@/lib/crm/sales/sales';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // it may wait a few seconds for the customer's message to go
type P = { params: { id: string } };
export const GET = (req: NextRequest, { params }: P) => salesRoute(req, 'sales.view', async (a) => NextResponse.json(await getSale(a, params.id)));
/** { action: 'status', to } | { action: 'cancel', reason } | the fields to change. */
export const PATCH = (req: NextRequest, { params }: P) => salesRoute(req, null, async (a) => {
  const b = await body(req);
  if (b.action === 'status') await setSaleStatus(a, params.id, b.to); else if (b.action === 'cancel') await cancelSale(a, params.id, b.reason); else await updateSale(a, params.id, b);
  return NextResponse.json({ ok: true });
});
