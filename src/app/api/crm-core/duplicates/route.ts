import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { mergeContacts, dismissDuplicate, CrmError } from '@/lib/crm/core/service';
import { listDuplicates } from '@/lib/crm/core/queries';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'manager', async (a) => NextResponse.json({ duplicates: await listDuplicates(a) }));

/** { action: 'merge', keepId, dropId } or { action: 'dismiss', id } */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const b = await body(req);
  if (b.action === 'merge') return NextResponse.json(await mergeContacts(a, String(b.keepId ?? ''), String(b.dropId ?? '')));
  if (b.action === 'dismiss') { await dismissDuplicate(a, String(b.id ?? '')); return NextResponse.json({ ok: true }); }
  throw new CrmError(400, 'Unknown action');
});
