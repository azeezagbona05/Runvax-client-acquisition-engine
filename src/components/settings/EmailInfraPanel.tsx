'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useOrg } from '@/context/OrgContext';
import { alertBox, btn, card, input, note, primary } from './ui';

interface Item { id: string; purpose: string; title: string; record: { type: string; name: string; value: string; priority?: number } | null; needs?: string; note: string }
interface Check { id: string; state: 'ok' | 'missing' | 'problem'; message: string }
const api = '/api/client-acquisition/domains';
const COLOR = { ok: '#15803d', missing: '#b45309', problem: '#b91c1c' } as const;
const call = async (url: string, method: string, body?: unknown) => {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  return { status: r.status, data: (await r.json().catch(() => ({}))) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

export default function EmailInfraPanel() {
  const { version } = useOrg();
  const [domains, setDomains] = useState<Array<{ id: string; name: string }> | null>(null);
  const [id, setId] = useState('');
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const [mailbox, setMailbox] = useState<'none' | 'google' | 'microsoft'>('none');
  const [senders, setSenders] = useState<string[]>([]);
  const [custom, setCustom] = useState('');
  const [spf, setSpf] = useState<'~all' | '-all'>('~all');
  const [dmarc, setDmarc] = useState<'off' | 'none' | 'quarantine' | 'reject'>('none');
  const [rua, setRua] = useState('');
  const [gTok, setGTok] = useState(''); const [mTok, setMTok] = useState('');
  const [dk, setDk] = useState({ selector: '', type: 'TXT', value: '' });
  const [items, setItems] = useState<Item[] | null>(null); const [warnings, setWarnings] = useState<string[]>([]);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { (async () => { setDomains(null); setId(''); setItems(null); setChecks(null); const r = await call(api, 'GET'); if (r.status === 403) { setErr('Only owners and admins can manage email infrastructure for this organization.'); return; } setErr(''); setDomains(r.data.domains ?? []); })(); }, [version]);
  const loadChecks = useCallback(async (d: string) => { const r = await call(`${api}/${d}/email`, 'GET'); setChecks(r.status === 200 ? r.data.checks : null); }, []);
  useEffect(() => { setItems(null); setMsg(''); if (id) void loadChecks(id); else setChecks(null); }, [id, loadChecks]);

  const setup = () => ({
    mailbox, spfPolicy: spf,
    senders: [...senders, ...(custom.trim() ? [{ include: custom.trim() }] : [])],
    ...(dmarc !== 'off' ? { dmarc: { policy: dmarc, ...(rua.trim() ? { rua: rua.trim() } : {}) } } : {}),
    verification: { ...(gTok.trim() ? { google: gTok.trim() } : {}), ...(mTok.trim() ? { microsoft: mTok.trim() } : {}) },
    dkim: dk.selector.trim() ? [{ selector: dk.selector.trim(), type: dk.type, ...(dk.value.trim() ? { value: dk.value.trim() } : {}) }] : [],
  });
  const go = async (apply: boolean) => {
    setBusy(true); setErr(''); setMsg('');
    const r = await call(`${api}/${id}/email`, 'POST', { setup: setup(), apply }); setBusy(false);
    if (r.status >= 400) { setErr((r.data.errors as string[] | undefined)?.join(' ') || r.data.error || 'Something went wrong.'); return; }
    setItems(r.data.items); setWarnings(r.data.warnings ?? []);
    if (apply) { setMsg(`Added ${r.data.applied.length} record(s) to this domain's list${r.data.skipped.length ? `; ${r.data.skipped.length} skipped (already there, or waiting for a value from your provider)` : ''}. Now add them at your DNS host, then check them on the Domains page.`); void loadChecks(id); }
  };
  const toggle = (k: string) => setSenders((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));

  if (err && !domains) return <div role="alert" style={alertBox('err')}>{err}</div>;
  return (
    <div>
      <div style={alertBox('info')}>
        <strong>Four different things, often confused.</strong> <em>Mailbox hosting</em> (Google Workspace, Microsoft 365: where inboxes live, paid by you to them). <em>Sending services</em> (what actually sends your mail). <em>DNS</em> (where the records below are published; at your registrar or DNS host). <em>Provider configuration</em> (DKIM keys and ownership tokens only your provider can issue). Owning a domain does not create a mailbox. This page prepares the DNS records; it cannot change DNS at your host, and it does not change which address RUNVAX campaigns send from (that stays in <Link href="/client-acquisition/integrations" style={{ color: '#6d28d9' }}>Integrations</Link>).
      </div>
      {err && <div role="alert" style={alertBox('err')}>{err}</div>}
      {msg && <div role="status" style={alertBox('info')}>{msg}</div>}

      {domains && !domains.length && <div style={card}><p style={note}>Add a domain first on <Link href="/settings/domains" style={{ color: '#6d28d9' }}>Domains &amp; DNS</Link>.</p></div>}
      {!!domains?.length && (
        <div style={card}>
          <label style={{ fontSize: 13 }}>Domain<select value={id} onChange={(e) => setId(e.target.value)} style={input}><option value="">Choose a domain…</option>{domains.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        </div>
      )}

      {id && checks && (
        <div style={card}>
          <strong style={{ fontSize: 14 }}>What the records we hold say</strong>
          {checks.map((c) => <div key={c.id} style={{ fontSize: 13, padding: '4px 0' }}><strong style={{ textTransform: 'uppercase', fontSize: 11, color: COLOR[c.state], marginRight: 8 }}>{c.id} · {c.state}</strong>{c.message}</div>)}
          <p style={{ ...note, fontSize: 12 }}>This reads the records on your list. It is not a delivery test, and it is only as current as your last check on the Domains page.</p>
        </div>
      )}

      {id && (
        <div style={card}>
          <strong style={{ fontSize: 14 }}>Prepare email records</strong>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, margin: '12px 0' }}>
            <label style={{ fontSize: 13 }}>Where do inboxes live?<select value={mailbox} onChange={(e) => setMailbox(e.target.value as typeof mailbox)} style={input}><option value="none">Not on this domain / elsewhere</option><option value="google">Google Workspace</option><option value="microsoft">Microsoft 365</option></select></label>
            <label style={{ fontSize: 13 }}>SPF policy<select value={spf} onChange={(e) => setSpf(e.target.value as typeof spf)} style={input}><option value="~all">~all (soft fail, recommended to start)</option><option value="-all">-all (strict)</option></select></label>
            <label style={{ fontSize: 13 }}>DMARC<select value={dmarc} onChange={(e) => setDmarc(e.target.value as typeof dmarc)} style={input}><option value="off">Don&apos;t add</option><option value="none">Monitor only (p=none)</option><option value="quarantine">Quarantine failures</option><option value="reject">Reject failures</option></select></label>
            {dmarc !== 'off' && <label style={{ fontSize: 13 }}>Send DMARC reports to<input value={rua} onChange={(e) => setRua(e.target.value)} placeholder="dmarc@yourdomain.com" style={input} /></label>}
          </div>
          <fieldset style={{ border: 0, padding: 0, margin: '0 0 12px', fontSize: 13 }}>
            <legend style={{ fontWeight: 600, marginBottom: 4 }}>Who may send mail as this domain?</legend>
            <label style={{ marginRight: 16 }}><input type="checkbox" checked={senders.includes('google')} onChange={() => toggle('google')} /> Google Workspace</label>
            <label style={{ marginRight: 16 }}><input type="checkbox" checked={senders.includes('microsoft')} onChange={() => toggle('microsoft')} /> Microsoft 365</label>
            <label>Another service (its SPF include): <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="mail.sender.net" style={{ ...input, display: 'inline-block', width: 220 }} /></label>
          </fieldset>
          <details style={{ marginBottom: 12, fontSize: 13 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Values from your provider (optional)</summary>
            <p style={note}>RUNVAX never invents these. Paste them exactly as your provider shows them.</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <label>Google verification TXT<input value={gTok} onChange={(e) => setGTok(e.target.value)} placeholder="google-site-verification=…" style={input} /></label>
              <label>Microsoft verification TXT<input value={mTok} onChange={(e) => setMTok(e.target.value)} placeholder="MS=ms12345678" style={input} /></label>
              <label>DKIM selector<input value={dk.selector} onChange={(e) => setDk({ ...dk, selector: e.target.value })} placeholder="google" style={input} /></label>
              <label>DKIM record type<select value={dk.type} onChange={(e) => setDk({ ...dk, type: e.target.value })} style={input}><option>TXT</option><option>CNAME</option></select></label>
              <label style={{ gridColumn: '1 / -1' }}>DKIM value<input value={dk.value} onChange={(e) => setDk({ ...dk, value: e.target.value })} placeholder="v=DKIM1; k=rsa; p=…  (or the CNAME target)" style={input} /></label>
            </div>
          </details>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={btn} disabled={busy} onClick={() => go(false)}>Preview records</button>
            <button type="button" style={primary} disabled={busy || !items} onClick={() => go(true)} title={items ? '' : 'Preview first'}>Add ready records to this domain</button>
          </div>
        </div>
      )}

      {items && (
        <div style={card}>
          <strong style={{ fontSize: 14 }}>Preview</strong>
          {warnings.map((w) => <div key={w} style={{ fontSize: 12.5, color: '#92400e', margin: '4px 0' }}>⚠ {w}</div>)}
          {items.map((it) => (
            <div key={it.id} style={{ borderTop: '1px solid #f3f4f6', padding: '10px 0' }}>
              <strong style={{ fontSize: 13 }}>{it.title}</strong>
              {it.record ? <div style={{ fontSize: 12.5, marginTop: 4, wordBreak: 'break-all' }}><code>{it.record.type} {it.record.name} {it.record.priority !== undefined && `${it.record.priority} `}{it.record.value}</code></div>
                : <div style={{ fontSize: 12.5, marginTop: 4, color: '#b45309' }}>Waiting for you: {it.needs}</div>}
              <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>{it.note}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
