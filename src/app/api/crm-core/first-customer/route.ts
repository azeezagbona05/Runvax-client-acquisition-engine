import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { firstCustomerGuide, hideGuide } from '@/lib/crm/core/firstCustomer';
import { CrmError } from '@/lib/crm/core/service';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await firstCustomerGuide(a)));
/** { hidden: boolean } */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const { hidden } = await body(req);
  if (typeof hidden !== 'boolean') throw new CrmError(400, 'Say whether the guide should be hidden.');
  return NextResponse.json(await hideGuide(a, hidden));
});
