/**
 * Money and quantities, in whole numbers only. Every amount is turned into a BigInt of its smallest unit before anything is added or multiplied,
 * so 0.1 + 0.2 is 0.3 and a hundred instalments add up to the total. Pure, and shared by the server (which decides) and the screens (which preview).
 */
const ZERO = BigInt(0), ONE = BigInt(1), TWO = BigInt(2);
const pow10 = (n: number) => BigInt(`1${'0'.repeat(n)}`);
const abs = (v: bigint) => (v < ZERO ? -v : v);

/** How finely quantities, unit prices and percentages are kept. */
export const QTY_DP = 4, PRICE_DP = 4, RATE_DP = 3;
/** Column limit: DECIMAL(18,3) for amounts. */
const MAX_WHOLE_DIGITS = 13;

/** Decimal places of a currency: 2 for most, 0 for yen, 3 for Kuwaiti dinar. */
export function currencyDp(currency: string): number {
  try { return Math.min(3, new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2); } catch { return 2; }
}

/** "1,234.50" at `dp` places as an integer, or null when it is not a plain number, is too large, or has more places than are kept. */
export function parseDec(v: unknown, dp: number): bigint | null {
  const s = (typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : typeof v === 'string' ? v : v && typeof v === 'object' && 'toFixed' in v ? String(v) : '').trim().replace(/,(?=\d{3}(\D|$))/g, '');
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (!m[2] && !m[3]) || m[2].replace(/^0+/, '').length > MAX_WHOLE_DIGITS) return null;
  const frac = (m[3] ?? '').replace(/0+$/, '');
  if (frac.length > dp) return null;
  const n = BigInt((m[2] || '0') + frac.padEnd(dp, '0'));
  return m[1] ? -n : n;
}
/** The integer back as a plain decimal string. */
export function decStr(n: bigint, dp: number): string {
  const s = abs(n).toString().padStart(dp + 1, '0');
  return `${n < ZERO ? '-' : ''}${dp ? `${s.slice(0, -dp)}.${s.slice(-dp)}` : s}`;
}
/** n / d, rounded half away from zero: how people round money by hand. */
export function divRound(n: bigint, d: bigint): bigint {
  const neg = (n < ZERO) !== (d < ZERO), a = abs(n), b = abs(d), q = a / b, r = a % b;
  const out = r * TWO >= b ? q + ONE : q;
  return neg ? -out : out;
}
/** A stored amount (Decimal, string or number) in minor units. */
export const minor = (v: unknown, dp: number): bigint => parseDec(v === null || v === undefined ? '0' : String(v), 3) === null ? ZERO : divRound(parseDec(String(v ?? '0'), 3)!, pow10(3 - dp));
/** rate is a percentage at RATE_DP places. */
export const percentOf = (amount: bigint, rate: bigint): bigint => divRound(amount * rate, pow10(RATE_DP + 2));
/** amount × part / whole. */
export const share = (amount: bigint, part: bigint, whole: bigint): bigint => (whole === ZERO ? ZERO : divRound(amount * part, whole));
export const sum = (xs: bigint[]): bigint => xs.reduce((t, x) => t + x, ZERO);

export interface LineInput { quantity: unknown; unitPrice: unknown; discountType?: string | null; discountValue?: unknown; taxRate?: unknown; taxInclusive?: boolean }
export interface LineMoney { gross: bigint; discount: bigint; /** All the tax in the line. */ tax: bigint; /** The part of the tax that was already inside the price. */ taxIncluded: bigint; total: bigint }
export type LineResult = { ok: true; line: LineMoney } | { ok: false; error: string };
export const DISCOUNT_TYPES = ['percent', 'amount'] as const;

/** quantity × price, less the discount, plus tax (or with the tax already in it). Each step is rounded to the currency's own smallest unit. */
export function computeLine(l: LineInput, dp: number, qtyDp = QTY_DP): LineResult {
  const qty = parseDec(l.quantity, qtyDp), price = parseDec(l.unitPrice, PRICE_DP);
  if (qty === null) return { ok: false, error: qtyDp === 0 ? 'Use a whole number for the quantity.' : `Use a quantity with up to ${qtyDp} decimal places.` };
  if (qty <= ZERO) return { ok: false, error: 'The quantity must be more than zero.' };
  if (price === null || price < ZERO) return { ok: false, error: 'Enter a price of zero or more.' };
  const gross = divRound(qty * price, pow10(qtyDp + PRICE_DP - dp));
  if (gross.toString().length > MAX_WHOLE_DIGITS + dp) return { ok: false, error: 'That amount is too large.' };
  let discount = ZERO;
  const dv = l.discountValue === undefined || l.discountValue === null || l.discountValue === '' ? '0' : l.discountValue;
  if (l.discountType === 'percent') {
    const r = parseDec(dv, RATE_DP);
    if (r === null || r < ZERO || r > pow10(RATE_DP + 2)) return { ok: false, error: 'A discount is between 0 and 100 percent.' };
    discount = percentOf(gross, r);
  } else if (l.discountType === 'amount') {
    const d = parseDec(dv, dp);
    if (d === null || d < ZERO || d > gross) return { ok: false, error: 'The discount cannot be more than the line comes to.' };
    discount = d;
  }
  const net = gross - discount;
  const rate = parseDec(l.taxRate === undefined || l.taxRate === null || l.taxRate === '' ? '0' : l.taxRate, RATE_DP);
  if (rate === null || rate < ZERO || rate > pow10(RATE_DP + 2)) return { ok: false, error: 'A tax rate is between 0 and 100 percent.' };
  if (l.taxInclusive) { const tax = divRound(net * rate, pow10(RATE_DP + 2) + rate); return { ok: true, line: { gross, discount, tax, taxIncluded: tax, total: net } }; }
  const tax = percentOf(net, rate);
  return { ok: true, line: { gross, discount, tax, taxIncluded: ZERO, total: net + tax } };
}

/** subtotal − discount + (tax − taxIncluded) = total, always. */
export const addLines = (ls: LineMoney[]) => ({ subtotal: sum(ls.map((l) => l.gross)), discount: sum(ls.map((l) => l.discount)), tax: sum(ls.map((l) => l.tax)), taxIncluded: sum(ls.map((l) => l.taxIncluded)), total: sum(ls.map((l) => l.total)) });

/** What a person reads: "₦1,234.50". The string is formatted digit by digit, so large amounts are not rounded by the browser. */
export function showMoney(v: unknown, currency: string): string {
  const dp = currencyDp(currency), s = decStr(minor(v, dp), dp), neg = s.startsWith('-'), [whole, frac] = s.replace('-', '').split('.');
  let symbol = `${currency} `;
  try { symbol = new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? symbol; } catch { /* unknown code */ }
  if (/[A-Za-z]$/.test(symbol)) symbol += ' ';
  return `${neg ? '-' : ''}${symbol}${whole.replace(/\B(?=(\d{3})+$)/g, ',')}${frac ? `.${frac}` : ''}`;
}
/** A quantity without trailing zeros: 2.5, not 2.5000. */
export const showQty = (v: unknown) => { const s = String(v ?? ''); return s.includes('.') ? s.replace(/\.?0+$/, '') : s; };
