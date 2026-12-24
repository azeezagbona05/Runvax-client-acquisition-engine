export const AUTOMATIONS = [
  { id: 'ai_visibility', name: 'AI visibility check', everyDays: 7, what: 'Asks each switched-on question and records whether RUNVAX is named. Uses AI calls.' },
  { id: 'site_health', name: 'Website health check', everyDays: 7, what: 'Audits the sitemap pages and compares the error count with last time.' },
  { id: 'competitor_watch', name: 'Competitor watch', everyDays: 7, what: 'Reads competitors’ home pages and sitemaps and records what changed.' },
] as const;
export type AutomationId = (typeof AUTOMATIONS)[number]['id'];
export const isAutomation = (v: unknown): v is AutomationId => AUTOMATIONS.some((a) => a.id === v);

export interface AutomationSettings { enabled: Record<AutomationId, boolean>; monthlyAiCalls: number }
export const DEFAULT_SETTINGS: AutomationSettings = { enabled: { ai_visibility: false, site_health: false, competitor_watch: false }, monthlyAiCalls: 200 };

export function sanitiseSettings(input: unknown, base: AutomationSettings = DEFAULT_SETTINGS): AutomationSettings {
  const o = (input && typeof input === 'object' ? input : {}) as { enabled?: Record<string, unknown>; monthlyAiCalls?: unknown };
  const enabled = { ...base.enabled };
  for (const a of AUTOMATIONS) if (typeof o.enabled?.[a.id] === 'boolean') enabled[a.id] = o.enabled[a.id] as boolean;
  const n = Number(o.monthlyAiCalls);
  return { enabled, monthlyAiCalls: Number.isInteger(n) && n >= 0 && n <= 2000 ? n : base.monthlyAiCalls };
}

/** Due when never run, or the last run is older than the interval (less two hours, so a daily cron does not drift a day late). */
export const isDue = (last: Date | null, everyDays: number, now = new Date()) => !last || now.getTime() - last.getTime() >= everyDays * 86_400_000 - 2 * 3_600_000;
