import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { setContactOptOut } from '@/lib/crm/automation/service';

export const dynamic = 'force-dynamic';
/** { optedOut: boolean }. Anyone who can write may record an unsubscribe; only managers and above may switch automated email back on. */
export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req); await setContactOptOut(a, params.id, b.optedOut !== false);
  await auditOrgUser(req, a.orgId, a.userId, { action: b.optedOut !== false ? 'crm.consent.opted_out' : 'crm.consent.opted_in', targetType: 'crm_contact', targetId: params.id });
  return NextResponse.json({ ok: true });
});
