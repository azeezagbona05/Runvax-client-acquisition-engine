import { NextRequest, NextResponse } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { listApprovals } from '@/lib/crm/automation/service';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json({ approvals: await listApprovals(a, new URL(req.url).searchParams.get('kind') || undefined) }));
