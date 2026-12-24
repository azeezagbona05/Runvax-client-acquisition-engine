'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, useApi, useMembers, when } from '@/components/crm/api';
import { Err, Pill, Title } from '@/components/crm/parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import { FilterBar } from '@/components/crm/Responsive';

interface Conv { id: string; visitorLabel: string | null; agentName: string | null; channel: string; status: string; assigneeId: string | null; takeoverBy: string | null; handoffAt: string | null; lastMessageAt: string; preview: string; lastFrom: string | null; messageCount: number; waiting: boolean; contactId: string | null }
const CH: Record<string, string> = { web: 'Website chat', telegram: 'Telegram', whatsapp: 'WhatsApp' };
const CONV_VIEW_VALUES = ['open', 'needs_person', 'resolved', 'ai', 'with_staff'];

export default function Conversations() {
  const [q, setQ] = useState(''); const [status, setStatus] = useState(''); const [channel, setChannel] = useState(''); const [assignee, setAssignee] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  // Links from other screens (for example Telegram analytics) arrive with ?channel= and ?status=.
  useEffect(() => { const p = new URLSearchParams(window.location.search); const c = p.get('channel'), s = p.get('status'); if (c === 'web' || c === 'telegram' || c === 'whatsapp') setChannel(c); if (s && CONV_VIEW_VALUES.includes(s)) setStatus(s); }, []);
  const { members, name } = useMembers();
  const { data, error, reload } = useApi<{ total: number; counts: Record<string, number>; conversations: Conv[] }>(`/api/crm-core/conversations?q=${encodeURIComponent(q)}&status=${status}&channel=${channel}&assignee=${assignee}&from=${from}&to=${to}`);
  const importChats = async () => { setBusy(true); const r = await api<{ imported: number; linked: number }>('/api/crm-core/conversations', { method: 'POST', body: { action: 'import' } }); setBusy(false); setMsg(r.ok ? `Brought in ${r.j.imported} conversation(s); ${r.j.linked} are linked to a contact.` : r.error); reload(); };
  const state = (c: Conv) => c.status === 'resolved' ? <Pill tone="acq-pill-gray">Resolved</Pill> : c.takeoverBy ? <Pill tone="acq-pill-blue">With {name(c.takeoverBy)}</Pill> : c.handoffAt ? <Pill tone="acq-pill-red">Needs a person</Pill> : <Pill tone="acq-pill-green">AI handling</Pill>;
  return (
    <>
      <Title title="Conversations" sub="Every conversation your AI Receptionist has, with the customer's details alongside. Step in at any time." right={<button className="acq-btn" disabled={busy} onClick={importChats}>{busy ? 'Importing…' : 'Import existing chats'}</button>} />
      {msg && <div className="crm-ok">{msg}</div>}
      <Card>
        <div className="crm-seg" role="group" aria-label="View" style={{ marginBottom: 12 }}>
          {([['', 'All', 'all'], ['open', 'Open', 'open'], ['needs_person', 'Waiting for staff', 'needs_person'], ['resolved', 'Resolved', 'resolved']] as const).map(([v, label, key]) => <button key={key} type="button" className={`acq-btn acq-btn-sm${status === v ? ' acq-btn-primary' : ''}`} aria-pressed={status === v} onClick={() => setStatus(v)}>{label}{data ? ` (${data.counts[key]})` : ''}</button>)}
        </div>
        <FilterBar active={[status === 'ai' || status === 'with_staff', channel, assignee, from, to].filter(Boolean).length} search={<input className="acq-input" aria-label="Search conversations" placeholder="Search by customer name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 220 }} />}>
          <select className="acq-input" aria-label="Handled by" value={status === 'ai' || status === 'with_staff' ? status : ''} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}><option value="">AI or staff</option><option value="ai">AI handling</option><option value="with_staff">With staff</option></select>
          <select className="acq-input" aria-label="Channel" value={channel} onChange={(e) => setChannel(e.target.value)} style={{ width: 'auto' }}><option value="">All channels</option><option value="web">Website chat</option><option value="telegram">Telegram</option><option value="whatsapp">WhatsApp</option></select>
          <select className="acq-input" aria-label="Assigned to" value={assignee} onChange={(e) => setAssignee(e.target.value)} style={{ width: 'auto' }}><option value="">Anyone</option><option value="me">Mine</option><option value="any">Assigned</option><option value="none">Unassigned</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select>
          <label className="acq-faint" style={{ fontSize: 12.5 }}>From <input className="acq-input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: 'auto' }} /></label>
          <label className="acq-faint" style={{ fontSize: 12.5 }}>To <input className="acq-input" type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: 'auto' }} /></label>
        </FilterBar>
        <Err msg={error} />
        {!data && !error ? <Skeleton h={120} /> : data && data.conversations.length === 0 ? <EmptyState title="No conversations yet" body="They appear here as your receptionist chats with visitors. If you already have chats, use Import existing chats." /> : data && (
          <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt" style={{ minWidth: 720 }}><thead><tr><th>Customer</th><th>Last message</th><th>Channel</th><th>State</th><th>Assigned</th><th>When</th></tr></thead>
            <tbody>{data.conversations.map((c) => (
              <tr key={c.id}>
                <td data-primary><Link href={`/crm/conversations/${c.id}`} style={{ fontWeight: 600 }}>{c.visitorLabel || 'Anonymous visitor'}</Link><div className="acq-faint" style={{ fontSize: 12.5 }}>{c.agentName} · {c.messageCount} messages</div></td>
                <td data-wide style={{ maxWidth: 320 }}>{c.waiting && <Pill tone="acq-pill-red">Waiting for you</Pill>} {c.preview}</td>
                <td data-label="Channel">{CH[c.channel] ?? c.channel}</td><td data-label="State">{state(c)}</td><td data-label="Assigned">{name(c.assigneeId)}</td><td data-label="When">{when(c.lastMessageAt)}</td>
              </tr>))}</tbody></table></div>
        )}
      </Card>
    </>
  );
}
