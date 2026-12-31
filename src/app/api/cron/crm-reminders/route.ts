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
import { sweepImports } from '@/lib/crm/core/importer';
import { syncSweep } from '@/lib/crm/scheduling/gcal';
import { sweepAttempts } from '@/lib/crm/scheduling/service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const INBOX_MS = 20_000, TOTAL_MS = 50_000;

/** Read the shared mailbox of every organization that is part way through a follow-up, so someone who has answered is not sent the next message. A mailbox that is slow or down is left for the next pass. */
async function readReplies(): Promise<number> {
  const until = Date.now() + INBOX_MS;
  const rows = await prisma.crmAutomationSend.findMany({ where: { status: 'sent', run: { status: 'active' } }, distinct: ['orgId'], select: { orgId: true }, orderBy: { orgId: 'asc' }, take: 200 });
  // Start somewhere else each hour, so the same organizations are not always last.
  const from = rows.length ? Math.floor(Date.now() / 3_600_000) % rows.length : 0;
  const orgs = [...rows.slice(from), ...rows.slice(0, from)];
  let read = 0;
  for (let i = 0; i < orgs.length && Date.now() < until; i += 5) {
    const left = new Promise<null>((r) => { setTimeout(() => r(null), until - Date.now()); });
    const done = await Promise.race([left, Promise.all(orgs.slice(i, i + 5).map((o) => checkOrgInbox(o.orgId, { notifyOwner: notifyOwnerOfReply }).catch(() => null)))]);
    read += done?.filter((d) => d?.ok).length ?? 0;
  }
  return read;
}

/** Appointment reminders, CRM automations and follow-ups, retrying Google Calendar pushes, and closing out booking attempts that were never finished. Daily in vercel.json because the hosting plan allows no more; make it hourly before switching the CRM on. */
export async function GET(req: NextRequest) {
  if (!guardCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!crmCoreEnabled()) return NextResponse.json({ skipped: 'CRM is not enabled' });
  const started = Date.now();
  const reminders = await sendDueReminders();
  const abandoned = await sweepAttempts();
  const dueTasks = await notifyDueTasks().catch(() => 0);
  const imports = await sweepImports(8_000).catch(() => 0);
  const erased = await sweepErasures(Date.now() + 6_000).catch(() => 0);
  const google = await syncSweep().catch(() => ({ pushed: 0, failed: 0 }));
  const inboxes = await readReplies().catch(() => 0);
  const automations = await automationTick(new Date(), { until: started + TOTAL_MS }).catch((e) => { console.error('[crm-automation] tick failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); return null; });
  return NextResponse.json({ ...reminders, abandoned, dueTasks, imports, erased, google, inboxes, automations });
}
