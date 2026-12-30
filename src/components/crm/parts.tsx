'use client';
import type { ReactNode } from 'react';
import { day, short, when, SOURCE_LABEL, STATUS_LABEL } from './api';

export const Err = ({ msg }: { msg: string }) => (msg ? <div role="alert" className="crm-err">{msg}</div> : null);
export const Title = ({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 16 }}>
    <div><h1 className="acq-page-title">{title}</h1>{sub && <p className="acq-sub" style={{ marginTop: 4 }}>{sub}</p>}</div>{right}
  </div>
);
export const Pill = ({ children, tone = '' }: { children: ReactNode; tone?: string }) => <span className={`acq-pill ${tone}`}>{children}</span>;
export const statusTone = (s: string) => (s === 'converted' || s === 'customer' ? 'acq-pill-green' : s === 'lost' || s === 'unqualified' ? 'acq-pill-gray' : s === 'qualified' ? 'acq-pill-blue' : 'acq-pill-amber');
export const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s;
export const statusLabel = (s: string) => STATUS_LABEL[s] ?? s;
/** A short date for lists: the time today ("Today" for a calendar date), "5 Dec" this year, the year only when it is another one. The full date is in the tooltip. */
export const Ago = ({ iso, date }: { iso: string | null | undefined; date?: boolean }) => (iso ? <time dateTime={iso} title={date ? day(iso) : when(iso)} style={{ whiteSpace: 'nowrap' }}>{short(iso, { date })}</time> : <>—</>);
