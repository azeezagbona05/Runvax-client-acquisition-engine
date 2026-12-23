import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body, num } from '@/lib/crm/core/route';
import { listCompanies, saveCompany } from '@/lib/crm/core/queries';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => { const sp = new URL(req.url).searchParams; return NextResponse.json(await listCompanies(a, { q: sp.get('q') ?? undefined, limit: num(sp.get('limit'), 50), offset: num(sp.get('offset'), 0) })); });
export const POST = (req: NextRequest) => crmRoute(req, 'agent', async (a) => { const c = await saveCompany(a, null, await body(req)); await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.company.created', targetType: 'crm_company', targetId: c.id }); return NextResponse.json({ id: c.id }, { status: 201 }); });
