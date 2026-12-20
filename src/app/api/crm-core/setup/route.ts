import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { getSetup, saveSetup, applySuggested } from '@/lib/crm/core/setup';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await getSetup(a)));
/** Settings to change (managers), or { action: 'apply_suggested' } (admins). */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const b = await body(req);
  return NextResponse.json(b.action === 'apply_suggested' ? await applySuggested(a) : await saveSetup(a, b));
});
