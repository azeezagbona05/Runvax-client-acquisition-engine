import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { getSetup, saveSetup, applySuggested } from '@/lib/crm/core/setup';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await getSetup(a)));
/** Settings to change (managers), or { action: 'apply_suggested' } (admins). */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const b = await body(req);
  const r = b.action === 'apply_suggested' ? await applySuggested(a) : await saveSetup(a, b);
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.settings', targetType: 'crm_settings', description: b.action === 'apply_suggested' ? 'Added the suggested CRM setup' : undefined, meta: { fields: Object.keys(b).slice(0, 20) } });
  return NextResponse.json(r);
});
