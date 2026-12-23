'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/acq/ui';

interface Data {
  range: { from: string; to: string; timezone: string };
  overview: { botsConnected: number; botsActive: number; users: number; newUsers: number; returningUsers: number; blockedUsers: number; conversations: number; inbound: number; replies: number; leads: number; appointmentsRequested: number; appointmentsConfirmed: number };
  engagement: { messagesPerConversation: number | null; openConversations: number; resolvedConversations: number; needsPerson: number; awaitingStaff: number };
  ai: { handledWithoutPerson: number; humanHandled: number; handoffs: number; repliesDelivered: number; failed: number; blockedByUser: number; latencySeconds: { median: number | null; p95: number | null; samples: number } };
  conversion: { conversations: number; leads: number; qualified: number; converted: number; appointmentsRequested: number; appointmentsConfirmed: number; leadRate: number | null };
  daily: Array<{ date: string; conversations: number; inbound: number }>;
  byBot: Array<{ id: string; name: string; username: string | null; status: string; conversations: number; inbound: number; replies: number; failed: number }>;
  links: { conversations: string; leads: string; appointments: string };
  definitions: Record<string, string>;
}
interface BotOpt { id: string; name: string; username: string | null }

const iso = (d: Date) => d.toISOString().slice(0, 10);
const num = (v: number | null | undefined, suffix = '') => (v === null || v === undefined ? '–' : `${v.toLocaleString('en-US')}${suffix}`);

function Stat({ label, value, def, href }: { label: string; value: string; def?: string; href?: string }) {
  const body = (<><div style={{ fontSize: 24, fontWeight: 700 }}>{value}</div><div style={{ fontSize: 13, color: '#334155' }}>{label}</div>{def && <div style={{ fontSize: 11.5, color: '#94a3b8', marginTop: 4, lineHeight: 1.35 }}>{def}</div>}</>);
  return <div style={{ padding: 12, border: '1px solid #e2e8f0', borderRadius: 10, background: '#fff' }}>{href ? <Link href={href} style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}>{body}</Link> : body}</div>;
}
const Grid = ({ children }: { children: React.ReactNode }) => <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>{children}</div>;

function Bars({ rows }: { rows: Data['daily'] }) {
  const max = Math.max(1, ...rows.map((r) => r.inbound)); const w = Math.max(3, Math.floor(720 / Math.max(1, rows.length)) - 2);
  return (
    <svg role="img" aria-label="Messages received per day" viewBox={`0 0 ${rows.length * (w + 2)} 90`} style={{ width: '100%', height: 110 }} preserveAspectRatio="none">
      {rows.map((r, i) => { const h = Math.round((r.inbound / max) * 80); const hc = Math.round((r.conversations / max) * 80); return (
        <g key={r.date}><title>{`${r.date}: ${r.inbound} messages, ${r.conversations} new conversations`}</title>
          <rect x={i * (w + 2)} y={85 - h} width={w} height={Math.max(h, r.inbound ? 1 : 0)} rx={2} fill="#c4b5fd" /><rect x={i * (w + 2)} y={85 - hc} width={w} height={Math.max(hc, r.conversations ? 1 : 0)} rx={2} fill="#7c3aed" /></g>); })}
    </svg>
  );
}

