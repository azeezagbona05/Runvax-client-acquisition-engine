import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, num } from '@/lib/crm/core/route';
import { receptionistActivity } from '@/lib/crm/core/conversations';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await receptionistActivity(a, num(new URL(req.url).searchParams.get('days'), 30))));
