'use client';
import Link from 'next/link';
import { createContext, useContext } from 'react';
import { Money, some } from '@/components/crm/sales/ui';

export const SignIn = ({ next }: { next: string }) => (
  <main className="portal-card-page"><section className="acq-card acq-card-pad"><h1 className="acq-title">Sign in to your account</h1><p className="acq-sub" style={{ margin: '8px 0 16px' }}>Use the email address the business invited.</p><Link className="acq-btn acq-btn-primary" href={`/auth/signin?next=${encodeURIComponent(next)}`}>Sign in</Link></section></main>
);
export interface SaleRow { id: string; number: string; date: string; state: string; currency: string; total: string; paid: string; credited: string; refunded: string; outstanding: string; what: string }
export interface InvoiceRow { id: string; number: string; state: string; issuedAt: string; dueAt: string | null; currency: string; total: string; outstanding: string; saleId: string; saleNumber: string }
export interface Home {
  business: { name: string; email: string | null; phone: string | null; website: string | null; address: string | null; hasLogo: boolean; paymentInstructions: string | null }; me: { name: string | null; email: string | null; phone: string | null; address: string | null }; currency: string; timezone: string; bookingUrl: string | null;
  totals: { purchases: number; total: string; paid: string; credited: string; refunded: string; outstanding: string }; recent: SaleRow[]; due: InvoiceRow[]; appointments: { id: string; startsAt: string | null; status: string; serviceName: string | null }[]; unread: number; notices: { id: string; body: string; href: string | null; createdAt: string; readAt: string | null }[]; files: number; catalogue: boolean;
  activity: { id: string; at: string; what: string; amount: string; currency: string; saleId: string }[];
}
export const Portal = createContext<{ id: string; home: Home; reload: () => void } | null>(null);
export const usePortal = () => { const p = useContext(Portal); if (!p) throw new Error('usePortal outside its layout'); return p; };
/** The customer's words for where things are. What the business calls pending or confirmed means nothing to them. */
export const SALE: Record<string, [string, string]> = { confirmed: ['To pay', 'acq-pill-amber'], partially_paid: ['Partially paid', 'acq-pill-amber'], paid: ['Paid', 'acq-pill-green'], refunded: ['Refunded', 'acq-pill-gray'], cancelled: ['Cancelled', 'acq-pill-gray'] };
export const PAY: Record<string, [string, string]> = { recorded: ['Being checked', 'acq-pill-amber'], confirmed: ['Received', 'acq-pill-green'], reversed: ['Corrected', 'acq-pill-gray'] };
export const APPT: Record<string, [string, string]> = { requested: ['Requested', 'acq-pill-amber'], pending_confirmation: ['Waiting to be confirmed', 'acq-pill-amber'], confirmed: ['Confirmed', 'acq-pill-green'], cancelled: ['Cancelled', 'acq-pill-gray'], completed: ['Completed', 'acq-pill-blue'], no_show: ['Missed', 'acq-pill-gray'] };
/** How much of a purchase is paid. The bar is only a picture of it; the amounts beside it are the server's own. */
export function Progress({ s, words = true }: { s: Pick<SaleRow, 'state' | 'total' | 'paid' | 'credited' | 'outstanding' | 'currency'>; words?: boolean }) {
  if (['cancelled', 'refunded'].includes(s.state) || !some(s.total)) return null;
  const due = (Number(s.total) || 0) - (Number(s.credited) || 0), pct = s.state === 'paid' ? 100 : Math.min(99, Math.max(0, Math.floor(due > 0 ? ((Number(s.paid) || 0) / due) * 100 : 0)));
  return <div className="portal-progress"><div role="progressbar" aria-label="Paid so far" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>{words && <small><Money v={s.paid} c={s.currency} /> paid{some(s.outstanding) && <>, <Money v={s.outstanding} c={s.currency} /> left</>}</small>}</div>;
}
