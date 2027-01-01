import { NextRequest, NextResponse } from 'next/server';
import { CrmError } from '@/lib/crm/core/service';
import { listFiles, MAX_FILE, uploadFile } from '@/lib/crm/sales/files';
import { salesRoute } from '@/lib/crm/sales/route';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => salesRoute(req, null, async (a) => { const q = req.nextUrl.searchParams; return NextResponse.json({ files: await listFiles(a, { contactId: q.get('contactId') || undefined, saleId: q.get('saleId') || undefined }) }); });
/** multipart/form-data: file, kind and the record it belongs to. */
export const POST = (req: NextRequest) => salesRoute(req, null, async (a) => {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_FILE + 100_000) throw new CrmError(413, 'That file is too large (the limit is 4 MB).');
  const f = await req.formData().catch(() => null), file = f?.get('file');
  if (!f || !file || typeof file === 'string') throw new CrmError(400, 'Choose a file.');
  const s = (k: string) => { const v = f.get(k); return typeof v === 'string' && v ? v : null; };
  return NextResponse.json(await uploadFile(a, { kind: s('kind'), name: file.name || 'file', bytes: new Uint8Array(await file.arrayBuffer()), contactId: s('contactId'), saleId: s('saleId'), paymentId: s('paymentId'), shared: s('shared') === '1' }), { status: 201 });
});
