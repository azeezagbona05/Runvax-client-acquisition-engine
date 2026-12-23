'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import { Card, EmptyState, Pill } from '@/components/acq/ui';
import { runEmbeddedSignup, type Api, type FbSdk } from '@/lib/whatsapp/signupClient';

interface Phone { coexistence: boolean; id: string; phoneNumberId: string; displayPhone: string | null; verifiedName: string | null; qualityRating: string | null; messagingTier: string | null; metaStatus: string | null; lastSyncAt: string | null }
interface Conn { id: string; wabaId: string; wabaName: string | null; status: string; businessVerification: string | null; connectedAt: string; lastSyncAt: string | null; lastWebhookAt: string | null; lastErrorAt: string | null; lastErrorCode: string | null; phones: Phone[] }

interface Dep { id: string; name: string; status: string; phoneRowId: string; agentId: string | null; agentName: string | null; lastMessageAt: string | null; lastErrorCode: string | null }
interface Tpl { id: string; connectionId: string; name: string; language: string; category: string | null; status: string; rejectedReason: string | null; sendable: boolean; notSendableReason: string | null; body: string; syncedAt: string }
const TPL_TONE: Record<string, string> = { APPROVED: 'acq-pill-green', PENDING: 'acq-pill-amber', IN_APPEAL: 'acq-pill-amber', REJECTED: 'acq-pill-red', DISABLED: 'acq-pill-red', PAUSED: 'acq-pill-amber', FLAGGED: 'acq-pill-amber' };
interface Agent { id: string; name: string; status: string }
const DEP_TONE: Record<string, string> = { active: 'acq-pill-green', paused: 'acq-pill-amber', draft: 'acq-pill-gray' };
const TONE: Record<string, string> = { connected: 'acq-pill-green', pending: 'acq-pill-amber', requires_action: 'acq-pill-amber', reauth_required: 'acq-pill-red', failed: 'acq-pill-red', disconnected: 'acq-pill-gray' };
const LABEL: Record<string, string> = { connected: 'Connected', pending: 'Pending', requires_action: 'Needs action', reauth_required: 'Authorize again', failed: 'Failed', disconnected: 'Disconnected' };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Never');
function problem(code: string | null): string | null {
  if (!code) return null;
  if (code === 'token_invalid') return 'Meta rejected the saved authorization. Press Reconnect and sign in with Meta again.';
  if (code.startsWith('offboarded')) return 'Meta says this account was disconnected from RUNVAX (the business removed it, or stopped using the WhatsApp Business app). Press Reconnect to continue.';
  if (code.startsWith('register_')) return 'Meta would not register the number for sending. Check the number in WhatsApp Manager, then press Reconnect.';
  return `Meta reported an error (${code.replace(/^meta_/, '')}) during the last check. Press Sync to check again.`;
}

async function call(path: string, method = 'GET', body?: unknown): Promise<Api> {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  return { ok: res.ok, status: res.status, json: await res.json().catch(() => ({})) };
}

/** Loads Meta's JavaScript SDK once and initialises it with the app id and Graph version the server gave us. */
declare global { interface Window { FB?: FbSdk & { init: (o: Record<string, unknown>) => void }; fbAsyncInit?: () => void } }
let sdk: Promise<FbSdk> | null = null;
function loadSdk(appId: string, version: string): Promise<FbSdk> {
  if (sdk) return sdk;
  sdk = new Promise<FbSdk>((resolve, reject) => {
    const ready = () => { window.FB!.init({ appId, autoLogAppEvents: true, xfbml: true, version }); resolve(window.FB!); };
    if (window.FB) return ready();
    window.fbAsyncInit = ready;
    const s = document.createElement('script'); s.async = true; s.defer = true; s.crossOrigin = 'anonymous'; s.src = 'https://connect.facebook.net/en_US/sdk.js';
    s.onerror = () => { sdk = null; reject(new Error('sdk')); }; document.head.appendChild(s);
  });
  return sdk;
}

