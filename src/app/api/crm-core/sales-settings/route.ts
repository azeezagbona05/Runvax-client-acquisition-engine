import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { getSalesSettings, saveSalesSettings } from '@/lib/crm/sales/settings';
import { capabilities } from '@/lib/crm/sales/sales';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => salesRoute(req, null, async (a) => NextResponse.json({ ...(await getSalesSettings(a)), me: a.userId, can: capabilities(a) }));
export const PATCH = (req: NextRequest) => salesRoute(req, null, async (a) => NextResponse.json(await saveSalesSettings(a, await body(req))));
