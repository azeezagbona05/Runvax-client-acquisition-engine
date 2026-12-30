'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, useApi, when } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';

interface Data { unread: number; items: { id: string; title: string; body: string | null; href: string; readAt: string | null; createdAt: string }[]; settings: { kind: string; label: string; on: boolean; email: boolean }[] }
/** Tells the bell in the top bar that the count changed. */
const changed = () => window.dispatchEvent(new Event('crm-notices'));

export default function Notifications() {
  const { data: d, error, reload } = useApi<Data>('/api/crm-core/notifications');
  const [err, setErr] = useState('');
  const post = async (body: Record<string, unknown>) => { const r = await api('/api/crm-core/notifications', { method: 'POST', body }); setErr(r.ok ? '' : r.error); reload(); changed(); };
  const set = (kind: string, what: 'on' | 'email', v: boolean) => {
    const next = d!.settings.map((s) => (s.kind === kind ? { ...s, [what]: v } : s));
    void post({ action: 'settings', muted: next.filter((s) => !s.on).map((s) => s.kind), email: next.filter((s) => s.email).map((s) => s.kind) });
  };
  return (
    <>
      <Title title="Notifications" sub="Work that is yours, or that nobody has picked up yet. Replies to your campaigns are in the Inbox." right={d && d.unread > 0 ? <button type="button" className="acq-btn" onClick={() => void post({ action: 'read' })}>Mark all as read</button> : undefined} />
      <Err msg={error || err} />
      {!d && !error && <Skeleton h={160} />}
      {d && <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <Card>
          {d.items.length === 0 ? <EmptyState title="Nothing yet" body="You are told here when work is assigned to you, a customer asks for a person, an appointment comes in or a task is due." /> : (
            <ul className="crm-list">{d.items.map((n) => (
              <li key={n.id} className="crm-row"><div className="grow">
                <Link href={n.href} onClick={() => { if (!n.readAt) void post({ action: 'read', ids: [n.id] }); }} style={{ fontWeight: n.readAt ? 500 : 700, overflowWrap: 'anywhere' }}>{n.title}</Link>
                <div className="acq-sub" style={{ fontSize: 13 }}>{[n.body, when(n.createdAt)].filter(Boolean).join(' · ')}</div>
              </div>{!n.readAt && <span className="acq-pill acq-pill-blue">New</span>}</li>))}</ul>)}
        </Card>
        <Card title="What you are told about">
          <table className="crm-table"><thead><tr><th>Tell me when</th><th>Here</th><th>By email</th></tr></thead>
            <tbody>{d.settings.map((s) => <tr key={s.kind}><td>{s.label}</td>
              <td><input type="checkbox" aria-label={`${s.label}: here`} checked={s.on} onChange={(e) => set(s.kind, 'on', e.target.checked)} style={{ width: 20, height: 20 }} /></td>
              <td><input type="checkbox" aria-label={`${s.label}: by email`} checked={s.on && s.email} disabled={!s.on} onChange={(e) => set(s.kind, 'email', e.target.checked)} style={{ width: 20, height: 20 }} /></td></tr>)}</tbody></table>
        </Card>
      </div>}
    </>
  );
}
