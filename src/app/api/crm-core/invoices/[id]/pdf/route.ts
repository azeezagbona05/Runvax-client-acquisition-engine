import { NextRequest } from 'next/server';
import { staffPdf } from '@/lib/crm/sales/documents';
import { pdfResponse } from '@/lib/crm/sales/pdf';
import { salesRoute } from '@/lib/crm/sales/route';

export const dynamic = 'force-dynamic';
type P = { params: { id: string } };
export const GET = (req: NextRequest, { params }: P) => salesRoute(req, 'sales.view', async (a) => { const f = await staffPdf(a, 'invoice', params.id); return pdfResponse(f.name, f.data, req.nextUrl.searchParams.get('download') === '1'); });
