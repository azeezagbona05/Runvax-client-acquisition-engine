/** What an invoice or receipt says, as it was on the day it was made. Nothing here is for the team only: no cost, commission or internal note may be added. */
export interface DocSnapshot {
  business: { name: string; address: string | null; email: string | null; phone: string | null; website: string | null; taxId: string | null; taxLabel: string; logoFileId: string | null; footer: string | null; paymentInstructions: string | null; /** Older documents were issued before terms could be set. */ terms?: string | null };
  customer: { name: string; company: string | null; email: string | null; phone: string | null; address: string | null };
  saleNumber: string; saleDate: string; currency: string; timezone: string; note: string | null;
  lines: { name: string; description: string | null; sku: string | null; quantity: string; unit: string; unitPrice: string; discount: string; taxRate: string; taxInclusive: boolean; total: string }[];
  subtotal: string; discountTotal: string; taxTotal: string; taxIncluded: string; total: string;
  number?: string; issuedAt?: string; dueAt?: string;
  /** The cancelled invoice this one corrects. */
  replaces?: string | null;
  /** Receipts only. */
  payment?: { kind: 'receipt' | 'refund' | 'reversal'; number: string; amount: string; method: string; reference: string | null; paidAt: string; of: string | null; ofReceipt: string | null; reason: string | null; invoice: string | null; /** What had been paid before this payment. */ paidBefore?: string; /** Taken off by credit notes so far. */ credited?: string; paidToDate: string; refundedToDate: string; balance: string; /** The sale had nothing left to pay after this. */ inFull: boolean };
  /** Credit notes only. */
  credit?: { amount: string; tax: string; reason: string; invoice: string; /** All credit notes on this sale, this one included. */ creditedToDate: string; paidToDate: string; balance: string };
}
/** What had been paid before a receipt's own payment. Receipts made before this was kept can still work it out. Null for refunds and corrections. */
export function paidBefore(p: NonNullable<DocSnapshot['payment']>, subtract: (a: string, b: string) => string): string | null {
  return p.kind !== 'receipt' ? null : p.paidBefore ?? subtract(p.paidToDate, p.amount);
}
