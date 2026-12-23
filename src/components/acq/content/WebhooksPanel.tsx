'use client';

import { useState } from 'react';
import { Card, EmptyState, Pill, Skeleton } from '../ui';
import { NODE_VERIFY } from '@/lib/content/docSnippets';
import { CopyButton, Field, Msg, api, useAction, useApi, useCan, when } from './shared';

interface Hook { id: string; url: string; events: string[]; status: string; disabledReason: string | null; failureStreak: number; lastDeliveryAt: string | null; lastStatus: number | null; rotating: boolean }
interface Delivery { id: string; type: string; status: string; attempts: number; nextAttemptAt: string | null; responseStatus: number | null; error: string | null; durationMs: number | null; createdAt: string }
const base = '/api/client-acquisition/content/webhooks';
const EVENT_LABEL: Record<string, string> = { 'post.published': 'An article goes live', 'post.updated': 'A live article is edited', 'post.unpublished': 'An article is taken down' };
const HOOK_TONE: Record<string, string> = { active: 'acq-pill-green', paused: 'acq-pill-amber', disabled: 'acq-pill-red' };
const DEL_LABEL: Record<string, string> = { delivered: 'Delivered', pending: 'Will retry', dead: 'Gave up' };
const DEL_TONE: Record<string, string> = { delivered: 'acq-pill-green', pending: 'acq-pill-amber', dead: 'acq-pill-red' };

