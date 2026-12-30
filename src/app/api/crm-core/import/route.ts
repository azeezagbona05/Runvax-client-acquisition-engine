import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { importContacts } from '@/lib/crm/core/queries';

/** { csv, commit?: boolean, asLeads?: boolean, startFollowUps?: boolean, source? }. Without commit it only previews. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const b = await body(req);
  return NextResponse.json(await importContacts(a, typeof b.csv === 'string' ? b.csv : '', b.commit === true, { asLeads: b.asLeads === true, startFollowUps: b.startFollowUps === true, source: typeof b.source === 'string' ? b.source : undefined }));
});