export default function WhatsAppStudio() {
  const [conns, setConns] = useState<Conn[] | null>(null);
  const [ready, setReady] = useState(true); const [missing, setMissing] = useState<string[]>([]);
  const [denied, setDenied] = useState(false);
  const [deps, setDeps] = useState<Dep[]>([]); const [agents, setAgents] = useState<Agent[]>([]);
  const [tpls, setTpls] = useState<Tpl[]>([]);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'warn' | 'bad'; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await call('/api/client-acquisition/whatsapp/connections');
    if (r.status === 403) { setDenied(true); setConns([]); return; }
    setConns(r.json.connections ?? []); setReady(r.json.ready !== false); setMissing(r.json.missing ?? []);
    const tr = await call('/api/client-acquisition/whatsapp/templates'); if (tr.ok) setTpls(tr.json.templates ?? []);
    const d = await call('/api/client-acquisition/whatsapp/deployments'); if (d.ok) { setDeps(d.json.deployments ?? []); setAgents(d.json.agents ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function connect() {
    setBusy('connect'); setNote(null);
    const out = await runEmbeddedSignup({ api: call, loadSdk, listen: (fn) => { const h = (e: MessageEvent) => fn(e.origin, e.data); window.addEventListener('message', h); return () => window.removeEventListener('message', h); } });
    if (out.ok) setNote({ tone: out.warning ? 'warn' : 'ok', text: out.warning ?? (out.reconnected ? 'Reconnected.' : 'WhatsApp connected.') });
    else setNote({ tone: out.reason === 'cancelled' ? 'warn' : 'bad', text: out.message });
    setBusy(null); await load();
  }
  async function act(id: string, what: 'sync' | 'disconnect') {
    setBusy(`${what}:${id}`); setNote(null);
    const r = what === 'sync' ? await call(`/api/client-acquisition/whatsapp/connections/${id}/sync`, 'POST') : await call(`/api/client-acquisition/whatsapp/connections/${id}`, 'DELETE');
    setNote(r.ok ? { tone: 'ok', text: what === 'sync' ? 'Updated from Meta.' : 'Disconnected. Your conversations are kept.' } : { tone: 'bad', text: String(r.json.error ?? 'That did not work.') });
    setBusy(null); await load();
  }

  async function syncTpl(id: string) {
    setBusy(`tpl:${id}`); setNote(null);
    const r = await call(`/api/client-acquisition/whatsapp/connections/${id}/templates/sync`, 'POST');
    setNote(r.ok ? { tone: 'ok', text: `Templates updated from Meta (${r.json.count}).` } : { tone: 'bad', text: String(r.json.error ?? 'Could not read the templates.') });
    setBusy(null); await load();
  }
  async function assign(phoneRowId: string) {
    const agentId = pick[phoneRowId]; if (!agentId) return;
    setBusy(`dep:${phoneRowId}`); setNote(null);
    const made = await call('/api/client-acquisition/whatsapp/deployments', 'POST', { phoneRowId, agentId });
    if (!made.ok) { setNote({ tone: 'bad', text: String(made.json.error ?? 'Could not assign the agent.') }); setBusy(null); return; }
    const on = await call(`/api/client-acquisition/whatsapp/deployments/${made.json.deployment.id}/activate`, 'POST');
    setNote(on.ok ? { tone: 'ok', text: 'The agent now answers messages to this number.' } : { tone: 'bad', text: String(on.json.error ?? 'The agent was assigned but could not be switched on.') });
    setBusy(null); await load();
  }
  async function depAct(id: string, what: 'activate' | 'pause' | 'remove') {
    setBusy(`dep:${id}`); setNote(null);
    const r = what === 'remove' ? await call(`/api/client-acquisition/whatsapp/deployments/${id}`, 'DELETE') : await call(`/api/client-acquisition/whatsapp/deployments/${id}/${what}`, 'POST');
    setNote(r.ok ? { tone: 'ok', text: what === 'activate' ? 'The agent is answering again.' : what === 'pause' ? 'Paused. Messages are saved but not answered by the agent.' : 'Removed. Nobody answers this number now.' } : { tone: 'bad', text: String(r.json.error ?? 'That did not work.') });
    setBusy(null); await load();
  }

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 920 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>WhatsApp</h1>
          <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: 14 }}>Connect your WhatsApp Business account through Meta. You sign in to Meta and choose the account and number; RUNVAX never sees your Meta password.</p>
        </div>
        {!denied && ready && <button className="acq-btn acq-btn-primary" disabled={!!busy} onClick={() => void connect()}>{busy === 'connect' ? <Loader2 size={14} className="animate-spin" /> : null} Connect WhatsApp</button>}
      </div>
      {note && <div role="status" style={{ padding: '10px 14px', borderRadius: 10, fontSize: 14, background: note.tone === 'ok' ? '#ecfdf5' : note.tone === 'warn' ? '#fffbeb' : '#fef2f2', color: note.tone === 'ok' ? '#065f46' : note.tone === 'warn' ? '#92400e' : '#991b1b' }}>{note.text}</div>}
      {denied && <Card><p style={{ margin: 0 }}>Your role can’t see WhatsApp connections. Ask an owner or admin of this workspace.</p></Card>}
      {!denied && !ready && <Card><p style={{ margin: 0, fontWeight: 600 }}>WhatsApp isn’t set up on this server yet.</p><p style={{ margin: '6px 0 0', color: '#64748b', fontSize: 14 }}>The RUNVAX Meta app settings are missing, so connecting is switched off. {missing.length ? `Missing: ${missing.join(', ')}.` : 'Ask the platform administrator.'}</p></Card>}
      {conns === null ? <Card><Loader2 size={16} className="animate-spin" /></Card>
        : !denied && ready && conns.length === 0 ? <EmptyState title="No WhatsApp accounts connected yet" body="Press Connect WhatsApp, sign in to Meta, and choose the business account and phone number to use." />
        : conns.map((c) => (
          <Card key={c.id}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><strong style={{ fontSize: 16 }}>{c.wabaName ?? `Account ${c.wabaId}`}</strong><Pill label={LABEL[c.status] ?? c.status} tone={TONE[c.status]} /></div>
                <div style={{ color: '#64748b', fontSize: 13, marginTop: 2 }}>Account ID {c.wabaId} · Connected {when(c.connectedAt)} · Last checked {when(c.lastSyncAt)} · Last message from Meta {when(c.lastWebhookAt)}{c.businessVerification ? ` · Business verification: ${c.businessVerification.replace(/_/g, ' ')}` : ''}</div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="acq-btn" disabled={!!busy} onClick={() => void act(c.id, 'sync')}>{busy === `sync:${c.id}` ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Sync</button>
                <button className="acq-btn" disabled={!!busy} onClick={() => void connect()}>Reconnect</button>
                <button className="acq-btn" style={{ color: '#b91c1c' }} disabled={!!busy} onClick={() => { if (confirm(`Disconnect ${c.wabaName ?? 'this account'}? RUNVAX stops receiving its messages and forgets its authorization. Conversations are kept.`)) void act(c.id, 'disconnect'); }}><Trash2 size={14} /> Disconnect</button>
              </div>
            </div>
            <details style={{ marginTop: 12 }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>Message templates ({tpls.filter((t) => t.connectionId === c.id).length})</summary>
              <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                <p style={{ margin: 0, color: '#64748b', fontSize: 13 }}>Templates are written and approved in Meta’s WhatsApp Manager. RUNVAX reads them so your team can send an approved one when the 24-hour reply window has closed. Meta may charge for template messages.</p>
                <div><button className="acq-btn" disabled={!!busy} onClick={() => void syncTpl(c.id)}>{busy === `tpl:${c.id}` ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Sync templates</button></div>
                {tpls.filter((t) => t.connectionId === c.id).map((t) => (
                  <div key={t.id} style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: '8px 12px' }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><strong>{t.name}</strong><span style={{ color: '#64748b', fontSize: 13 }}>{t.language}{t.category ? ` · ${t.category.toLowerCase()}` : ''}</span><Pill label={t.status.replace(/_/g, ' ').toLowerCase()} tone={TPL_TONE[t.status] ?? 'acq-pill-gray'} /></div>
                    <div style={{ fontSize: 13, color: '#475569', marginTop: 4, whiteSpace: 'pre-wrap' }}>{t.body || 'No text body.'}</div>
                    {t.rejectedReason && <div style={{ fontSize: 13, color: '#b91c1c', marginTop: 4 }}>Meta’s reason: {t.rejectedReason.replace(/_/g, ' ').toLowerCase()}</div>}
                    {t.status === 'APPROVED' && !t.sendable && <div style={{ fontSize: 13, color: '#92400e', marginTop: 4 }}>Not available to send from RUNVAX yet: {t.notSendableReason}</div>}
                  </div>
                ))}
              </div>
            </details>
            {problem(c.lastErrorCode) && <div style={{ display: 'flex', gap: 8, marginTop: 12, padding: '10px 12px', borderRadius: 10, background: '#fffbeb', color: '#92400e', fontSize: 14 }}><TriangleAlert size={16} style={{ flexShrink: 0, marginTop: 2 }} /><span>{problem(c.lastErrorCode)}</span></div>}
            <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
              {c.phones.map((p) => {
                const dep = deps.find((d) => d.phoneRowId === p.id && d.status !== 'deleted');
                return (
                <div key={p.id} style={{ display: 'grid', gap: 10, padding: '10px 12px', border: '1px solid #e2e8f0', borderRadius: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <div><strong>{p.displayPhone ?? p.phoneNumberId}</strong>{p.coexistence && <span title="Messages typed in the WhatsApp Business app appear in RUNVAX conversations and pause the AI. Earlier chats are not imported." style={{ marginLeft: 8 }}><Pill label="Also used in the WhatsApp Business app" tone="acq-pill-gray" /></span>}<div style={{ color: '#64748b', fontSize: 13 }}>{p.verifiedName ?? 'Name not reported by Meta'} · Number ID {p.phoneNumberId}</div></div>
                  <div style={{ color: '#475569', fontSize: 13, textAlign: 'right' }}>Quality: {p.qualityRating ?? 'not reported'}<br />Limit: {p.messagingTier ? p.messagingTier.replace(/_/g, ' ').toLowerCase() : 'not reported'}<br />Meta status: {p.metaStatus ? p.metaStatus.toLowerCase() : 'not reported'}</div>
                </div>
                <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  {dep ? (<>
                    <span style={{ fontSize: 14 }}>Answered by <strong>{dep.agentName ?? 'an agent'}</strong></span><Pill label={dep.status === 'active' ? 'Answering' : dep.status === 'paused' ? 'Paused' : 'Not started'} tone={DEP_TONE[dep.status]} />
                    {dep.lastErrorCode === 'no_active_agent' && <span style={{ color: '#92400e', fontSize: 13 }}>This agent is not active, so messages are waiting. Activate it in AI Receptionist.</span>}
                    <span style={{ flex: 1 }} />
                    {dep.status === 'active' ? <button className="acq-btn" disabled={!!busy} onClick={() => void depAct(dep.id, 'pause')}>Pause</button> : <button className="acq-btn acq-btn-primary" disabled={!!busy} onClick={() => void depAct(dep.id, 'activate')}>Start answering</button>}
                    <button className="acq-btn" style={{ color: '#b91c1c' }} disabled={!!busy} onClick={() => { if (confirm('Remove this agent from the number? Nobody will answer new messages automatically.')) void depAct(dep.id, 'remove'); }}>Remove</button>
                  </>) : agents.length === 0 ? (
                    <span style={{ color: '#64748b', fontSize: 14 }}>No chat agent yet. Create an AI Receptionist first, then choose it here to answer this number.</span>
                  ) : (<>
                    <label style={{ fontSize: 14 }} htmlFor={`pick-${p.id}`}>Who answers this number?</label>
                    <select id={`pick-${p.id}`} className="acq-input" style={{ width: 'auto' }} value={pick[p.id] ?? ''} onChange={(e) => setPick({ ...pick, [p.id]: e.target.value })}>
                      <option value="">Choose an agent…</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}{a.status !== 'active' ? ` (${a.status})` : ''}</option>)}
                    </select>
                    <button className="acq-btn acq-btn-primary" disabled={!!busy || !pick[p.id]} onClick={() => void assign(p.id)}>{busy === `dep:${p.id}` ? <Loader2 size={14} className="animate-spin" /> : null} Assign and start</button>
                  </>)}
                </div>
                </div>
              ); })}
            </div>
          </Card>
        ))}
    </div>
  );
}
