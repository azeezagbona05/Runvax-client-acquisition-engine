/**
 * Compares what Paystack is actually billing with what we think we sold. Paystack is only read, never changed:
 * anything that looks like a double charge is raised for a person to settle.
 */
import { prisma } from '@/lib/prisma';
import { activeSubscriptions } from '@/lib/paystack';
import { alertOps } from '@/lib/ops';

export async function reconcileSubscriptions(limit = 25, deadline = Date.now() + 15_000): Promise<{ checked: number; flagged: number }> {
  if (!process.env.PAYSTACK_SECRET_KEY) return { checked: 0, flagged: 0 };
  const subs = await prisma.businessSubscription.findMany({
    where: { paystackCustomerCode: { not: null } },
    select: { accountId: true, paystackCustomerCode: true, paystackSubscriptionCode: true, cancelAtPeriodEnd: true },
    // A different slice each day, so every account is reached.
    orderBy: { accountId: 'asc' },
  });
  const start = subs.length > limit ? (Math.floor(Date.now() / 86_400_000) * limit) % subs.length : 0;
  let checked = 0, flagged = 0;
  for (const s of [...subs.slice(start), ...subs.slice(0, start)].slice(0, limit)) {
    if (Date.now() > deadline) break;
    let live: string[];
    try { live = await activeSubscriptions(s.paystackCustomerCode!); } catch { continue; }
    checked++;
    const problem = live.length > 1 ? 'has more than one renewing subscription'
      : s.cancelAtPeriodEnd && live.length === 1 ? 'cancelled here but is still renewing at Paystack' : null;
    if (!problem) continue;
    flagged++;
    await alertOps(`reconcile:${s.accountId}`, `A customer ${problem}`, [`Business account ${s.accountId}`, `Paystack customer ${s.paystackCustomerCode}`, `Renewing: ${live.join(', ')}`, `On record here: ${s.paystackSubscriptionCode ?? 'none'}`]);
  }
  return { checked, flagged };
}
