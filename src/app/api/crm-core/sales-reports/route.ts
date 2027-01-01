import { NextRequest, NextResponse } from 'next/server';
import { salesReport } from '@/lib/crm/sales/reports';
import { salesRoute } from '@/lib/crm/sales/route';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => salesRoute(req, 'sales.view', async (a) => { const q = req.nextUrl.searchParams; return NextResponse.json(await salesReport(a, { preset: q.get('preset') ?? undefined, from: q.get('from') ?? undefined, to: q.get('to') ?? undefined, salesperson: q.get('salesperson') ?? undefined })); });
