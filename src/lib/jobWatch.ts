/**
 * Are the scheduled jobs running often enough? cron-job.org calls them and `guardCron` records each call in JobRun. A job that has stopped, or is set
 * to run too rarely, fails quietly: customers simply never get a reminder. This says so, in the admin Overview, the daily admin email and /api/health.
 */
import { prisma } from '@/lib/prisma';
import { CAREER_AGENT_ENABLED } from '@/lib/careerFlag';

const HOUR = 60, DAILY = 24 * HOUR;
interface Job {
  name: string; label: string;
  /** Minutes between runs when it is set up properly. */
  every: number;
  /** Minutes without a run before somebody should look. */
  late: number;
  /** What stops working. */
  affects: string;
  /** Asked only when it has never run: is there anything for it to do? */
  needed?: () => Promise<boolean>;
}
const daily = (name: string, label: string, affects: string): Job => ({ name, label, every: DAILY, late: 26 * HOUR, affects });

export const JOBS: Job[] = [
  { name: 'crm-reminders', label: 'CRM reminders and follow-ups', every: 15, late: HOUR, affects: 'Appointment reminders, automatic follow-ups, due-task notices, large imports and Google Calendar retries' },
  { name: 'telegram-sweep', label: 'Telegram retries', every: 15, late: HOUR, affects: 'Telegram messages that could not be answered the first time' },
  { name: 'whatsapp-sweep', label: 'WhatsApp retries', every: 15, late: HOUR, affects: 'WhatsApp messages that could not be answered the first time', needed: async () => (await prisma.whatsAppPhoneNumber.count({ where: { liveKey: { not: null } } })) > 0 },
  { name: 'publish-content', label: 'Scheduled articles', every: 10, late: HOUR, affects: 'Articles with a publishing time, and content webhooks' },
  { name: 'run-agents', label: 'Article writing', every: 30, late: 2 * HOUR, affects: 'Articles written by Visibility Agents', needed: async () => (await prisma.customAgent.count({ where: { kind: 'visibility', status: 'active' } })) + (await prisma.contentJob.count({ where: { status: 'queued' } })) > 0 },
  { name: 'run-tasks', label: 'Agent task queue', every: 30, late: 2 * HOUR, affects: 'Work queued for AI employees', needed: async () => (await prisma.agentTask.count({ where: { status: 'pending', scheduledAt: { lt: new Date() } } })) > 0 },
  { name: 'enrich-leads', label: 'List enrichment', every: 30, late: 2 * HOUR, affects: 'Finding emails for saved lists after the page is closed', needed: async () => (await prisma.enrichmentJob.count({ where: { status: { in: ['queued', 'running'] } } })) > 0 },
  daily('run-outreach-campaigns', 'Email campaigns', 'Campaigns that are running, and their follow-ups'),
  daily('check-replies', 'Campaign replies', 'Replies to campaigns, and stopping follow-ups to people who answered'),
  daily('run-campaigns', 'Prospect campaigns', 'New prospects for running campaigns'),
  daily('auto-prospect', 'Automatic prospecting', 'Daily searches for people who switched them on'),
  daily('prepare-drafts', 'Message drafts', 'Drafts waiting for review'),
  daily('lead-triggers', 'Buying signals', 'New signals on saved businesses'),
  daily('knowledge-scan', 'Website knowledge', 'Keeping AI agents up to date with customers’ websites'),
  daily('lifecycle-emails', 'New-user emails', 'Welcome and getting-started emails'),
  daily('expire-plans', 'Plan expiry', 'Moving expired plans to the free plan'),
  daily('admin-daily-brief', 'Admin email', 'Your daily admin email'),
  daily('generate-post', 'Blog drafts', 'Daily blog drafts for the RUNVAX site'),
  { ...daily('growth-automations', 'Growth automations', 'Automations switched on in Growth'), needed: async () => Object.values((await (await import('@/lib/growth/automations')).getSettings()).enabled).some(Boolean) },
  ...(CAREER_AGENT_ENABLED ? [daily('career-discover', 'Job search', 'New job matches'), daily('career-reminders', 'Career reminders', 'Interview and follow-up reminders')] : []),
];

/** ok; late = has run, but not lately enough; never = no run on record and there is work for it; idle = no run on record and nothing to do. */
export type JobState = 'ok' | 'late' | 'never' | 'idle';
export interface JobHealth { name: string; label: string; affects: string; everyMinutes: number; lastRunAt: string | null; state: JobState }

export async function jobHealth(now = new Date(), jobs: Job[] = JOBS): Promise<JobHealth[]> {
  const ran = new Map((await prisma.jobRun.findMany()).map((r) => [r.name, r.lastRunAt]));
  return Promise.all(jobs.map(async (j): Promise<JobHealth> => {
    const at = ran.get(j.name);
    // When it cannot tell whether a job is needed, it says so rather than staying quiet.
    const state: JobState = at ? (now.getTime() - at.getTime() > j.late * 60_000 ? 'late' : 'ok') : !j.needed || (await j.needed().catch(() => true)) ? 'never' : 'idle';
    return { name: j.name, label: j.label, affects: j.affects, everyMinutes: j.every, lastRunAt: at?.toISOString() ?? null, state };
  }));
}
export const needsLook = (j: Pick<JobHealth, 'state'>) => j.state === 'late' || j.state === 'never';
