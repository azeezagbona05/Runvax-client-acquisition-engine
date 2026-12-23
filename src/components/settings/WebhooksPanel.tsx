'use client';

import { useCallback, useEffect, useState } from 'react';
import { useOrg } from '@/context/OrgContext';
import { alertBox, btn, card, danger, input, note, primary, when } from './ui';

interface Hook { id: string; url: string; events: string[]; status: string; disabledReason: string | null; failureStreak: number; lastDeliveryAt: string | null; lastStatus: number | null; rotating: boolean; createdAt: string }
interface Delivery { id: string; type: string; postId: string | null; status: string; attempts: number; nextAttemptAt: string | null; lastAttemptAt: string | null; responseStatus: number | null; error: string | null; durationMs: number | null; createdAt: string; deliveredAt: string | null }

const api = '/api/client-acquisition/content/webhooks';
const EVENT_TEXT: Record<string, string> = { 'post.published': 'An article goes live', 'post.updated': 'A live article is changed', 'post.unpublished': 'An article is taken offline' };
const DELIVERY_COLOR: Record<string, string> = { delivered: '#15803d', pending: '#b45309', dead: '#b91c1c' };
const call = async (url: string, method: string, body?: unknown) => {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  return { status: r.status, data: (await r.json().catch(() => ({}))) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const VERIFY = `// Node. Use the RAW request body, before any JSON parsing.
import crypto from 'node:crypto';
function verify(rawBody, header, secret) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const v1 = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false; // reject old messages
  const expected = crypto.createHmac('sha256', secret).update(parts.t + '.' + rawBody).digest('hex');
  return v1.some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
}`;

export default function WebhooksPanel() {
  const { active, version } = useOrg();
  const [hooks, setHooks] = useState<Hook[] | null>(null);
  const [events, setEvents] = useState<string[]>([]);
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const [url, setUrl] = useState(''); const [picked, setPicked] = useState<string[]>([]);
  const [secret, setSecret] = useState<{ value: string; what: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [log, setLog] = useState<Delivery[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await call(api, 'GET');
    if (r.status === 403 || r.status === 404) { setHooks(null); setErr('Only owners and admins can manage webhooks for this organization.'); return; }
    setErr(''); setHooks(r.data.webhooks ?? []); setEvents(r.data.events ?? []); setPicked((p) => (p.length ? p : r.data.events ?? []));
  }, []);
  const loadLog = useCallback(async (id: string) => { const r = await call(`${api}/${id}/deliveries`, 'GET'); setLog(r.status === 200 ? r.data.deliveries : []); }, []);
  // Switching organization drops everything loaded for the previous one, including any secret on screen.
  useEffect(() => { setSecret(null); setHooks(null); setOpen(null); setMsg(''); void load(); }, [load, version]);
  useEffect(() => { if (open) void loadLog(open); else setLog([]); }, [open, loadLog]);

  const act = async (fn: () => Promise<{ status: number; data: Record<string, any> }>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    setBusy(true); setErr(''); setMsg(''); const r = await fn(); setBusy(false);
    if (r.status >= 400) { setErr(r.data.error || 'Something went wrong.'); return null; }
    return r.data;
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const d = await act(() => call(api, 'POST', { url, events: picked }));
    if (d) { setSecret({ value: d.secret, what: d.webhook.url }); setCopied(false); setUrl(''); await load(); }
  };
  const rotate = async (h: Hook) => {
    if (!window.confirm('Rotate the signing secret? The old one keeps working for 24 hours so you can switch without missing messages.')) return;
    const d = await act(() => call(`${api}/${h.id}/rotate`, 'POST')); if (d) { setSecret({ value: d.secret, what: h.url }); setCopied(false); await load(); }
  };
  const test = async (h: Hook) => {
    const d = await act(() => call(`${api}/${h.id}/test`, 'POST'));
    if (d) { const x = d.delivery as Delivery; setMsg(x.status === 'delivered' ? `Your server answered ${x.responseStatus}. Test delivered.` : `Test not delivered: ${x.error ?? `your server answered ${x.responseStatus ?? 'nothing'}`}. It will be retried automatically.`); await load(); if (open === h.id) await loadLog(h.id); }
  };
  const toggle = async (h: Hook) => { await act(() => call(`${api}/${h.id}`, 'PATCH', { status: h.status === 'active' ? 'paused' : 'active' })); await load(); };
  const remove = async (h: Hook) => { if (!window.confirm(`Delete the webhook for ${h.url}? Messages not yet delivered are lost. This cannot be undone.`)) return; await act(() => call(`${api}/${h.id}`, 'DELETE')); if (open === h.id) setOpen(null); await load(); };
  const retry = async (h: Hook, d: Delivery) => { const r = await act(() => call(`${api}/${h.id}/deliveries/${d.id}/retry`, 'POST')); if (r) { setMsg('Sent again with the same event id.'); await loadLog(h.id); await load(); } };
  const copy = async () => { if (secret) { await navigator.clipboard.writeText(secret.value).catch(() => undefined); setCopied(true); } };
  const tog = (e: string) => setPicked((p) => (p.includes(e) ? p.filter((x) => x !== e) : [...p, e]));

  if (!hooks && err) return <div role="alert" style={alertBox('err')}>{err}</div>;
  return (
    <div>
      <div style={alertBox('info')}>
        RUNVAX sends a short signed message to your server when a published article goes live, changes, or is taken offline, so your site can refresh. The message carries ids, the slug, the title and times only, <strong>never article text or drafts</strong>: fetch the article with an <a href="/settings/api-keys" style={{ color: '#6d28d9' }}>API key</a>. Only these three events exist today; lead and appointment events are not available yet.
      </div>
      {err && <div role="alert" style={alertBox('err')}>{err}</div>}
      {msg && <div role="status" style={alertBox('info')}>{msg}</div>}

      {secret && (
        <div style={{ ...card, borderColor: '#a78bfa', background: '#f5f3ff' }}>
          <strong style={{ fontSize: 14 }}>Copy the signing secret for {secret.what} now.</strong>
          <p style={note}>It cannot be shown again. Your server uses it to confirm a message really came from RUNVAX.</p>
          <code style={{ display: 'block', padding: 10, background: '#fff', border: '1px solid #ddd6fe', borderRadius: 8, fontSize: 12, wordBreak: 'break-all' }}>{secret.value}</code>
          <div style={{ marginTop: 10, display: 'flex', gap: 8 }}><button type="button" style={primary} onClick={copy}>{copied ? 'Copied' : 'Copy secret'}</button><button type="button" style={btn} onClick={() => setSecret(null)}>I have saved it</button></div>
        </div>
      )}

      {hooks && (
        <>
          <form onSubmit={create} style={card}>
            <strong style={{ fontSize: 14 }}>Add a webhook endpoint</strong>
            <label style={{ fontSize: 13, display: 'block', margin: '10px 0' }}>HTTPS URL on your server<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://yourdomain.com/hooks/runvax" style={input} /></label>
            <fieldset style={{ border: 0, padding: 0, margin: '0 0 12px' }}>
              <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Send me a message when…</legend>
              {events.map((e) => <label key={e} style={{ display: 'flex', gap: 8, fontSize: 13, padding: '2px 0' }}><input type="checkbox" checked={picked.includes(e)} onChange={() => tog(e)} /><span>{EVENT_TEXT[e] ?? e} <code style={{ color: '#6b7280' }}>{e}</code></span></label>)}
            </fieldset>
            <button type="submit" style={primary} disabled={busy || !url.trim() || !picked.length}>Add webhook</button>
            <span style={{ fontSize: 12, color: '#6b7280', marginLeft: 12 }}>For {active?.name ?? 'this organization'} only. Public HTTPS addresses only.</span>
          </form>

          <div style={card}>
            <strong style={{ fontSize: 14 }}>Your webhooks</strong>
            {!hooks.length && <p style={note}>None yet.</p>}
            {hooks.map((h) => (
              <div key={h.id} style={{ borderTop: '1px solid #f3f4f6', padding: '12px 0' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13, wordBreak: 'break-all' }}>{h.url}</strong>
                  <span style={{ fontSize: 11, border: '1px solid #e5e7eb', borderRadius: 999, padding: '0 8px', color: h.status === 'active' ? '#15803d' : '#b45309' }}>{h.status === 'active' ? 'Active' : h.status === 'paused' ? 'Paused' : 'Switched off'}</span>
                  {h.rotating && <span style={{ fontSize: 11, color: '#6b7280' }}>old secret still valid for a day</span>}
                </div>
                <div style={{ fontSize: 12, color: '#6b7280', marginTop: 4 }}>{h.events.join(', ') || 'No events'} · Last delivery {when(h.lastDeliveryAt)}{h.lastStatus ? ` (answered ${h.lastStatus})` : ''}{h.failureStreak ? ` · ${h.failureStreak} failures in a row` : ''}</div>
                {h.disabledReason && <div style={{ fontSize: 12, color: '#b91c1c', marginTop: 2 }}>{h.disabledReason}</div>}
                <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" style={btn} disabled={busy} onClick={() => test(h)}>Send test</button>
                  <button type="button" style={btn} disabled={busy} onClick={() => toggle(h)}>{h.status === 'active' ? 'Pause' : 'Turn on'}</button>
                  <button type="button" style={btn} disabled={busy} onClick={() => rotate(h)}>Rotate secret</button>
                  <button type="button" style={btn} onClick={() => setOpen(open === h.id ? null : h.id)}>{open === h.id ? 'Hide' : 'Deliveries'}</button>
                  <button type="button" style={danger} disabled={busy} onClick={() => remove(h)}>Delete</button>
                </div>
                {open === h.id && (
                  <div style={{ marginTop: 10, background: '#f9fafb', borderRadius: 8, padding: 10 }}>
                    {!log.length && <p style={{ ...note, margin: 0 }}>No messages yet.</p>}
                    {log.map((d) => (
                      <div key={d.id} style={{ fontSize: 12, padding: '4px 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <strong style={{ color: DELIVERY_COLOR[d.status] }}>{d.status === 'dead' ? 'gave up' : d.status}</strong>
                        <code>{d.type}</code><span style={{ color: '#6b7280' }}>{when(d.createdAt)} · {d.attempts} attempt(s){d.responseStatus ? ` · answered ${d.responseStatus}` : ''}{d.durationMs ? ` · ${d.durationMs} ms` : ''}{d.nextAttemptAt ? ` · next try ${when(d.nextAttemptAt)}` : ''}</span>
                        {d.error && <span style={{ color: '#b91c1c' }}>{d.error}</span>}
                        {d.status === 'dead' && h.status === 'active' && <button type="button" style={{ ...btn, padding: '2px 8px', fontSize: 12 }} onClick={() => retry(h, d)}>Retry</button>}
                      </div>
                    ))}
                    <p style={{ ...note, fontSize: 11.5 }}>Failed messages are retried automatically with growing delays; after repeated failures they give up and can be retried here. Twenty failures in a row switch the webhook off. Your server&apos;s reply body is never stored. Use the event id (<code>X-RUNVAX-Event-Id</code>) to ignore repeats.</p>
                  </div>
                )}
              </div>
            ))}
          </div>

          <details style={card}>
            <summary style={{ cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>How to verify a message</summary>
            <p style={note}>Each request has a <code>X-RUNVAX-Signature</code> header like <code>t=1700000000,v1=…</code>. The signature is HMAC-SHA256 of <code>t + &quot;.&quot; + raw body</code> using your signing secret. During the day after a rotation there are two <code>v1</code> values; accept either.</p>
            <pre style={{ background: '#0f172a', color: '#e2e8f0', padding: 12, borderRadius: 8, fontSize: 12, overflowX: 'auto' }}>{VERIFY}</pre>
          </details>
        </>
      )}
    </div>
  );
}
