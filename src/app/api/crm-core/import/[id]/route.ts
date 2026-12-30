import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { cancelImport, getImport, workImport } from '@/lib/crm/core/importer';
import { CrmError } from '@/lib/crm/core/service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const GET = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'manager', async (a) => NextResponse.json({ job: await getImport(a, params.id) }));

/** { action: 'continue' } brings in the next rows and says how far it got; { action: 'cancel' } stops it. */
export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'manager', async (a) => {
  const { action } = await body(req);
  if (action === 'cancel') return NextResponse.json({ job: await cancelImport(a, params.id) });
  if (action !== 'continue') throw new CrmError(400, 'Unknown action');
  await getImport(a, params.id); // this organization's only
  await workImport(params.id, 8_000);
  return NextResponse.json({ job: await getImport(a, params.id) });
});
