import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { linkContactToCompany } from '@/lib/crm/core/queries';

/** POST { companyId, role? } links; DELETE { companyId } unlinks. */
export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  await linkContactToCompany(a, params.id, String(b.companyId ?? ''), b.role);
  return NextResponse.json({ ok: true });
});
export const DELETE = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  await linkContactToCompany(a, params.id, String(b.companyId ?? ''), undefined, true);
  return NextResponse.json({ ok: true });
});
