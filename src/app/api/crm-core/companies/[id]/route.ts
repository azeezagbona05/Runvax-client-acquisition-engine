import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { getCompany, saveCompany } from '@/lib/crm/core/queries';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await getCompany(a, params.id)));
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => NextResponse.json({ id: (await saveCompany(a, params.id, await body(req))).id }));