export default function WebhooksPanel() {
  const { data, error, reload } = useApi<{ webhooks: Hook[]; events: string[] }>(base); const can = useCan(); const act = useAction();
  const [url, setUrl] = useState(''); const [events, setEvents] = useState<string[]>([]); const [secret, setSecret] = useState<{ id: string; value: string } | null>(null); const [logFor, setLogFor] = useState<string | null>(null);
  const manage = can('content.keys');
  const add = () => act.run('add', async () => { const r = await api<{ webhook: Hook; secret: string }>(base, 'POST', { url, events }); setSecret({ id: r.webhook.id, value: r.secret }); setUrl(''); setEvents([]); await reload(); return 'Webhook added. Copy the signing secret now.'; });
  const patch = (h: Hook, body: unknown, msg?: string) => act.run(h.id, async () => { await api(`${base}/${h.id}`, 'PATCH', body); await reload(); return msg; });
  const del = (h: Hook) => { if (!window.confirm('Delete this webhook and its history?')) return; void act.run(h.id, async () => { await api(`${base}/${h.id}`, 'DELETE'); await reload(); }); };
  const rotate = (h: Hook) => { if (!window.confirm('Make a new signing secret? The old one keeps working for 24 hours.')) return; void act.run(h.id, async () => { const r = await api<{ secret: string }>(`${base}/${h.id}/rotate`, 'POST'); setSecret({ id: h.id, value: r.secret }); await reload(); return 'New secret made. Copy it now.'; }); };
  const test = (h: Hook) => act.run(h.id, async () => { const r = await api<{ delivery: Delivery }>(`${base}/${h.id}/test`, 'POST'); await reload(); if (r.delivery.status !== 'delivered') throw new Error(`The test message was not accepted: ${r.delivery.error ?? 'no answer'}`); return `Your server accepted the test message (${r.delivery.responseStatus}).`; });
  return (
    <Card title="Webhooks">
      <p className="acq-sub" style={{ fontSize: 13.5, marginBottom: 12 }}>RUNVAX can tell your server when an article goes live, changes or comes down, so your website can refresh at once. The message holds only the article’s address and title; your server then reads the article with its API key. Every message is signed so you can check it came from RUNVAX.</p>
      <Msg error={act.error} ok={act.ok} onClose={act.clear} />
      {secret && (
        <div className="acq-warn" style={{ margin: '10px 0', display: 'grid', gap: 8 }}>
          <b>Signing secret (shown once)</b><code style={{ wordBreak: 'break-all', fontSize: 13 }}>{secret.value}</code>
          <div style={{ display: 'flex', gap: 8 }}><CopyButton text={secret.value} /><button type="button" className="acq-btn acq-btn-sm" onClick={() => setSecret(null)}>I have saved it</button></div>
        </div>)}
      {error ? <EmptyState title="Couldn’t load webhooks" body={error} /> : !data ? <Skeleton h={60} /> : (
        <>
          {!data.webhooks.length && <p className="acq-faint" style={{ fontSize: 13, margin: '8px 0' }}>No webhooks yet.</p>}
          {data.webhooks.map((h) => (
            <div key={h.id} style={{ borderTop: '1px solid var(--line)', padding: '12px 0', display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><b style={{ fontSize: 14, wordBreak: 'break-all' }}>{h.url}</b><Pill label={h.status === 'active' ? 'On' : h.status === 'paused' ? 'Paused' : 'Switched off'} tone={HOOK_TONE[h.status]} />{h.rotating && <Pill label="Rotating secret" tone="acq-pill-blue" />}</div>
              <div className="acq-faint" style={{ fontSize: 12.5 }}>{h.events.length ? h.events.map((e) => EVENT_LABEL[e] ?? e).join(' · ') : 'Every event'} · Last message {h.lastDeliveryAt ? `${when(h.lastDeliveryAt)} (${h.lastStatus ?? 'no answer'})` : 'none yet'}</div>
              {h.status === 'disabled' && <div className="acq-warn">{h.disabledReason} Fix your endpoint, then turn it back on.</div>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="acq-btn acq-btn-sm" onClick={() => setLogFor(logFor === h.id ? null : h.id)}>{logFor === h.id ? 'Hide history' : 'History'}</button>
                {manage && <>
                  <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy || h.status !== 'active'} onClick={() => void test(h)}>{act.busy === h.id ? 'Working…' : 'Send test'}</button>
                  {h.status === 'active' ? <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => void patch(h, { status: 'paused' })}>Pause</button> : <button type="button" className="acq-btn acq-btn-sm acq-btn-green" disabled={!!act.busy} onClick={() => void patch(h, { status: 'active' })}>Turn on</button>}
                  <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => rotate(h)}>New secret</button>
                  <button type="button" className="acq-btn acq-btn-sm acq-btn-danger" disabled={!!act.busy} onClick={() => del(h)}>Delete</button></>}
              </div>
              {logFor === h.id && <History id={h.id} manage={manage} />}
            </div>))}
          {manage ? (
            <form style={{ borderTop: '1px solid var(--line)', paddingTop: 14, display: 'grid', gap: 10 }} onSubmit={(e) => { e.preventDefault(); void add(); }}>
              <Field id="wh-url" label="Address to notify" hint="Must start with https:// and be reachable from the internet."><input id="wh-url" className="acq-input" placeholder="https://yoursite.com/api/runvax-webhook" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
              <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>Tell me when (leave all unticked for every event)</legend>
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>{data.events.map((e) => <label key={e} style={{ fontSize: 13.5, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={events.includes(e)} onChange={(ev) => setEvents(ev.target.checked ? [...events, e] : events.filter((x) => x !== e))} />{EVENT_LABEL[e] ?? e}</label>)}</div></fieldset>
              <div><button type="submit" className="acq-btn acq-btn-primary" disabled={!!act.busy || !url.trim()}>{act.busy === 'add' ? 'Adding…' : 'Add webhook'}</button></div>
            </form>) : <p className="acq-faint" style={{ fontSize: 12.5 }}>Only organization admins and owners can add or change webhooks.</p>}
          <details style={{ marginTop: 14 }}><summary className="acq-link" style={{ cursor: 'pointer', fontSize: 13.5 }}>How your server checks a message</summary>
            <pre style={{ background: '#f8fafc', border: '1px solid var(--line)', borderRadius: 10, padding: 12, fontSize: 12, overflowX: 'auto', marginTop: 8 }}>{`// Node.js. Use the raw request body, exactly as received.
${NODE_VERIFY}
// Ignore a message whose x-runvax-event-id you have already handled, and answer 200 quickly.`}</pre></details>
        </>)}
    </Card>
  );
}

function History({ id, manage }: { id: string; manage: boolean }) {
  const { data, error, reload } = useApi<{ deliveries: Delivery[] }>(`${base}/${id}/deliveries`); const act = useAction();
  const retry = (d: Delivery) => act.run(d.id, async () => { await api(`${base}/${id}/deliveries/${d.id}/retry`, 'POST'); await reload(); return 'Sent again.'; });
  if (error) return <p className="acq-faint">{error}</p>; if (!data) return <Skeleton h={50} />;
  return (
    <div style={{ display: 'grid', gap: 6 }}><Msg error={act.error} ok={act.ok} onClose={act.clear} />
      {!data.deliveries.length ? <p className="acq-faint" style={{ fontSize: 13 }}>Nothing sent yet.</p> : (
        <table className="acq-table"><thead><tr><th>When</th><th>Event</th><th>Result</th><th>Details</th><th /></tr></thead><tbody>{data.deliveries.map((d) => (
          <tr key={d.id}><td className="acq-faint" style={{ fontSize: 12.5 }}>{when(d.createdAt)}</td><td style={{ fontSize: 12.5 }}>{d.type}</td><td><Pill label={DEL_LABEL[d.status] ?? d.status} tone={DEL_TONE[d.status]} /></td>
            <td style={{ fontSize: 12.5 }}>{d.status === 'delivered' ? `Answered ${d.responseStatus} in ${d.durationMs ?? 0} ms` : `${d.error ?? ''}${d.nextAttemptAt ? ` Next try ${when(d.nextAttemptAt)} (attempt ${d.attempts}).` : ''}`}</td>
            <td>{manage && d.status === 'dead' && <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => void retry(d)}>Send again</button>}</td></tr>))}</tbody></table>)}
    </div>
  );
}
