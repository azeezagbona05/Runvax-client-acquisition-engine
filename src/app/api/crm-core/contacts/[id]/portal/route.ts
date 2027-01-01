import { NextRequest, NextResponse } from 'next/server';
import { invitePortal, portalStatus, revokePortal } from '@/lib/crm/portal/staff';
import { salesRoute } from '@/lib/crm/sales/route';

export const dynamic = 'force-dynamic';
type P = { params: { id: string } };
export const GET = (req: NextRequest, { params }: P) => salesRoute(req, null, async (a) => NextResponse.json(await portalStatus(a, params.id)));
/** Invite, or invite again. */
export const POST = (req: NextRequest, { params }: P) => salesRoute(req, 'portal.manage', async (a) => NextResponse.json(await invitePortal(a, params.id)));
export const DELETE = (req: NextRequest, { params }: P) => salesRoute(req, 'portal.manage', async (a) => NextResponse.json(await revokePortal(a, params.id)));
