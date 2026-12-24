// Money and CSV helpers for Leads and Reports. Amounts are in the currency's smallest unit (cents, kobo), and
// currencies are never added together.
export type Money = Record<string, number>;
export const UNKNOWN_CURRENCY = 'unrecorded';

export const addMoney = (into: Money, currency: string | null | undefined, amount: number): Money => {
  const c = currency || UNKNOWN_CURRENCY;
  into[c] = (into[c] ?? 0) + amount;
  return into;
};

export function formatMoney(m: Money): string {
  const parts = Object.entries(m).filter(([, v]) => v !== 0).map(([c, v]) => (c === UNKNOWN_CURRENCY ? `${(v / 100).toLocaleString('en-US')} (currency not recorded)` : new Intl.NumberFormat('en-US', { style: 'currency', currency: c }).format(v / 100)));
  return parts.length ? parts.join(' + ') : '–';
}

export const STAGES = ['signed_up', 'verified', 'used', 'trial', 'paid'] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = { signed_up: 'Signed up', verified: 'Verified email', used: 'Used the product', trial: 'Trial', paid: 'Paid' };
/** The furthest step a person has reached. */
export const stageOf = (p: { verified: boolean; used: boolean; trial: boolean; paid: boolean }): Stage => (p.paid ? 'paid' : p.trial ? 'trial' : p.used ? 'used' : p.verified ? 'verified' : 'signed_up');

/** One CSV cell. A leading =, +, -, @, tab or return would run as a formula in a spreadsheet, so it is neutralised. */
export const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (head: string[], rows: unknown[][]) => [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
