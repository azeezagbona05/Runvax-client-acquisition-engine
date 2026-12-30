import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { mergeContacts, dismissDuplicate, CrmError } from '@/lib/crm/core/service';
import { duplicateCompanies, listDuplicates, mergeCompanies } from '@/lib/crm/core/queries';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'manager', async (a) => NextResponse.json({ duplicates: await listDuplicates(a), companies: await duplicateCompanies(a) }));

/** { action: 'merge' | 'merge_company', keepId, dropId } or { action: 'dismiss', id } */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const b = await body(req);
  if (b.action === 'merge') {
    const r = await mergeContacts(a, String(b.keepId ?? ''), String(b.dropId ?? ''));
    await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.contact.merged', targetType: 'crm_contact', targetId: r.keptId, meta: { merged: String(b.dropId) } });
    return NextResponse.json(r);
  }
  if (b.action === 'merge_company') {
    const r = await mergeCompanies(a, String(b.keepId ?? ''), String(b.dropId ?? ''));
    await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.company.merged', targetType: 'crm_company', targetId: r.keptId, targetName: r.name, meta: { merged: String(b.dropId), name: r.dropped, people: r.people } });
    return NextResponse.json({ keptId: r.keptId });
  }
  if (b.action === 'dismiss') { await dismissDuplicate(a, String(b.id ?? '')); await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.duplicate.dismissed', targetType: 'crm_duplicate', targetId: String(b.id) }); return NextResponse.json({ ok: true }); }
  throw new CrmError(400, 'Unknown action');
});
