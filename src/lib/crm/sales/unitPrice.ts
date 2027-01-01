import { currencyDp, showMoney, showQty } from './money';
/** A price per unit may be finer than the currency's smallest coin: 0.0125 each. Then every digit is shown. */
export function unitPrice(v: string, currency: string): string {
  const digits = (showQty(v).split('.')[1] ?? '').length;
  return digits > currencyDp(currency) ? `${currency} ${showQty(v)}` : showMoney(v, currency);
}
