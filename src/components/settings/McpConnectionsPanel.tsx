'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useOrg } from '@/context/OrgContext';
import { alertBox, btn, card, danger, note, primary, when } from './ui';

interface Conn { id: string; app: string; sentTo: string; scopes: string[]; createdAt: string; lastUsedAt: string | null; person: string | null; organizations: { id: string; name: string }[] }
interface Call { id: string; app: string; person: string; organization: string | null; tool: string; action: string; status: string; error: string | null; ms: number; at: string }
interface Data { enabled: boolean; endpoint: string; scopes: { id: string; label: string }[]; admin: boolean; mine: Conn[]; others: Conn[]; activity: Call[] }

const STEPS = {
  ChatGPT: ['Open chatgpt.com/plugins, press the plus button and choose “Add custom MCP server”.', 'Name it RUNVAX and paste the address above as the MCP URL.', 'Choose OAuth, accept the notice and press “Create as a plugin”.', 'Sign in to RUNVAX, choose what to share and press Allow. In a new chat, type @ and pick RUNVAX.'],
  Claude: ['Open claude.ai/customize/connectors, press Add and choose “Add custom connector”. On Team and Enterprise plans an owner adds it first.', 'Paste the address above and press Continue.', 'Choose OAuth, keep the suggested sign-in option and press Add.', 'Sign in to RUNVAX, choose what to share and press Allow. In a chat, turn it on under + → Connectors.'],
} as const;
const WORD: Record<string, string> = { success: 'Done', partial: 'Partly done', error: 'Failed', denied: 'Refused' };

/** AI assistants connected to RUNVAX: how to add one, what each may do, what it did, and how to stop it. */
export default function McpConnectionsPanel() {
  const { active, version } = useOrg();
  const [data, setData] = useState<Data | null>(null); const [err, setErr] = useState('');
  const [app, setApp] = useState<keyof typeof STEPS | null>(null); const [copied, setCopied] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch('/api/client-acquisition/mcp-connections', { cache: 'no-store' }).catch(() => null);
    if (!r?.ok) { setErr('Could not load your connections.'); return; }
    setErr(''); setData(await r.json());
  }, []);
  useEffect(() => { setData(null); void load(); }, [load, version]);

  const end = async (c: Conn) => {
    if (!window.confirm(c.person ? `Remove ${active?.name ?? 'this organization'} from ${c.person}’s ${c.app} connection? It stops at once.` : `Disconnect ${c.app}? It loses access at once.`)) return;
    const r = await fetch(`/api/client-acquisition/mcp-connections/${c.id}`, { method: 'DELETE' });
    if (!r.ok) setErr('Could not disconnect it. Try again.'); else await load();
  };
  const copy = async () => { await navigator.clipboard.writeText(data!.endpoint).catch(() => undefined); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  const label = (id: string) => data?.scopes.find((s) => s.id === id)?.label ?? id;

  const list = (rows: Conn[]) => rows.map((c) => (
    <div key={c.id} style={{ borderTop: '1px solid #f3f4f6', padding: '12px 0' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 14 }}>{c.app}</strong>
        <span style={{ fontSize: 11, border: '1px solid #bbf7d0', background: '#f0fdf4', color: '#166534', borderRadius: 999, padding: '0 8px' }}>Connected</span>
        {c.person && <span style={{ fontSize: 13, color: '#6b7280' }}>{c.person}</span>}
        <span style={{ flex: 1 }} />
        <button type="button" style={danger} onClick={() => void end(c)}>{c.person ? 'Remove access' : 'Disconnect'}</button>
      </div>
      <div style={{ fontSize: 12.5, color: '#4b5563', marginTop: 4, lineHeight: 1.6 }}>
        Organizations: {c.organizations.map((o) => o.name).join(', ') || 'none left'}<br />
        Allowed: {c.scopes.map(label).join(', ')}<br />
        Returns to {c.sentTo} · Connected {when(c.createdAt)} · Last active {when(c.lastUsedAt)}
      </div>
    </div>
  ));

  if (err && !data) return <div role="alert" style={alertBox('err')}>{err}</div>;
  if (!data) return <p style={note}>Loading…</p>;
  if (!data.enabled) return <div style={alertBox('info')}>AI assistant connections are not switched on yet.</div>;
  return (
    <div>
      {err && <div role="alert" style={alertBox('err')}>{err}</div>}
      <div style={card}>
        <strong style={{ fontSize: 14 }}>Connect an assistant</strong>
        <p style={note}>Find prospects, work with your CRM, draft campaigns and articles, manage appointments, set up automations and check on your AI Workforce by asking ChatGPT, Claude or another MCP app. Add this address there:</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <code style={{ flex: '1 1 260px', padding: '8px 10px', background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 8, fontSize: 13, wordBreak: 'break-all' }}>{data.endpoint}</code>
          <button type="button" style={btn} onClick={() => void copy()}>{copied ? 'Copied' : 'Copy address'}</button>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          {(Object.keys(STEPS) as (keyof typeof STEPS)[]).map((k) => <button key={k} type="button" aria-expanded={app === k} style={app === k ? primary : btn} onClick={() => setApp(app === k ? null : k)}>Connect {k}</button>)}
        </div>
        {app && <ol style={{ margin: '12px 0 0', paddingLeft: 20, fontSize: 13.5, lineHeight: 1.7, listStyleType: 'decimal' }}>{STEPS[app].map((s) => <li key={s}>{s}</li>)}</ol>}
        <p style={{ ...note, marginTop: 12 }}><Link href="/developers/mcp" style={{ color: '#6d28d9' }}>Documentation, tools and example questions</Link></p>
      </div>
      <div style={card}>
        <strong style={{ fontSize: 14 }}>Your connected apps</strong>
        {data.mine.length ? list(data.mine) : <p style={note}>Nothing connected yet.</p>}
      </div>
      {data.admin && !!data.others.length && <div style={card}><strong style={{ fontSize: 14 }}>Your team’s apps with access to {active?.name ?? 'this organization'}</strong>{list(data.others)}</div>}
      <div style={card}>
        <strong style={{ fontSize: 14 }}>Activity</strong>
        <p style={note}>{data.admin ? `Your calls, and your team’s calls in ${active?.name ?? 'this organization'}.` : 'What your connected apps did.'} The content of requests and answers is not recorded.</p>
        {!data.activity.length && <p style={note}>Nothing yet.</p>}
        {!!data.activity.length && <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{data.activity.map((a) => (
          <li key={a.id} style={{ borderTop: '1px solid #f3f4f6', padding: '10px 0' }}>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', fontSize: 13.5 }}>
              <span style={{ fontWeight: 600, wordBreak: 'break-word' }}>{a.tool.replace(/_/g, ' ')}</span>
              <span style={{ flexShrink: 0, color: a.status === 'success' ? '#166534' : '#b45309' }}>{WORD[a.status] ?? a.status}{a.error ? ` (${a.error.replace(/_/g, ' ')})` : ''}</span>
            </div>
            <div style={{ fontSize: 12.5, color: '#4b5563', marginTop: 2, lineHeight: 1.6 }}>{[a.app, a.person, a.organization, a.action, when(a.at), `${a.ms} ms`].filter(Boolean).join(' · ')}</div>
          </li>))}</ul>}
      </div>
    </div>
  );
}
