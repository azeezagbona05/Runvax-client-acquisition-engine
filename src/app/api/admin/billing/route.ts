import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { adminAccount, adminAct, adminOverview, backfillAccounts, savePlan, type AdminAction } from '@/lib/business/admin';
import { BillingError } from '@/lib/business/subscriptions';
import { businessBillingOn } from '@/lib/business/rules';

export const dynamic = 'force-dynamic';

/** Super Admin billing. Viewing an account never signs in as anyone. */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  if (!businessBillingOn()) return NextResponse.json({ enabled: false });
  const id = req.nextUrl.searchParams.get('accountId');
  if (id) { const a = await adminAccount(id); return a ? NextResponse.json(a) : NextResponse.json({ error: 'Not found' }, { status: 404 }); }
  return NextResponse.json({ enabled: true, ...(await adminOverview((req.nextUrl.searchParams.get('q') ?? '').slice(0, 80))) });
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  if (!businessBillingOn()) return NextResponse.json({ error: 'Business billing is switched off.' }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    if (b.action === 'save_plan') return NextResponse.json({ plan: await savePlan(b.plan ?? {}, admin.email) });
    if (b.action === 'backfill') return NextResponse.json(await backfillAccounts());
    await adminAct({ accountId: String(b.accountId ?? ''), action: b.action as AdminAction, reason: String(b.reason ?? ''), planCode: b.planCode, days: Number(b.days) || 0, priceKobo: Number(b.priceKobo) || 0, adminEmail: admin.email });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof BillingError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('[admin billing]', e);
    return NextResponse.json({ error: 'The change could not be saved.' }, { status: 500 });
  }
}
