import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { deleteRole, saveRole } from '@/lib/crm/sales/team';

export const dynamic = 'force-dynamic';
export const POST = (req: NextRequest) => salesRoute(req, null, async (a) => { const b = await body(req); return NextResponse.json(await saveRole(a, typeof b.id === 'string' && b.id ? b.id : null, b)); });
export const DELETE = (req: NextRequest) => salesRoute(req, null, async (a) => { await deleteRole(a, String((await body(req)).id ?? '')); return NextResponse.json({ ok: true }); });
