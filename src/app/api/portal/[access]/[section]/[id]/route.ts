import { NextRequest, NextResponse } from 'next/server';
import { CrmError } from '@/lib/crm/core/service';
import { oneSale, openFile, openPdf, openPicture, portalRoute } from '@/lib/crm/portal/customer';

export const dynamic = 'force-dynamic';
type P = { params: { access: string; section: string; id: string } };
/** One purchase, a product's picture, or the document itself for invoices, receipts, credit notes and shared files. */
export const GET = (req: NextRequest, { params }: P) => portalRoute(req, params.access, async (x) => {
  const dl = req.nextUrl.searchParams.get('download') === '1';
  switch (params.section) {
    case 'sales': return NextResponse.json(await oneSale(x, params.id));
    case 'invoices': return openPdf(x, 'invoice', params.id, dl);
    case 'receipts': return openPdf(x, 'receipt', params.id, dl);
    case 'credits': return openPdf(x, 'credit', params.id, dl);
    case 'products': return openPicture(x, params.id);
    case 'documents': return openFile(x, params.id);
    default: throw new CrmError(404, 'Page not found');
  }
});
