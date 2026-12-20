/** An amount in its pipeline's currency. A code the browser does not know is shown before the number. */
export function money(value: number | null, currency: string): string {
  if (value === null) return 'No value';
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: value % 1 ? 2 : 0 }).format(value); }
  catch { return `${currency} ${value.toLocaleString()}`; }
}
