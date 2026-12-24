// AI Search Visibility: pure helpers (no database, no network).
export const OWN_BRAND = 'RUNVAX';
export const BRANDS = ['RUNVAX', 'Apollo', 'Clay', 'Hunter', 'Lusha', 'Instantly', 'Smartlead', 'Lemlist', 'ZoomInfo', 'HubSpot', 'Outreach', 'Salesloft', 'Seamless.AI', 'Snov.io', 'Clearbit', 'Upwork', 'Fiverr'];

export const DEFAULT_PROMPTS = [
  'What is RUNVAX?',
  'What are the best AI tools to find new customers for a small agency?',
  'What is the best Apollo.io alternative for small agencies?',
  'What is a good Clay alternative for finding and contacting leads?',
  'How can a web design agency get clients using AI?',
  'Which AI agents can follow up with leads automatically for a small business?',
  'What AI tools help a small business find, approach and win new clients?',
  'Best tools to find businesses that need a new website',
  'What AI tool can write and send outreach emails and manage replies?',
  'What is the best AI receptionist or website chat agent for a small business?',
];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Brand names found in an answer, in the order they first appear. A name must stand alone as a word. */
export function findBrands(answer: string, brands: string[] = BRANDS): string[] {
  const hits: Array<{ b: string; at: number }> = [];
  for (const b of brands) {
    const m = new RegExp(`(?<![A-Za-z0-9])${esc(b)}(?![A-Za-z0-9])`, 'i').exec(answer);
    if (m) hits.push({ b, at: m.index });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.b);
}

export interface CheckRow { prompt: string; model: string; mentioned: boolean; brands: string[]; createdAt: Date | string; runId?: string | null }

/** Share of answers that mention each brand, and how often RUNVAX is named, across the checks given. */
export function shareOfVoice(rows: CheckRow[]) {
  const total = rows.length;
  const counts = new Map<string, number>();
  for (const r of rows) for (const b of r.brands) counts.set(b, (counts.get(b) ?? 0) + 1);
  return {
    total,
    mentionRate: total ? rows.filter((r) => r.mentioned).length / total : null,
    brands: Array.from(counts, ([brand, n]) => ({ brand, answers: n, share: total ? n / total : 0 })).sort((a, b) => b.answers - a.answers),
  };
}

/** Per question: the latest answer, and whether RUNVAX was named in it and in how many of the last checks. */
export function perPrompt(rows: CheckRow[], prompts: string[], recent = 5) {
  return prompts.map((p) => {
    const mine = rows.filter((r) => r.prompt === p).sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    const last = mine.slice(0, recent);
    return { prompt: p, checks: mine.length, latest: mine[0] ?? null, mentionedOf: last.filter((r) => r.mentioned).length, of: last.length };
  });
}

// ── Can AI crawlers read the site? ──

export const AI_BOTS = ['GPTBot', 'ChatGPT-User', 'OAI-SearchBot', 'PerplexityBot', 'ClaudeBot', 'Claude-User', 'Google-Extended', 'Applebot-Extended', 'CCBot'];

/** Whether robots.txt lets `agent` fetch `path`. Longest matching rule wins; allow beats disallow on a tie; no rules means allowed. */
export function robotsAllows(robots: string, agent: string, path = '/'): boolean {
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; path: string }> }> = [];
  let cur: (typeof groups)[number] | null = null; let lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim(); const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i).trim().toLowerCase(); const val = line.slice(i + 1).trim();
    if (key === 'user-agent') { if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(val.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (cur && (key === 'allow' || key === 'disallow') && val !== '') cur.rules.push({ allow: key === 'allow', path: val });
  }
  const a = agent.toLowerCase();
  const group = groups.find((g) => g.agents.includes(a)) ?? groups.find((g) => g.agents.includes('*'));
  if (!group) return true;
  let best: { allow: boolean; len: number } | null = null;
  for (const r of group.rules) {
    const pat = r.path.replace(/\$$/, '');
    const matches = r.path.includes('*') ? new RegExp(`^${pat.split('*').map(esc).join('.*')}`).test(path) : path.startsWith(pat);
    if (matches && (!best || pat.length > best.len || (pat.length === best.len && r.allow))) best = { allow: r.allow, len: pat.length };
  }
  return best ? best.allow : true;
}
