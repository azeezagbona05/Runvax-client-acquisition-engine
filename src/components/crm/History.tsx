'use client';
import Link from 'next/link';
import { when } from '@/components/crm/api';
import { Pill } from '@/components/crm/parts';

export interface Appt { id: string; contactId?: string; serviceName: string | null; startsAt: string | null; status: string }
export interface Conv { id: string; contactId?: string | null; channel: string; agentName: string | null; status: string; lastMessageAt: string; handoffAt: string | null }
export interface Event { id: string; kind: string; summary: string; body?: string | null; occurredAt: string; actorId: string | null; contactId?: string }
export const words = (k: string) => (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, ' ');
const KIND: Record<string, string> = { note: 'Note', call: 'Call', email: 'Email', chat: 'Conversation', appointment: 'Appointment', follow_up: 'Follow-up', automation: 'Automated email', reply: 'Reply', message: 'Message', optout: 'Message preference', task: 'Task', status_change: 'Change', merge: 'Merge', system: 'Activity', enquiry: 'Enquiry' };
/** `who` names the person each row is about, on screens that cover several people. */
type Who = (contactId: string | null | undefined) => string;

export function Timeline({ events, name, who }: { events: Event[]; name: (id: string | null | undefined) => string; who?: Who }) {
  if (events.length === 0) return <p className="acq-sub">Nothing yet.</p>;
  return (
    <ul className="crm-tl" style={{ margin: 0, padding: '0 0 0 14px' }}>{events.map((t) => (
      <li key={t.id}><div style={{ fontSize: 12.5 }} className="acq-faint">{KIND[t.kind] ?? t.kind} · {when(t.occurredAt)}{who ? ` · ${who(t.contactId)}` : ''}{t.actorId ? ` · by ${name(t.actorId)}` : ''}</div><div style={{ whiteSpace: 'pre-wrap' }}>{t.body ?? t.summary}</div></li>))}</ul>
  );
}
export function ConvRows({ rows, who }: { rows: Conv[]; who?: Who }) {
  return (
    <ul className="crm-list">{rows.map((v) => (
      <li key={v.id} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{who ? `${who(v.contactId)} · ` : ''}{v.agentName ?? 'Assistant'}</div><div className="acq-sub" style={{ fontSize: 13 }}>{v.channel === 'web' ? 'Website chat' : words(v.channel)} · {when(v.lastMessageAt)}{v.status === 'resolved' ? ' · Resolved' : v.handoffAt ? ' · Asked for a person' : ''}</div></div><Link className="acq-btn acq-btn-sm" href={`/crm/conversations/${v.id}`}>Open</Link></li>))}</ul>
  );
}
export function ApptRows({ rows, who }: { rows: Appt[]; who?: Who }) {
  return (
    <ul className="crm-list">{rows.map((x) => (
      <li key={x.id} className="crm-row"><div className="grow"><Link href={`/crm/appointments/${x.id}`} style={{ fontWeight: 600, display: 'block' }}>{who ? `${who(x.contactId)} · ` : ''}{x.serviceName ?? 'Appointment'}</Link><div className="acq-sub" style={{ fontSize: 13 }}>{x.startsAt ? when(x.startsAt) : 'No time chosen yet'}</div></div><Pill tone="acq-pill-gray">{words(x.status)}</Pill></li>))}</ul>
  );
}
