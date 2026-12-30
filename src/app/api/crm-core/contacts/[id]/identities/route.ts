import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { addIdentity, removeIdentity } from '@/lib/crm/core/identities';

/** POST { kind: 'email' | 'phone', value } adds a further one; DELETE { id } removes it. */
export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  const r = await addIdentity(a, params.id, b);
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.contact.identity_added', targetType: 'crm_contact', targetId: params.id, meta: { kind: b.kind } });
  return NextResponse.json(r, { status: 201 });
});
export const DELETE = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  await removeIdentity(a, params.id, String((await body(req)).id ?? ''));
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.contact.identity_removed', targetType: 'crm_contact', targetId: params.id });
  return NextResponse.json({ ok: true });
});
