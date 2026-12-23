'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bot, Check, ExternalLink, Loader2, RefreshCw, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react';
import { Card, EmptyState, Pill } from '@/components/acq/ui';
import TelegramAnalytics from './TelegramAnalytics';

interface BotRow { id: string; name: string; username: string | null; status: 'pending' | 'active' | 'error' | 'disconnected'; webhookStatus: string; assignedAgentId: string | null; assignedAgentName: string | null; config: { description: string; welcomeMessage: string }; tokenHint: string | null; lastWebhookAt: string | null; lastMessageAt: string | null; lastErrorCode: string | null; queue?: { waiting: number; failed: number } }
interface Agent { id: string; name: string; status: string }
interface Verified { telegramBotId: string; username: string | null; firstName: string; legacy: { inUse: boolean; agentName: string | null } }
interface Health { reachable: boolean; webhookSet?: boolean; pending?: number; lastErrorAt?: string | null; lastErrorMessage?: string | null; message?: string; tokenRevoked?: boolean }

const TONE: Record<string, string> = { active: 'acq-pill-green', pending: 'acq-pill-amber', error: 'acq-pill-red', disconnected: 'acq-pill-gray' };
const LABEL: Record<string, string> = { active: 'Active', pending: 'Ready to activate', error: 'Needs attention', disconnected: 'Disconnected' };
const PROBLEM: Record<string, string> = {
  token_revoked: 'Telegram rejected the token. Replace it with the current one from BotFather.',
  no_active_agent: 'People are writing to this bot but no active agent is assigned, so nobody is answering. Choose an active agent.',
  agent_deleted: 'The agent that answered here was deleted. Choose another agent so the bot can answer again.',
};
const ago = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Never');

async function api<T>(url: string, method = 'GET', body?: unknown): Promise<{ ok: boolean; status: number; data: T & { error?: string; code?: string } }> {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
}

export default function TelegramStudio() {
  const [bots, setBots] = useState<BotRow[] | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [denied, setDenied] = useState(false);
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState<'bots' | 'analytics'>('bots');
  const load = useCallback(async () => {
    const r = await api<{ bots: BotRow[]; agents: Agent[] }>('/api/client-acquisition/telegram/bots');
    if (r.status === 403) { setDenied(true); setBots([]); return; }
    setBots(r.data.bots ?? []); setAgents(r.data.agents ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 920 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>Telegram</h1>
          <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: 14 }}>Put your AI agents on Telegram. Each bot answers through one of your chat agents, and its conversations appear in your CRM inbox.</p>
        </div>
        {!denied && !adding && <button className="acq-btn acq-btn-primary" onClick={() => setAdding(true)}>Connect a bot</button>}
      </div>
      {!denied && !adding && (
        <div role="tablist" style={{ display: 'flex', gap: 8 }}>
          {(['bots', 'analytics'] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'acq-btn acq-btn-primary' : 'acq-btn'} style={{ height: 34 }} onClick={() => setTab(t)}>{t === 'bots' ? 'Bots' : 'Analytics'}</button>)}
        </div>
      )}
      {denied && <Card><p style={{ margin: 0 }}>Your role can’t see Telegram bots. Ask an owner or admin of this workspace.</p></Card>}
      {adding && <Connect agents={agents} onDone={() => { setAdding(false); void load(); }} onCancel={() => setAdding(false)} />}
      {tab === 'analytics' && !denied && !adding ? <TelegramAnalytics bots={(bots ?? []).map((b) => ({ id: b.id, name: b.name, username: b.username }))} agents={agents.map((a) => ({ id: a.id, name: a.name }))} />
        : bots === null ? <Card><Loader2 size={16} className="animate-spin" /></Card>
        : !denied && !adding && bots.length === 0 ? <EmptyState title="No Telegram bots yet" body="Create a bot with @BotFather, paste its token here, and choose which agent answers." action={<button className="acq-btn acq-btn-primary" onClick={() => setAdding(true)}>Connect a bot</button>} />
        : bots.map((b) => <BotCard key={b.id} bot={b} agents={agents} reload={load} />)}
    </div>
  );
}

