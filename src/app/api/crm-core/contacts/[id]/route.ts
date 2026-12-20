import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { contactProfile } from '@/lib/crm/core/profile';
import { updateContact } from '@/lib/crm/core/queries';

export const dynamic = 'force-dynamic';

export const GET = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await contactProfile(a, params.id)));

export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const c = await updateContact(a, params.id, await body(req));
  return NextResponse.json({ id: c.id });
});
