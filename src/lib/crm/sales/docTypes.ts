/** What an invoice or receipt says, as it was on the day it was made. Nothing here is for the team only: no cost, commission or internal note may be added. */
export interface DocSnapshot {
  business: { name: string; address: string | null; email: string | null; phone: string | null; website: string | null; taxId: string | null; taxLabel: string; logoFileId: string | null; footer: string | null; paymentInstructions: string | null };
  customer: { name: string; company: string | null; email: string | null; phone: string | null; address: string | null };
  saleNumber: string; saleDate: string; currency: string; timezone: string; note: string | null;
  lines: { name: string; description: string | null; sku: string | null; quantity: string; unit: string; unitPrice: string; discount: string; taxRate: string; taxInclusive: boolean; total: string }[];
  subtotal: string; discountTotal: string; taxTotal: string; taxIncluded: string; total: string;
  number?: string; issuedAt?: string; dueAt?: string;
  /** Receipts only. */
  payment?: { kind: 'receipt' | 'refund' | 'reversal'; number: string; amount: string; method: string; reference: string | null; paidAt: string; of: string | null; ofReceipt: string | null; reason: string | null; invoice: string | null; paidToDate: string; refundedToDate: string; balance: string; /** The sale had nothing left to pay after this. */ inFull: boolean };
}
