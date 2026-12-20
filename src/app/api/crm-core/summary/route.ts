import { NextRequest, NextResponse } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { crmSummary } from '@/lib/crm/core/queries';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await crmSummary(a)));
