// Growth Automations: the few jobs that can safely run on their own. Each is off until switched on, is logged every
// time, and the AI one stops at a monthly budget of model calls. None of them publishes, posts or emails anything.
import { prisma } from '@/lib/prisma';
import { ensurePrompts, runAiChecks } from './aiVisibility';
import { listCompetitors, takeSnapshot } from './competitors';
import { crawlBatch } from './siteCrawl';
import { summarise, type PageAudit } from './auditShared';
import { AUTOMATIONS, DEFAULT_SETTINGS, isDue, sanitiseSettings, type AutomationId, type AutomationSettings } from './automationShared';

const KEY = 'growth_automations';

export async function getSettings(): Promise<AutomationSettings> {
  const row = await prisma.siteSetting.findUnique({ where: { key: KEY } }).catch(() => null);
  try { return row ? sanitiseSettings(JSON.parse(row.value)) : DEFAULT_SETTINGS; } catch { return DEFAULT_SETTINGS; }
}

export async function saveSettings(input: unknown, actor: string): Promise<AutomationSettings> {
  const next = sanitiseSettings(input, await getSettings());
  const value = JSON.stringify(next);
  await prisma.siteSetting.upsert({ where: { key: KEY }, create: { key: KEY, value, updatedBy: actor }, update: { value, updatedBy: actor } });
  await prisma.adminAuditLog.create({ data: { actorEmail: actor, action: 'growth_automations', title: 'Automation settings changed', detail: value } }).catch(() => {});
  return next;
}

export async function aiCallsThisMonth(now = new Date()): Promise<number> {
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const r = await prisma.growthRun.aggregate({ where: { createdAt: { gte: since } }, _sum: { aiCalls: true } });
  return r._sum.aiCalls ?? 0;
}

interface Outcome { status: 'ok' | 'error' | 'skipped'; summary: string; detail?: object; aiCalls?: number }

async function aiVisibility(runId: string, settings: AutomationSettings): Promise<Outcome> {
  await ensurePrompts();
  const left = settings.monthlyAiCalls - await aiCallsThisMonth();
  if (left <= 0) return { status: 'skipped', summary: `The monthly budget of ${settings.monthlyAiCalls} AI calls is used up.` };
  const prompts = (await prisma.growthPrompt.findMany({ where: { active: true }, orderBy: { createdAt: 'asc' } })).map((p) => p.text).slice(0, Math.min(25, left));
  if (!prompts.length) return { status: 'skipped', summary: 'No questions are switched on.' };
  const r = await runAiChecks(prompts, runId);
  return { status: r.calls ? 'ok' : 'error', summary: r.calls ? `RUNVAX was named in ${r.mentioned} of ${r.calls} answers${r.failed ? `; ${r.failed} failed` : ''}.` : 'Every model call failed. Check the OpenAI key and quota.', aiCalls: r.calls };
}

async function siteHealth(): Promise<Outcome> {
  const started = Date.now(); const pages: PageAudit[] = []; let total = 1;
  for (let offset = 0; offset < total; offset += 15) {
    if (Date.now() - started > 220_000) break;
    const b = await crawlBatch(offset, 15); total = b.total; pages.push(...b.pages);
  }
  const s = summarise(pages);
  const previous = await prisma.growthRun.findFirst({ where: { automation: 'site_health', status: 'ok' }, orderBy: { createdAt: 'desc' } });
  const before = (previous?.detail as { errors?: number; warnings?: number } | null) ?? null;
  const change = before ? ` Last time: ${before.errors ?? 0} errors, ${before.warnings ?? 0} warnings.` : '';
  return {
    status: 'ok',
    summary: `${pages.length} of ${total} pages checked: ${s.errors} errors, ${s.warnings} warnings.${change}`.slice(0, 300),
    detail: { checked: pages.length, total, errors: s.errors, warnings: s.warnings, notices: s.notices, byIssue: s.byIssue.slice(0, 20), errorPages: s.pages.filter((p) => p.issues.some((i) => i.severity === 'error')).slice(0, 30).map((p) => p.url) },
  };
}

async function competitorWatch(): Promise<Outcome> {
  const list = await listCompetitors();
  const changes: string[] = []; let failed = 0; const started = Date.now(); let done = 0;
  for (const c of list) {
    if (Date.now() - started > 220_000) break;
    const s = await takeSnapshot(c.domain); done++;
    if (s.error) failed++; else changes.push(...s.changes.map((x) => `${c.name}: ${x}`));
  }
  return { status: done && failed === done ? 'error' : 'ok', summary: `${done} competitors checked, ${changes.length} changes${failed ? `, ${failed} unreachable` : ''}.`, detail: { changes: changes.slice(0, 50) } };
}

/** Runs one automation and records what happened, including failures. */
export async function runAutomation(id: AutomationId, trigger: 'cron' | 'manual') {
  const started = Date.now();
  const settings = await getSettings();
  const row = await prisma.growthRun.create({ data: { automation: id, trigger, status: 'running', summary: 'Running…' } });
  let out: Outcome;
  try {
    out = id === 'ai_visibility' ? await aiVisibility(row.id, settings) : id === 'site_health' ? await siteHealth() : await competitorWatch();
  } catch (e) {
    console.error('[growth/automation]', id, e instanceof Error ? e.message : e);
    const m = e instanceof Error ? e.message : 'Failed';
    out = { status: 'error', summary: /prisma|invocation/i.test(m) ? 'The database could not be read or written.' : m.slice(0, 300) };
  }
  return prisma.growthRun.update({ where: { id: row.id }, data: { status: out.status, summary: out.summary.slice(0, 300), detail: out.detail ?? undefined, aiCalls: out.aiCalls ?? 0, ms: Date.now() - started } });
}

/** The daily cron: runs at most one due automation, so a single invocation stays inside the time limit. */
export async function runDue(now = new Date()) {
  const settings = await getSettings();
  for (const a of AUTOMATIONS) {
    if (!settings.enabled[a.id]) continue;
    const last = await prisma.growthRun.findFirst({ where: { automation: a.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    if (isDue(last?.createdAt ?? null, a.everyDays, now)) return runAutomation(a.id, 'cron');
  }
  return null;
}
