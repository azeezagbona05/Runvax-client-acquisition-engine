import { NextRequest, NextResponse } from 'next/server';
import { body, num } from '@/lib/crm/core/route';
import { CrmError } from '@/lib/crm/core/service';
import { openLogo, portalRoute, section, write } from '@/lib/crm/portal/customer';

export const dynamic = 'force-dynamic';
type P = { params: { access: string; section: string } };
export const GET = (req: NextRequest, { params }: P) => portalRoute(req, params.access, async (x) => (params.section === 'logo' ? openLogo(x) : NextResponse.json(await section(x, params.section, num(req.nextUrl.searchParams.get('page'), 0), req.nextUrl.searchParams.get('q') ?? ''))));
export const POST = (req: NextRequest, { params }: P) => portalRoute(req, params.access, async (x) => { if (params.section !== 'messages') throw new CrmError(404, 'Page not found'); return NextResponse.json(await write(x, (await body(req)).text), { status: 201 }); });
