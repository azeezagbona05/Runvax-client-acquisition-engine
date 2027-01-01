import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { staffMessages, staffWrite } from '@/lib/crm/portal/staff';
import { salesRoute } from '@/lib/crm/sales/route';

export const dynamic = 'force-dynamic';
type P = { params: { id: string } };
export const GET = (req: NextRequest, { params }: P) => salesRoute(req, null, async (a) => NextResponse.json(await staffMessages(a, params.id)));
export const POST = (req: NextRequest, { params }: P) => salesRoute(req, 'portal.manage', async (a) => NextResponse.json(await staffWrite(a, params.id, (await body(req)).text), { status: 201 }));
