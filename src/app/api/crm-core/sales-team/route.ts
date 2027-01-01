import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { changeMember, getTeam, inviteMember } from '@/lib/crm/sales/team';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => salesRoute(req, null, async (a) => NextResponse.json(await getTeam(a)));
/** Invite somebody: { email, choice, reportsToId? }. */
export const POST = (req: NextRequest) => salesRoute(req, null, async (a) => NextResponse.json(await inviteMember(a, await body(req)), { status: 201 }));
/** { userId, choice?, reportsToId? } */
export const PATCH = (req: NextRequest) => salesRoute(req, null, async (a) => { const b = await body(req); await changeMember(a, String(b.userId ?? ''), b); return NextResponse.json({ ok: true }); });
