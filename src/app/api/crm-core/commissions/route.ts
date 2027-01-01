import { NextRequest, NextResponse } from 'next/server';
import { body, num } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { decideCommissions, listCommissions } from '@/lib/crm/sales/commission';

export const dynamic = 'force-dynamic';
/** Everybody may read their own. */
export const GET = (req: NextRequest) => salesRoute(req, null, async (a) => { const q = req.nextUrl.searchParams, s = (k: string) => q.get(k) || undefined; return NextResponse.json(await listCommissions(a, { status: s('status'), userId: s('userId'), from: s('from'), to: s('to'), limit: num(q.get('limit'), 50), offset: num(q.get('offset'), 0) })); });
/** { ids, action: approve | unapprove | pay, note? } */
export const PATCH = (req: NextRequest) => salesRoute(req, 'commissions.manage', async (a) => { const b = await body(req); return NextResponse.json({ changed: await decideCommissions(a, b.ids, b.action, b.note) }); });