function Connect({ agents, onDone, onCancel }: { agents: Agent[]; onDone: () => void; onCancel: () => void }) {
  const [token, setToken] = useState(''); const [v, setV] = useState<Verified | null>(null);
  const [name, setName] = useState(''); const [agentId, setAgentId] = useState(''); const [welcome, setWelcome] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const verify = async () => {
    setBusy(true); setErr('');
    const r = await api<Verified>('/api/client-acquisition/telegram/bots/verify', 'POST', { token });
    setBusy(false); if (!r.ok) return setErr(r.data.error ?? 'Could not verify the token.');
    setV(r.data); setName(r.data.firstName ?? '');
  };
  const save = async () => {
    setBusy(true); setErr('');
    const r = await api('/api/client-acquisition/telegram/bots', 'POST', { token, name, assignedAgentId: agentId || undefined, config: { welcomeMessage: welcome } });
    setBusy(false); if (!r.ok) return setErr(r.data.error ?? 'Could not save the bot.');
    setToken(''); onDone();
  };
  return (
    <Card title="Connect a Telegram bot">
      {!v ? (
        <div style={{ display: 'grid', gap: 12 }}>
          <ol style={{ margin: 0, paddingLeft: 22, listStyle: "decimal", color: '#334155', fontSize: 14, lineHeight: 1.7 }}>
            <li>Open Telegram and search for <b>@BotFather</b>.</li><li>Send <code>/newbot</code>.</li><li>Choose a display name, then a unique username ending in <code>bot</code>.</li><li>Copy the token BotFather gives you and paste it below.</li>
          </ol>
          <a href="https://t.me/BotFather" target="_blank" rel="noreferrer" style={{ fontSize: 14, display: 'inline-flex', gap: 6, alignItems: 'center' }}>Open BotFather <ExternalLink size={14} /></a>
          <p style={{ margin: 0, fontSize: 13, color: '#64748b', display: 'flex', gap: 6 }}><ShieldCheck size={16} />The token controls your bot. It is encrypted when saved and never shown again.</p>
          <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="123456789:ABC…" className="acq-input" aria-label="Bot token" />
          {err && <p role="alert" style={{ color: '#b91c1c', margin: 0, fontSize: 14 }}>{err}</p>}
          <div style={{ display: 'flex', gap: 8 }}><button className="acq-btn acq-btn-primary" disabled={busy || !token.trim()} onClick={verify}>{busy ? 'Checking…' : 'Check token'}</button><button className="acq-btn" onClick={onCancel}>Cancel</button></div>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Check size={18} color="#15803d" /><span>Verified: <b>@{v.username}</b> ({v.firstName})</span></div>
          {v.legacy.inUse && <p style={{ margin: 0, padding: 10, background: '#fffbeb', borderRadius: 8, fontSize: 13 }}>This bot already answers through {v.legacy.agentName ? `the Telegram connection of “${v.legacy.agentName}”` : 'an agent’s own Telegram connection'}. Saving it here changes nothing yet; you’ll be asked before it moves.</p>}
          <label style={{ fontSize: 13 }}>Name in RUNVAX<input className="acq-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></label>
          <label style={{ fontSize: 13 }}>Agent that answers
            <select className="acq-select" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              <option value="">Choose later</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}{a.status !== 'active' ? ` (${a.status})` : ''}</option>)}
            </select></label>
          <label style={{ fontSize: 13 }}>Welcome message (optional, shown on /start)<textarea className="acq-input" rows={3} maxLength={600} value={welcome} onChange={(e) => setWelcome(e.target.value)} placeholder="Leave empty to use the agent’s own greeting." /></label>
          {err && <p role="alert" style={{ color: '#b91c1c', margin: 0, fontSize: 14 }}>{err}</p>}
          <div style={{ display: 'flex', gap: 8 }}><button className="acq-btn acq-btn-primary" disabled={busy || !name.trim()} onClick={save}>{busy ? 'Saving…' : 'Save bot'}</button><button className="acq-btn" onClick={onCancel}>Cancel</button></div>
          <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>Saving does not switch the bot on. Activate it from the bot’s card once an agent is chosen.</p>
        </div>
      )}
    </Card>
  );
}

