import type { Report } from './report';

/** The report as plain Markdown, for pasting into an email or a document. */
export function reportMarkdown(r: Report): string {
  const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const table = (head: string[], rows: Array<Array<string | number>>) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((x) => `| ${x.map((v) => cell(String(v))).join(' | ')} |`)].join('\n');
  const out = [`# RUNVAX growth report`, `${r.from} to ${r.to} (${r.days} days)`, '', '## Headline', table(['Measure', 'This period', 'Before'], r.headline.map((h) => [h.label, h.now, h.before ?? '–']))];
  if (r.channels.length) out.push('', '## Channels', table(['Channel', 'Visitors', 'Accounts', 'Money'], r.channels.map((c) => [c.channel, c.visitors, c.accounts, c.revenue])));
  if (r.landing.length) out.push('', '## Top landing pages', table(['Page', 'Visitors', 'Accounts'], r.landing.map((l) => [l.path, l.visitors, l.accounts])));
  if (r.insights.length) out.push('', '## What to fix', ...r.insights.map((i) => `- ${i}`));
  if (r.published.length) out.push('', '## Published', ...r.published.map((p) => `- ${p.title} (/blog/${p.slug})`));
  if (r.automation.length) out.push('', '## Automated checks', ...r.automation.map((a) => `- ${a.when}: ${a.summary}`));
  if (r.missing.length) out.push('', '## Not included', ...r.missing.map((m) => `- ${m}`));
  return out.join('\n') + '\n';
}
