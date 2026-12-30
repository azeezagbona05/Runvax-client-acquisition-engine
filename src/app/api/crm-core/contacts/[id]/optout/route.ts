import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { CrmError } from '@/lib/crm/core/service';
import { setContactOptOut } from '@/lib/crm/automation/service';

export const dynamic = 'force-dynamic';
/** { optedOut: boolean, channel?: email | whatsapp | telegram }. Anyone who can write may record a "no"; only managers and above may switch a channel back on. */
export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req), channel = b.channel ?? 'email';
  if (channel !== 'email' && channel !== 'whatsapp' && channel !== 'telegram') throw new CrmError(400, 'Unknown channel');
  await setContactOptOut(a, params.id, b.optedOut !== false, channel);
  await auditOrgUser(req, a.orgId, a.userId, { action: b.optedOut !== false ? 'crm.consent.opted_out' : 'crm.consent.opted_in', targetType: 'crm_contact', targetId: params.id, meta: { channel } });
  return NextResponse.json({ ok: true });
});
