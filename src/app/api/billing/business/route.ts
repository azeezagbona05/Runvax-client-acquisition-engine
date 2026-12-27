import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireVerifiedUser } from '@/lib/requireUser';
import { accountRole, ensureBusinessAccount } from '@/lib/business/accounts';
import { usage } from '@/lib/business/entitlements';
import { createAccountOrg, updateAccountOrg } from '@/lib/business/orgs';
import { BillingError, scheduleDowngrade, setCancel, startCheckout } from '@/lib/business/subscriptions';
import { businessBillingOn, limitsOf, priceFor, statusOf } from '@/lib/business/rules';
import { ngnPerUsd } from '@/lib/business/fx';
import { getAppUrl } from '@/lib/url';

export const dynamic = 'force-dynamic';
const off = () => NextResponse.json({ error: 'Not available.' }, { status: 404 });

/** The account asked for, if the caller belongs to it; otherwise the caller's own. */
async function resolve(userId: string, asked: string | null) {
  if (asked) { const role = await accountRole(userId, asked); return role ? { id: asked, role } : null; }
  return { id: await ensureBusinessAccount(userId), role: 'owner' as const };
}

export async function GET(req: NextRequest) {
  if (!businessBillingOn()) return off();
  const auth = await requireVerifiedUser(req);
  if (!auth.ok) return auth.response;
  const acc = await resolve(auth.userId, req.nextUrl.searchParams.get('accountId'));
  if (!acc) return NextResponse.json({ error: 'You do not have access to that account.' }, { status: 403 });

  const [account, plans, orgs, used, memberships, rate] = await Promise.all([
    prisma.businessAccount.findUniqueOrThrow({ where: { id: acc.id }, include: { subscription: { include: { plan: true } }, invoices: { orderBy: { createdAt: 'desc' }, take: 50 }, members: true } }),
    prisma.billingPlan.findMany({ orderBy: { sortOrder: 'asc' } }),
    prisma.organization.findMany({ where: { businessAccountId: acc.id }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, kind: true, status: true, planRestricted: true, legacyOwnerUserId: true, createdAt: true, settings: { select: { branding: true } }, memberships: { where: { status: 'active' }, select: { role: true, user: { select: { name: true, email: true } } } } } }),
    usage(prisma, acc.id),
    prisma.businessAccountMember.findMany({ where: { userId: auth.userId }, select: { role: true, account: { select: { id: true, name: true } } } }),
    ngnPerUsd(),
  ]);
  const sub = account.subscription;
  const people = await prisma.user.findMany({ where: { id: { in: account.members.map((m) => m.userId) } }, select: { id: true, name: true, email: true } });
  const country = req.headers.get('x-vercel-ip-country');

  return NextResponse.json({
    account: { id: account.id, name: account.name, role: acc.role },
    accounts: memberships.map((m) => ({ ...m.account, role: m.role })),
    billingAdmins: account.members.map((m) => ({ userId: m.userId, role: m.role, email: people.find((p) => p.id === m.userId)?.email ?? null })),
    status: statusOf(sub),
    subscription: sub && {
      planCode: sub.plan.code, planName: sub.plan.name, interval: sub.interval, priceKobo: sub.priceKobo, limits: sub.limits,
      periodEnd: sub.currentPeriodEnd, graceEndsAt: sub.graceEndsAt, cancelAtPeriodEnd: sub.cancelAtPeriodEnd, autoRenews: !!sub.paystackSubscriptionCode && !sub.cancelAtPeriodEnd && !sub.pendingPlanId,
      pendingPlan: plans.find((p) => p.id === sub.pendingPlanId)?.name ?? null, pendingPlanCode: plans.find((p) => p.id === sub.pendingPlanId)?.code ?? null,
    },
    usage: used,
    organizations: orgs.map((o) => ({
      id: o.id, name: o.name, personal: !!o.legacyOwnerUserId, status: o.status, restricted: o.planRestricted, createdAt: o.createdAt,
      logoUrl: (o.settings?.branding as { logoUrl?: string } | null)?.logoUrl ?? null,
      members: o.memberships.map((m) => ({ role: m.role, name: m.user.name, email: m.user.email })),
      canOpen: o.status === 'active',
    })),
    plans: plans.filter((p) => (p.isActive && p.isPublic) || p.id === sub?.planId || p.id === sub?.pendingPlanId).map((p) => ({
      code: p.code, name: p.name, description: p.description, recommended: p.isRecommended, enterprise: p.isEnterprise,
      monthlyKobo: priceFor(p, 'month'), annualKobo: priceFor(p, 'year'), limits: limitsOf(p),
    })),
    invoices: account.invoices.filter((i) => i.status !== 'pending').map((i) => ({ id: i.id, number: i.number, reference: i.reference, planName: i.planName, interval: i.interval, amountKobo: i.amountKobo, currency: i.currency, status: i.status, date: i.paidAt ?? i.createdAt })),
    display: { currency: country && country !== 'NG' ? 'USD' : 'NGN', ngnPerUsd: rate?.rate ?? null, asOf: rate?.asOf ?? null },
  });
}

