import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { getOpportunity, updateOpportunity, deleteOpportunity } from '@/lib/crm/core/pipeline';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await getOpportunity(a, params.id)));
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => NextResponse.json(await updateOpportunity(a, params.id, await body(req))));
export const DELETE = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'manager', async (a) => { await deleteOpportunity(a, params.id); return NextResponse.json({ ok: true }); });
