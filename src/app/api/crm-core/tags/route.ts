import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { listTags, changeTag } from '@/lib/crm/core/setup';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'manager', async (a) => NextResponse.json({ tags: await listTags(a) }));
/** { tag, to }: rename; to: null removes it. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => { const b = await body(req); return NextResponse.json(await changeTag(a, b.tag, b.to)); });
