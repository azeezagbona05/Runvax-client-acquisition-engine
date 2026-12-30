import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { createTransporter, planExpiredHtml } from '@/lib/email';
import { getAppUrl, getAppName } from '@/lib/url';
import { guardCron } from '@/lib/cron';
import { processPaymentEvent } from '@/lib/billing/process';
import { recordHistory } from '@/lib/billing/history';
import { MAX_EVENT_ATTEMPTS } from '@/lib/billing/policy';
import { businessBillingOn } from '@/lib/business/rules';
import { reconcileSubscriptions } from '@/lib/business/reconcile';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Called by Vercel Cron daily. Downgrades any user whose planExpiresAt has
// passed back to the free plan and emails them.
// Configure in vercel.json: { "crons": [{ "path": "/api/cron/expire-plans", "schedule": "0 2 * * *" }] }

export async function GET(req: NextRequest) {
  if (!guardCron(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const now = new Date();

  // Retry payment events that failed or got stuck mid-processing (the webhook may not be redelivered once Paystack gives up).
  const stuck = await prisma.paymentEvent.findMany({
    where: { OR: [{ status: 'failed' }, { status: 'received', receivedAt: { lt: new Date(now.getTime() - 5 * 60_000) } }, { status: 'processing', lockedUntil: { lt: now } }], attempts: { lt: MAX_EVENT_ATTEMPTS } },
    select: { id: true }, orderBy: { receivedAt: 'asc' }, take: 20,
  });
  for (const e of stuck) await processPaymentEvent(e.id).catch(() => {});
  if (businessBillingOn()) await reconcileSubscriptions().catch((e) => console.error('[expire-plans] reconcile', e));

  // Access ends at the LATER of the paid period and the grace window (7 days after a failed renewal / cancellation).
  const accessOver: Prisma.UserWhereInput = {
    plan: { not: 'free' },
    planExpiresAt: { lte: now },
    OR: [{ graceEndsAt: null }, { graceEndsAt: { lte: now } }],
  };
  const candidates = await prisma.user.findMany({
    where: accessOver,
    select: { id: true, email: true, name: true, plan: true, planExpiresAt: true },
  });

  const expired: typeof candidates = [];
  for (const u of candidates) {
    // Re-check the same condition inside the write: a charge that landed after the read must win.
    const r = await prisma.user.updateMany({ where: { id: u.id, ...accessOver, planExpiresAt: u.planExpiresAt }, data: { plan: 'free', planExpiresAt: null, graceEndsAt: null, expiryReminderSentAt: null } });
    if (r.count !== 1) continue;
    expired.push(u);
    await recordHistory(prisma, { userId: u.id, kind: 'expired', dedupeKey: `expire:${u.id}:${u.planExpiresAt?.getTime() ?? 0}`, fromPlan: u.plan, toPlan: 'free', actorType: 'system' }).catch(() => {});
  }

  if (expired.length === 0) {
    return NextResponse.json({ ok: true, downgraded: 0, retried: stuck.length, at: now.toISOString() });
  }

  // Durable churn trail for Argus's Revenue/Growth signal.
  await prisma.adminAuditLog.createMany({
    data: expired.map((u) => ({
      actorEmail: 'system',
      action: 'plan_auto_expired',
      title: `${u.email ?? u.id} auto-downgraded (${u.plan} plan expired)`,
    })),
  });

  let sent = 0;
  let skipped = 0;

  if (process.env.SMTP_HOST) {
    const appName = getAppName();
    const appUrl = getAppUrl();
    const transporter = createTransporter();

    for (const u of expired) {
      if (!u.email) { skipped++; continue; }
      try {
        await transporter.sendMail({
          from: `"${appName}" <${process.env.SMTP_FROM ?? process.env.SMTP_USER}>`,
          to: u.email,
          subject: `Your ${appName} plan has expired`,
          html: planExpiredHtml(u.name ?? 'there', u.plan, appUrl, appName),
        });
        sent++;
      } catch (e) {
        console.error('[expire-plans] Failed to email', u.email, e);
        skipped++;
      }
    }
  } else {
    skipped = expired.length;
  }

  return NextResponse.json({ ok: true, downgraded: expired.length, sent, skipped, retried: stuck.length, at: now.toISOString() });
}
