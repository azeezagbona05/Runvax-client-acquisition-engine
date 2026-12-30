'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useSession } from 'next-auth/react';
import { api, type Member } from '@/components/crm/api';
import { Err } from '@/components/crm/parts';
import { Card } from '@/components/acq/ui';

export interface Suggestion { key: string; title: string; reason: string; href: string }

/** What to do next for this customer, and the record that says so. Nothing is done until someone accepts it. */
export default function Suggestions({ rows, contactId, members, name, done }: { rows: Suggestion[]; contactId: string; members: Member[]; name: (id: string) => string; done: () => void }) {
  const { data: session } = useSession();
  const me = (session?.user as { id?: string } | undefined)?.id;
  const [err, setErr] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [to, setTo] = useState<Record<string, string>>({});
  const decide = async (key: string, decision: 'accept' | 'dismiss') => {
    setBusy(true);
    const r = await api(`/api/crm-core/contacts/${contactId}/suggestions`, { method: 'POST', body: { key, decision, assigneeId: to[key] || undefined } });
    setBusy(false); setErr(r.ok ? '' : r.error); setMsg(r.ok && decision === 'accept' ? 'Added to the tasks, due tomorrow.' : '');
    done();
  };
  if (rows.length === 0 && !msg && !err) return null;
  return (
    <Card title="Suggested next steps">
      <Err msg={err} />{msg && <div role="status" className="crm-ok">{msg}</div>}
      <ul className="crm-list">{rows.map((s) => (
        <li key={s.key} style={{ padding: '10px 0', borderTop: '1px solid var(--line-soft)' }}>
          <Link href={s.href} style={{ fontWeight: 600, textDecoration: 'underline' }}>{s.title}</Link>
          <div className="acq-sub" style={{ fontSize: 13 }}>{s.reason}</div>
          {members.length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            <button type="button" className="acq-btn acq-btn-sm acq-btn-primary" disabled={busy} onClick={() => void decide(s.key, 'accept')}>Add as task</button>
            <select className="acq-input" aria-label={`Who does it: ${s.title}`} value={to[s.key] ?? ''} onChange={(e) => setTo({ ...to, [s.key]: e.target.value })} style={{ width: 'auto', height: 32, padding: '0 8px', fontSize: 12.5 }}><option value="">For me</option>{members.filter((m) => m.role !== 'viewer' && m.userId !== me).map((m) => <option key={m.userId} value={m.userId}>For {name(m.userId)}</option>)}</select>
            <button type="button" className="acq-btn acq-btn-sm" disabled={busy} onClick={() => void decide(s.key, 'dismiss')}>Dismiss</button>
          </div>}
        </li>))}</ul>
    </Card>
  );
}