export async function POST(req: NextRequest) {
  if (!businessBillingOn()) return off();
  const auth = await requireVerifiedUser(req);
  if (!auth.ok) return auth.response;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const s = (k: string) => (typeof b[k] === 'string' ? (b[k] as string) : '');
  const acc = await resolve(auth.userId, s('accountId') || null);
  if (!acc) return NextResponse.json({ error: 'You do not have access to that account.' }, { status: 403 });
  // Billing admins manage money; only the owner manages organisations and who else may manage billing.
  const ownerOnly = !['checkout', 'cancel', 'resume', 'downgrade', 'manage_card'].includes(s('action'));
  if (ownerOnly && acc.role !== 'owner') return NextResponse.json({ error: 'Only the account owner can do that.' }, { status: 403 });

  try {
    switch (s('action')) {
      case 'checkout': {
        const u = await prisma.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { email: true } });
        const rate = b.showedUsd === true ? await ngnPerUsd() : null;
        return NextResponse.json(await startCheckout({ accountId: acc.id, userId: auth.userId, email: u.email!, planCode: s('plan'), interval: s('interval') === 'year' ? 'year' : 'month', ngnPerUsd: rate?.rate, callbackBase: getAppUrl() }));
      }
      case 'cancel': return NextResponse.json({ ok: true, ...(await setCancel(acc.id, 'user', auth.userId, true)) });
      case 'resume': await setCancel(acc.id, 'user', auth.userId, false); return NextResponse.json({ ok: true });
      case 'downgrade': await scheduleDowngrade(acc.id, auth.userId, s('plan') || null, Array.isArray(b.keepOrgIds) ? b.keepOrgIds.filter((x): x is string => typeof x === 'string') : []); return NextResponse.json({ ok: true });
      case 'manage_card': {
        const sub = await prisma.businessSubscription.findUnique({ where: { accountId: acc.id } });
        if (!sub?.paystackSubscriptionCode || !/^[A-Za-z0-9_]+$/.test(sub.paystackSubscriptionCode)) return NextResponse.json({ error: 'There is no saved card. You choose how to pay each time you check out.' }, { status: 404 });
        const r = await fetch(`https://api.paystack.co/subscription/${sub.paystackSubscriptionCode}/manage/link`, { headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` } });
        const link = ((await r.json().catch(() => ({}))) as { data?: { link?: string } }).data?.link;
        return link ? NextResponse.json({ url: link }) : NextResponse.json({ error: 'The card page could not be opened.' }, { status: 502 });
      }
      case 'create_org': case 'update_org': {
        const name = s('name').trim().slice(0, 160);
        if (s('action') === 'create_org' && name.length < 2) return NextResponse.json({ error: 'Give the organisation a name.' }, { status: 400 });
        const r = s('action') === 'create_org'
          ? await createAccountOrg(auth.userId, name)
          : await updateAccountOrg(acc.id, auth.userId, s('orgId'), { name: name || undefined, logoUrl: 'logoUrl' in b ? s('logoUrl') || null : undefined, status: s('status') === 'closed' ? 'closed' : s('status') === 'active' ? 'active' : undefined });
        return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.message, code: r.code, used: r.used, limit: r.limit, plan: r.plan }, { status: r.code === 'NOT_FOUND' ? 404 : 402 });
      }
      case 'add_billing_admin': case 'remove_billing_admin': {
        const target = s('action') === 'add_billing_admin'
          ? await prisma.user.findFirst({ where: { email: s('email').trim().toLowerCase(), emailVerified: { not: null } }, select: { id: true } })
          : { id: s('userId') };
        if (!target) return NextResponse.json({ error: 'No verified RUNVAX user has that email.' }, { status: 404 });
        if (s('action') === 'add_billing_admin') await prisma.businessAccountMember.upsert({ where: { accountId_userId: { accountId: acc.id, userId: target.id } }, create: { accountId: acc.id, userId: target.id, role: 'billing_admin' }, update: {} });
        else await prisma.businessAccountMember.deleteMany({ where: { accountId: acc.id, userId: target.id, role: 'billing_admin' } });
        await prisma.billingEvent.create({ data: { accountId: acc.id, action: s('action') === 'add_billing_admin' ? 'billing_admin.added' : 'billing_admin.removed', actorType: 'user', actorId: auth.userId, data: { userId: target.id } } });
        return NextResponse.json({ ok: true });
      }
      default: return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
    }
  } catch (e) {
    if (e instanceof BillingError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    console.error('[business billing]', e);
    return NextResponse.json({ error: 'Something went wrong. Nothing was charged.' }, { status: 500 });
  }
}
