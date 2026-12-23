import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { getCompany, saveCompany } from '@/lib/crm/core/queries';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await getCompany(a, params.id)));
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => { const b = await body(req); const c = await saveCompany(a, params.id, b); await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.company.updated', targetType: 'crm_company', targetId: c.id, meta: { fields: Object.keys(b).slice(0, 20) } }); return NextResponse.json({ id: c.id }); });