export default function TelegramAnalytics({ bots, agents }: { bots: BotOpt[]; agents: Array<{ id: string; name: string }> }) {
  const [days, setDays] = useState(30); const [botId, setBotId] = useState(''); const [agentId, setAgentId] = useState(''); const [status, setStatus] = useState('');
  const [data, setData] = useState<Data | null>(null); const [err, setErr] = useState(''); const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true); setErr('');
    const to = new Date(); const from = new Date(Date.now() - (days - 1) * 86_400_000);
    const q = new URLSearchParams({ from: iso(from), to: iso(to) }); if (botId) q.set('botId', botId); if (agentId) q.set('agentId', agentId); if (status) q.set('status', status);
    const r = await fetch(`/api/client-acquisition/telegram/analytics?${q}`); const j = await r.json().catch(() => ({}));
    setLoading(false); if (!r.ok) { setErr(j.error ?? 'Could not load analytics.'); return; } setData(j);
  }, [days, botId, agentId, status]);
  useEffect(() => { void load(); }, [load]);
  const d = data?.definitions ?? {};
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select className="acq-select" aria-label="Date range" value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 'auto' }}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last 12 months</option></select>
        <select className="acq-select" aria-label="Bot" value={botId} onChange={(e) => setBotId(e.target.value)} style={{ width: 'auto' }}><option value="">All bots</option>{bots.map((b) => <option key={b.id} value={b.id}>{b.username ? `@${b.username}` : b.name}</option>)}</select>
        <select className="acq-select" aria-label="Agent" value={agentId} onChange={(e) => setAgentId(e.target.value)} style={{ width: 'auto' }}><option value="">All agents</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <select className="acq-select" aria-label="Conversation status" value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}><option value="">Any status</option><option value="open">Open</option><option value="resolved">Resolved</option></select>
        {data && <span style={{ fontSize: 12, color: '#94a3b8' }}>{data.range.from} to {data.range.to} ({data.range.timezone})</span>}
      </div>
      {err && <p role="alert" style={{ color: '#b91c1c', margin: 0 }}>{err}</p>}
      {!data ? <Card>{loading ? 'Loading…' : ''}</Card> : (
        <div style={{ display: 'grid', gap: 16, opacity: loading ? 0.6 : 1 }}>
          <Card title="Overview"><Grid>
            <Stat label="Bots connected" value={`${data.overview.botsActive} of ${data.overview.botsConnected} active`} def={d.bots} />
            <Stat label="People who wrote" value={num(data.overview.users)} def={d.users} />
            <Stat label="New people" value={num(data.overview.newUsers)} />
            <Stat label="Returning people" value={num(data.overview.returningUsers)} />
            <Stat label="New conversations" value={num(data.overview.conversations)} def={d.conversations} href={data.links.conversations} />
            <Stat label="Messages received" value={num(data.overview.inbound)} def={d.inbound} />
            <Stat label="Replies delivered" value={num(data.overview.replies)} def={d.replies} />
            <Stat label="Leads" value={num(data.overview.leads)} def={d.leads} href={data.links.leads} />
            <Stat label="Appointments requested" value={num(data.overview.appointmentsRequested)} def={d.appointmentsRequested} href={data.links.appointments} />
            <Stat label="Appointments confirmed" value={num(data.overview.appointmentsConfirmed)} def={d.appointmentsConfirmed} href={data.links.appointments} />
          </Grid></Card>
          <Card title="Messages and new conversations per day"><Bars rows={data.daily} /><div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: '#94a3b8' }}><span>{data.daily[0]?.date}</span><span>{data.daily[data.daily.length - 1]?.date}</span></div>
          <div style={{ fontSize: 12, color: '#64748b' }}><span style={{ color: '#c4b5fd' }}>■</span> messages received · <span style={{ color: '#7c3aed' }}>■</span> new conversations</div></Card>
          <Card title="Engagement"><Grid>
            <Stat label="Messages per conversation" value={num(data.engagement.messagesPerConversation)} def={d.messagesPerConversation} />
            <Stat label="Open (started in range)" value={num(data.engagement.openConversations)} />
            <Stat label="Resolved (started in range)" value={num(data.engagement.resolvedConversations)} />
            <Stat label="Need a person now" value={num(data.engagement.needsPerson)} def={d.needsPerson} href={`${data.links.conversations}&status=needs_person`} />
            <Stat label="Awaiting a staff reply now" value={num(data.engagement.awaitingStaff)} def={d.awaitingStaff} />
          </Grid></Card>
          <Card title="AI performance"><Grid>
            <Stat label="Handled without a person" value={num(data.ai.handledWithoutPerson)} />
            <Stat label="Handled by a person" value={num(data.ai.humanHandled)} def={d.humanHandled} />
            <Stat label="Asked for a person" value={num(data.ai.handoffs)} def={d.handoffs} />
            <Stat label="Failed after retries" value={num(data.ai.failed)} def={d.failed} />
            <Stat label="Blocked the bot" value={num(data.ai.blockedByUser)} />
            <Stat label="Median reply time" value={num(data.ai.latencySeconds.median, ' s')} def={d.latency} />
            <Stat label="Slowest 5% took" value={num(data.ai.latencySeconds.p95, ' s')} />
          </Grid></Card>
          <Card title="Conversion"><Grid>
            <Stat label="Conversations" value={num(data.conversion.conversations)} />
            <Stat label="Leads" value={num(data.conversion.leads)} def={d.leads} />
            <Stat label="Qualified" value={num(data.conversion.qualified)} def={d.qualified} />
            <Stat label="Converted" value={num(data.conversion.converted)} def={d.converted} />
            <Stat label="Leads per conversation" value={data.conversion.leadRate === null ? '–' : `${Math.round(data.conversion.leadRate * 100)}%`} />
          </Grid></Card>
          {data.byBot.length > 0 && (
            <Card title="By bot"><div style={{ overflowX: 'auto' }}><table style={{ width: '100%', fontSize: 14, borderCollapse: 'collapse' }}><thead><tr style={{ textAlign: 'left', color: '#64748b' }}><th>Bot</th><th>New conversations</th><th>Messages</th><th>Replies</th><th>Failed</th></tr></thead>
              <tbody>{data.byBot.map((b) => <tr key={b.id} style={{ borderTop: '1px solid #f1f5f9' }}><td style={{ padding: '6px 0' }}>{b.username ? `@${b.username}` : b.name}</td><td>{b.conversations}</td><td>{b.inbound}</td><td>{b.replies}</td><td>{b.failed}</td></tr>)}</tbody></table></div></Card>)}
        </div>
      )}
    </div>
  );
}
