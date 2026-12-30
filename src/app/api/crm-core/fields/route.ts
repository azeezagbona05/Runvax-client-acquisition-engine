import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { listFields, createField, deleteField } from '@/lib/crm/core/queries';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json({ fields: await listFields(a) }));
export const POST = (req: NextRequest) => crmRoute(req, 'admin', async (a) => { const field = await createField(a, await body(req)); await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.fields.changed', targetType: 'crm_field', targetId: field.id, description: `Added the field "${field.label}"` }); return NextResponse.json({ field }, { status: 201 }); });
export const DELETE = (req: NextRequest) => crmRoute(req, 'admin', async (a) => { const id = String((await body(req)).id ?? ''); await deleteField(a, id); await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.fields.changed', targetType: 'crm_field', targetId: id, description: 'Removed a custom field' }); return NextResponse.json({ ok: true }); });
