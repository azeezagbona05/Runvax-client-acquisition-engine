import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { importContacts } from '@/lib/crm/core/queries';

/** { csv, commit?: boolean, asLeads?: boolean, startFollowUps?: boolean, source? }. Without commit it only previews. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const b = await body(req);
  const r = await importContacts(a, typeof b.csv === 'string' ? b.csv : '', b.commit === true, { asLeads: b.asLeads === true, startFollowUps: b.startFollowUps === true, source: typeof b.source === 'string' ? b.source : undefined });
  if (r.committed) await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.imported', targetType: 'crm_contact', description: `Imported ${r.created} new customer record${r.created === 1 ? '' : 's'} from a file`, meta: { rows: r.total, created: r.created, matched: r.matched, leads: r.newLeads, followUps: b.startFollowUps === true } });
  return NextResponse.json(r);
});
