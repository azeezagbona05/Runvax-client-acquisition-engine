import { NextRequest, NextResponse } from 'next/server';
import { body, num } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { createInvoice, listInvoices } from '@/lib/crm/sales/invoices';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // it may wait a few seconds for the customer's message to go
export const GET = (req: NextRequest) => salesRoute(req, 'sales.view', async (a) => { const q = req.nextUrl.searchParams, s = (k: string) => q.get(k) || undefined; return NextResponse.json(await listInvoices(a, { q: s('q'), state: s('state'), contactId: s('contactId'), from: s('from'), to: s('to'), limit: num(q.get('limit'), 50), offset: num(q.get('offset'), 0) })); });
/** { saleId, issue?, dueAt? } */
export const POST = (req: NextRequest) => salesRoute(req, 'invoices.manage', async (a) => { const b = await body(req); return NextResponse.json(await createInvoice(a, String(b.saleId ?? ''), b), { status: 201 }); });
