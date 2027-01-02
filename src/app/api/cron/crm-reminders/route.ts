import { NextRequest, NextResponse } from 'next/server';
import { guardCron } from '@/lib/cron';
import { crmCoreEnabled } from '@/lib/crm/core/flag';
import { sendDueReminders } from '@/lib/crm/scheduling/notify';
import { tick as automationTick } from '@/lib/crm/automation/engine';
import { prisma } from '@/lib/prisma';
import { notifyDueTasks } from '@/lib/crm/core/notify';
import { checkOrgInbox } from '@/lib/acqInboxReader';
import { notifyOwnerOfReply } from '@/lib/acqNotify';
import { sweepErasures } from '@/lib/crm/core/erase';
import { sweepAnswers } from '@/lib/mcp/idempotency';
import { sweepImports } from '@/lib/crm/core/importer';
import { syncSweep } from '@/lib/crm/scheduling/gcal';
import { sweepDueSoon, sweepOverdue } from '@/lib/crm/sales/invoices';
import { sendNotices } from '@/lib/crm/sales/customerNotices';
import { crmSalesEnabled } from '@/lib/crm/sales/flag';
import { missingTable } from '@/lib/crm/sales/access';
import { sweepAttempts } from '@/lib/crm/scheduling/service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** cron-job.org gives up on a request after about 30 seconds. Nothing new is started after TOTAL_MS, and what is left waits for the next call. */
const CHORES_MS = 15_000, TOTAL_MS = 24_000;

/** Read the shared mailbox of every organization that is part way through a follow-up, so someone who has answered is not sent the next message. A mailbox that is slow or down is left for the next pass. */
async function readReplies(until: number): Promise<number> {
  const rows = await prisma.crmAutomationSend.findMany({ where: { status: 'sent', run: { status: 'active' } }, distinct: ['orgId'], select: { orgId: true }, orderBy: { orgId: 'asc' }, take: 200 });
  // Start somewhere else each time, so the same organizations are not always last.
  const from = rows.length ? Math.floor(Date.now() / 900_000) % rows.length : 0;
  const orgs = [...rows.slice(from), ...rows.slice(0, from)];
  let read = 0;
  for (let i = 0; i < orgs.length && Date.now() < until; i += 5) {
    const left = new Promise<null>((r) => { setTimeout(() => r(null), until - Date.now()); });
    const done = await Promise.race([left, Promise.all(orgs.slice(i, i + 5).map((o) => checkOrgInbox(o.orgId, { notifyOwner: notifyOwnerOfReply }).catch(() => null)))]);
    read += done?.filter((d) => d?.ok).length ?? 0;
  }
  return read;
}

/**
 * Appointment reminders, CRM automations and follow-ups, due-task notices, retrying Google Calendar pushes, and closing out booking attempts that were
 * never finished. Call it every 15 minutes from cron-job.org: follow-ups only go out inside each organization's sending hours, so a once-a-day call
 * can miss them altogether. Safe to call at any frequency. /lib/jobWatch.ts warns when it is late.
 */
export async function GET(req: NextRequest) {
  if (!guardCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!crmCoreEnabled()) return NextResponse.json({ skipped: 'CRM is not enabled' });
  const started = Date.now(), until = started + CHORES_MS, left = (share: number) => Math.min(until, Date.now() + share);
  // Reading mailboxes is mostly waiting, so it runs beside the rest. Both finish before any follow-up goes out: someone who has answered must not get the next one.
  let failed = false; // the rest still runs, but the scheduler is told
  const oops = <T,>(none: T) => (e: unknown) => { failed = true; console.error('[crm-reminders] failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); return none; };
  const [chores, inboxes] = await Promise.all([
    (async () => {
      const reminders = await sendDueReminders(new Date(), 200, left(6_000)).catch(oops({ sent: 0, skipped: 0 }));
      const abandoned = await sweepAttempts().catch(oops(0));
      const dueTasks = await notifyDueTasks(new Date(), left(3_000)).catch(() => 0);
      const google = await syncSweep(40, undefined, left(4_000)).catch(() => ({ pushed: 0, failed: 0 }));
      const imports = Date.now() < until ? await sweepImports(Math.min(4_000, until - Date.now())).catch(() => 0) : 0;
      const sales = (f: () => Promise<number>) => (crmSalesEnabled() ? f().catch((e) => (missingTable(e) ? 0 : oops(0)(e))) : Promise.resolve(0));
      const overdue = await sales(() => sweepOverdue(new Date(), left(3_000))), dueSoon = await sales(() => sweepDueSoon(new Date(), left(2_000))), notices = await sales(() => sendNotices({ until: left(4_000) }));
      const erased = await sweepErasures(left(3_000)).catch(() => 0);
      await sweepAnswers().catch(() => 0);
      return { ...reminders, abandoned, dueTasks, imports, overdue, dueSoon, notices, erased, google };
    })(),
    readReplies(until).catch(() => 0),
  ]);
  const automations = await automationTick(new Date(), { until: started + TOTAL_MS }).catch((e) => { console.error('[crm-automation] tick failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); return null; });
  return NextResponse.json({ ...chores, inboxes, automations }, { status: failed ? 500 : 200 });
}
