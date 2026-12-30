'use client';
import Link from 'next/link';
import { useApi } from './api';
import { Err } from './parts';
import { money } from './money';
import { EmptyState, Skeleton } from '@/components/acq/ui';

interface Row { key: string; count: number; value: number; weighted: number | null; noChance: number; noValue: number }
interface Data { currency: string; rows: Row[]; total: Omit<Row, 'key'>; unset: string[] }
const label = (k: string) => (k === 'overdue' ? 'Expected date has passed' : k === 'later' ? 'Later' : k === 'undated' ? 'No expected date' : new Date(`${k}-15T12:00:00Z`).toLocaleDateString([], { month: 'long', year: 'numeric', timeZone: 'UTC' }));

/** What the open opportunities could bring in, month by month, using the organization's own chance of winning at each stage. */
export default function Forecast({ query }: { query: string }) {
  const { data, error } = useApi<Data>(`/api/crm-core/forecast?${query}`);
  if (!data) return error ? <Err msg={error} /> : <Skeleton h={160} />;
  const { total, currency: cur, unset } = data;
  if (!total.count) return <EmptyState title="Nothing open to forecast" body="Open opportunities appear here by the month you expect them to close." />;
  const est = (r: Omit<Row, 'key'>) => (r.weighted === null ? '—' : money(r.weighted, cur));
  return (
    <>
      <p className="acq-sub" style={{ marginBottom: 10 }}><b>This is an estimate, not a promise.</b> Each open opportunity&apos;s value is multiplied by the chance of winning you set for its stage. <Link href="/crm/config/pipelines" style={{ textDecoration: 'underline' }}>Change the chances</Link></p>
      {unset.length > 0 && <p role="note" className="crm-note">{total.noChance} open {total.noChance === 1 ? 'opportunity is' : 'opportunities are'} left out of the estimate, because {unset.length === 1 ? 'this stage has' : 'these stages have'} no chance of winning set: {unset.join(', ')}.</p>}
      <div style={{ overflowX: 'auto' }}>
        <table className="crm-table acq-rt">
          <thead><tr><th>Expected to close</th><th>Open</th><th>Full value</th><th>Estimate</th></tr></thead>
          <tbody>
            {data.rows.filter((r) => r.count || /^\d/.test(r.key)).map((r) => <tr key={r.key}><td data-primary style={{ fontWeight: 600 }}>{label(r.key)}</td><td data-label="Open">{r.count}{r.noValue > 0 && <span className="acq-faint"> ({r.noValue} without a value)</span>}</td><td data-label="Full value">{money(r.value, cur)}</td><td data-label="Estimate">{r.count ? est(r) : money(0, cur)}</td></tr>)}
            <tr style={{ fontWeight: 700 }}><td data-primary>Total</td><td data-label="Open">{total.count}</td><td data-label="Full value">{money(total.value, cur)}</td><td data-label="Estimate">{est(total)}</td></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