function BotCard({ bot, agents, reload }: { bot: BotRow; agents: Agent[]; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(''); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [health, setHealth] = useState<Health | null>(null); const [legacyAsk, setLegacyAsk] = useState(false); const [newToken, setNewToken] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<{ ok: boolean; data: { error?: string; code?: string } }>, done?: string) => {
    setBusy(key); setMsg(null); const r = await fn(); setBusy('');
    if (r.data.code === 'LEGACY_IN_USE') { setLegacyAsk(true); setMsg({ ok: false, text: r.data.error ?? '' }); return; }
    setMsg(r.ok ? (done ? { ok: true, text: done } : null) : { ok: false, text: r.data.error ?? 'Something went wrong.' }); if (r.ok) { setLegacyAsk(false); await reload(); }
  };
  const base = `/api/client-acquisition/telegram/bots/${bot.id}`;
  const activate = (takeOverLegacy = false) => run('activate', () => api(`${base}/activate`, 'POST', { takeOverLegacy }), 'Webhook registered and checked with Telegram.');
  const checkHealth = async () => { setBusy('health'); const r = await api<{ health: Health }>(`${base}?health=1`); setBusy(''); setHealth(r.data.health ?? null); };
  const live = bot.status === 'active' || bot.status === 'error';
  return (
    <Card>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Bot size={20} /><div><div style={{ fontWeight: 600 }}>{bot.name}</div><div style={{ fontSize: 13, color: '#64748b' }}>{bot.username ? `@${bot.username}` : ''} · {bot.tokenHint}</div></div></div>
        <Pill label={LABEL[bot.status]} tone={TONE[bot.status]} />
      </div>
      <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
        <label style={{ fontSize: 13 }}>Agent that answers
          <select className="acq-select" value={bot.assignedAgentId ?? ''} disabled={!!busy} onChange={(e) => run('agent', () => api(`${base}`, 'PATCH', { assignedAgentId: e.target.value || null }), 'Agent changed. Past conversations keep their history.')}>
            <option value="">None</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}{a.status !== 'active' ? ` (${a.status})` : ''}</option>)}
          </select></label>
        <div style={{ fontSize: 13, color: '#64748b' }}>Last message answered: {ago(bot.lastMessageAt)} · Last delivery from Telegram: {ago(bot.lastWebhookAt)}</div>
        {(bot.status === 'error' || bot.lastErrorCode === 'no_active_agent' || bot.lastErrorCode === 'agent_deleted') && <p style={{ margin: 0, color: '#b91c1c', fontSize: 13, display: 'flex', gap: 6 }}><TriangleAlert size={16} />{PROBLEM[bot.lastErrorCode ?? ''] ?? 'The webhook is not working. Try Repair.'}</p>}
        {bot.queue && (bot.queue.waiting > 0 || bot.queue.failed > 0) && <p style={{ margin: 0, fontSize: 13, color: bot.queue.failed ? '#b45309' : '#64748b' }}>{bot.queue.waiting > 0 ? `${bot.queue.waiting} message(s) waiting to be answered. ` : ''}{bot.queue.failed > 0 ? `${bot.queue.failed} could not be answered or delivered yet and will be retried.` : ''}</p>}
        {msg && <p role="status" style={{ margin: 0, fontSize: 13, color: msg.ok ? '#15803d' : '#b91c1c' }}>{msg.text}</p>}
        {health && <p style={{ margin: 0, fontSize: 13 }}>{health.reachable ? <>Webhook {health.webhookSet ? 'is set' : 'is NOT set'} · {health.pending} waiting at Telegram{health.lastErrorMessage ? ` · last Telegram error: ${health.lastErrorMessage}` : ''}</> : health.message}</p>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {legacyAsk ? <button className="acq-btn acq-btn-primary" disabled={!!busy} onClick={() => activate(true)}>Move it here and switch the old connection off</button>
            : <button className="acq-btn acq-btn-primary" disabled={!!busy || !bot.assignedAgentId} onClick={() => activate()}>{busy === 'activate' ? 'Working…' : bot.status === 'active' ? 'Re-register webhook' : bot.status === 'error' ? 'Repair' : 'Activate'}</button>}
          {live && <button className="acq-btn" disabled={!!busy} onClick={checkHealth}>{busy === 'health' ? 'Checking…' : <><RefreshCw size={14} /> Check health</>}</button>}
          <button className="acq-btn" disabled={!!busy} onClick={() => setNewToken(newToken === null ? '' : null)}>Replace token</button>
          <button className="acq-btn" style={{ color: '#b91c1c' }} disabled={!!busy} onClick={() => { if (confirm(`Disconnect ${bot.name}? It stops answering on Telegram. Conversations stay in your CRM.`)) void run('disc', () => api(base, 'DELETE')); }}><Trash2 size={14} /> Disconnect</button>
        </div>
        {!bot.assignedAgentId && <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>Choose an agent to be able to activate this bot.</p>}
        {newToken !== null && (
          <div style={{ display: 'flex', gap: 8 }}>
            <input type="password" autoComplete="off" className="acq-input" value={newToken} onChange={(e) => setNewToken(e.target.value)} placeholder="New token for this same bot" aria-label="New bot token" />
            <button className="acq-btn acq-btn-primary" disabled={!newToken.trim() || !!busy} onClick={() => run('token', () => api(`${base}/token`, 'POST', { token: newToken }), 'Token replaced.').then(() => setNewToken(null))}>Save</button>
          </div>
        )}
      </div>
    </Card>
  );
}
