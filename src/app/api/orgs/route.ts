import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireOrg } from '@/lib/org/context';
import { requireVerifiedUser } from '@/lib/requireUser';
import { freeSlug } from '@/lib/org/slug';
import { auditOrg } from '@/lib/org/audit';
import { createAccountOrg } from '@/lib/business/orgs';
import { businessBillingOn } from '@/lib/business/rules';

export const dynamic = 'force-dynamic';
const MAX_OWNED = 10;

/** The org's logo, only if it is an https URL or a site-relative path (never a data: or javascript: URL). */
function safeLogo(branding: unknown): string | null {
  const u = (branding as { logoUrl?: unknown } | null)?.logoUrl;
  return typeof u === 'string' && u.length < 500 && (/^https:\/\//.test(u) || /^\/[^/]/.test(u)) ? u : null;
}

/** The signed-in user's organizations and which one is active for this request. */
export async function GET(req: NextRequest) {
  const g = await requireOrg(req);
  if (!g.ok) return g.response;
  const rows = await prisma.membership.findMany({
    where: { userId: g.ctx.userId, status: 'active', org: { status: 'active' } },
    select: { role: true, org: { select: { id: true, name: true, slug: true, kind: true, settings: { select: { branding: true } } } } }, orderBy: { joinedAt: 'asc' },
  });
  return NextResponse.json({
    activeOrgId: g.ctx.orgId,
    organizations: rows.map((m) => { const { settings, ...org } = m.org; return { ...org, role: m.role, logoUrl: safeLogo(settings?.branding) }; }),
  });
}

/** Create a business organization; the creator becomes its owner. */
export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (!auth.ok) return auth.response;
  const body = (await req.json().catch(() => ({}))) as { name?: string };
  const name = (body.name ?? '').trim().slice(0, 160);
  if (name.length < 2) return NextResponse.json({ error: 'Give the organization a name.' }, { status: 400 });
  if (businessBillingOn()) {
    const r = await createAccountOrg(auth.userId, name);
    if (!r.ok) return NextResponse.json({ error: r.message, code: r.code, used: r.used, limit: r.limit, plan: r.plan }, { status: 402 });
    return NextResponse.json({ organization: { ...r.organization, role: 'owner' } }, { status: 201 });
  }
  const owned = await prisma.membership.count({ where: { userId: auth.userId, role: 'owner', org: { kind: 'business', status: 'active' } } });
  if (owned >= MAX_OWNED) return NextResponse.json({ error: `You can own up to ${MAX_OWNED} organizations.` }, { status: 409 });

  for (let i = 0; i < 3; i++) {
    try {
      const org = await prisma.$transaction(async (tx) => {
        const o = await tx.organization.create({ data: { name, slug: await freeSlug(tx, name), kind: 'business', createdById: auth.userId }, select: { id: true, name: true, slug: true, kind: true } });
        await tx.membership.create({ data: { orgId: o.id, userId: auth.userId, role: 'owner' } });
        await tx.organizationSettings.create({ data: { orgId: o.id, businessName: name } });
        await auditOrg(tx, { orgId: o.id, actorType: 'user', actorId: auth.userId, action: 'org.created' });
        return o;
      });
      return NextResponse.json({ organization: { ...org, role: 'owner' } }, { status: 201 });
    } catch (e) { if ((e as { code?: string }).code !== 'P2002') throw e; }
  }
  return NextResponse.json({ error: 'Could not create the organization. Try again.' }, { status: 409 });
}
