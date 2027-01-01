import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { listRules, saveRule } from '@/lib/crm/sales/commission';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => salesRoute(req, null, async (a) => NextResponse.json(await listRules(a)));
export const POST = (req: NextRequest) => salesRoute(req, 'commissions.manage', async (a) => { const b = await body(req); return NextResponse.json(await saveRule(a, typeof b.id === 'string' && b.id ? b.id : null, b)); });
