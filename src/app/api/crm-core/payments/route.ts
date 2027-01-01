import { NextRequest, NextResponse } from 'next/server';
import { num } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { listPayments } from '@/lib/crm/sales/payments';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => salesRoute(req, 'sales.view', async (a) => { const q = req.nextUrl.searchParams, s = (k: string) => q.get(k) || undefined; return NextResponse.json(await listPayments(a, { q: s('q'), status: s('status'), kind: s('kind'), method: s('method'), contactId: s('contactId'), from: s('from'), to: s('to'), limit: num(q.get('limit'), 50), offset: num(q.get('offset'), 0) })); });
