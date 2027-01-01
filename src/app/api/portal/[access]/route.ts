import { NextRequest, NextResponse } from 'next/server';
import { dashboard, portalRoute, readNotices } from '@/lib/crm/portal/customer';

export const dynamic = 'force-dynamic';
type P = { params: { access: string } };
export const GET = (req: NextRequest, { params }: P) => portalRoute(req, params.access, async (x) => NextResponse.json(await dashboard(x)));
/** Marks the notices as read. */
export const PATCH = (req: NextRequest, { params }: P) => portalRoute(req, params.access, async (x) => { await readNotices(x); return NextResponse.json({ ok: true }); });
