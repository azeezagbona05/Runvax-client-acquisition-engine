// Recommendations that can be checked: each names the number it is meant to move. Pure.
import type { Funnel, LandingRow } from './conversionShared';
import { MIN_ACCOUNTS, MIN_VISITORS } from './conversionShared';

export interface Suggestion { title: string; metric: string; baseline: number }
export const METRIC_LABEL: Record<string, string> = {
  signup_page_rate: 'Visitors who open sign-up', signup_rate: 'Sign-up page visitors who create an account',
  verification_rate: 'New accounts that verify their email', activation_rate: 'New accounts that use the product',
  paid_rate: 'New accounts that pay', page_signup_rate: 'Visitors to the page who open sign-up',
};
export const metricLabel = (metric: string) => { const [k, ...p] = metric.split(':'); return `${METRIC_LABEL[k] ?? k}${p.length ? ` (${p.join(':')})` : ''}`; };

const div = (a: number, b: number) => (b ? a / b : null);
/** The current value of a metric, or null when there is nothing to measure it on. */
export function measure(metric: string, f: Funnel, pages: LandingRow[]): number | null {
  const [k, ...rest] = metric.split(':');
  if (k === 'signup_page_rate') return div(f.signupPage, f.visitors);
  if (k === 'signup_rate') return div(f.accounts, f.signupPage);
  if (k === 'verification_rate') return div(f.verified, f.accounts);
  if (k === 'activation_rate') return div(f.activated, f.accounts);
  if (k === 'paid_rate') return div(f.paying, f.accounts);
  if (k === 'page_signup_rate') { const p = pages.find((x) => x.path === rest.join(':')); return p ? div(p.reached, p.visitors) : null; }
  return null;
}

export function suggest(f: Funnel, pages: LandingRow[]): Suggestion[] {
  const out: Suggestion[] = [];
  const add = (metric: string, title: string) => { const v = measure(metric, f, pages); if (v !== null) out.push({ metric, title, baseline: v }); };
  if (f.visitors >= MIN_VISITORS && f.signupPage / f.visitors < 0.03) add('signup_page_rate', 'Make the sign-up link clearer on the pages people land on');
  if (f.signupPage >= 20 && f.accounts < f.signupPage * 0.3) add('signup_rate', 'Simplify the sign-up form and test it on a phone');
  if (f.accounts >= MIN_ACCOUNTS && f.verified / f.accounts < 0.6) add('verification_rate', 'Check the verification email arrives and is not marked as spam');
  if (f.accounts >= MIN_ACCOUNTS && f.activated / f.accounts < 0.4) add('activation_rate', 'Lead new accounts straight to their first search');
  if (f.accounts >= MIN_ACCOUNTS && f.paying / f.accounts < 0.02) add('paid_rate', 'Show what the paid plan adds at the moment people hit a free limit');
  for (const p of pages.filter((x) => x.visitors >= MIN_VISITORS && x.reached / x.visitors < 0.01).slice(0, 4)) add(`page_signup_rate:${p.path}`, `Add a call to action to ${p.path}`);
  return out;
}

/** How long after "done" before the after-value means anything, and the window it is measured over. */
export const MEASURE_DAYS = 28;
export function verdict(baseline: number | null, now: number | null, doneAt: Date | null, today = new Date()): string {
  if (!doneAt) return 'Not done yet';
  const left = MEASURE_DAYS - Math.floor((today.getTime() - doneAt.getTime()) / 86_400_000);
  if (left > 0) return `Measuring: ${left} day${left === 1 ? '' : 's'} left`;
  if (baseline === null || now === null) return 'Not enough data';
  const diff = now - baseline;
  return Math.abs(diff) < 0.005 ? 'No clear change' : diff > 0 ? 'Improved' : 'Got worse';
}
