import { NextRequest, NextResponse } from 'next/server';
import { guardCron } from '@/lib/cron';
import { crmCoreEnabled } from '@/lib/crm/core/flag';
import { sendDueReminders } from '@/lib/crm/scheduling/notify';
import { tick as automationTick } from '@/lib/crm/automation/engine';
import { syncSweep } from '@/lib/crm/scheduling/gcal';
import { sweepAttempts } from '@/lib/crm/scheduling/service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Appointment reminders, CRM automations and follow-ups, retrying Google Calendar pushes, and closing out booking attempts that were never finished. Daily in vercel.json because the hosting plan allows no more; make it hourly before switching the CRM on. */
export async function GET(req: NextRequest) {
  if (!guardCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!crmCoreEnabled()) return NextResponse.json({ skipped: 'CRM is not enabled' });
  const reminders = await sendDueReminders();
  const abandoned = await sweepAttempts();
  const google = await syncSweep().catch(() => ({ pushed: 0, failed: 0 }));
  const automations = await automationTick().catch((e) => { console.error('[crm-automation] tick failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); return null; });
  return NextResponse.json({ ...reminders, abandoned, google, automations });
}
