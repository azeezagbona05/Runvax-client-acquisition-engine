'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useOrg } from '@/context/OrgContext';
import { alertBox, card, note, when } from './ui';

interface Agent { id: string; name: string; kind: string; status: string; tone: string | null; publishMode?: string; autopilotPaused?: boolean; weeklyCap?: number | null; lastRunAt: string | null; nextRunAt: string | null }
interface Data { agents: Agent[]; totals: { agents: number; active: number; autopilot: number; awaitingApproval: number } }
const MODE: Record<string, string> = { manual: 'You approve every article, then publish', scheduled: 'You approve, then it publishes on a schedule', autopilot: 'Quality-checked articles publish themselves within the weekly cap' };
const kindLabel = (k: string) => (k === 'visibility' ? 'Visibility Agent' : k === 'assistant' ? 'Sales Assistant' : k);

/** What this organization's AI agents are doing and how much freedom each has. Read-only: every control stays on the agent it changes. */
export default function AiSettingsPanel() {
  const { version } = useOrg();
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    setData(null); setErr('');
    fetch('/api/client-acquisition/settings/ai', { cache: 'no-store' }).then(async (r) => (r.ok ? setData(await r.json()) : setErr((await r.json().catch(() => ({}))).error || 'Could not load.'))).catch(() => setErr('Could not load.'));
  }, [version]);
  if (err) return <div style={alertBox('err')}>{err}</div>;
  if (!data) return <p style={note}>Loading…</p>;
  const t = data.totals;
  return (
    <div>
      <div style={card}>
        <strong>How your agents are set up</strong>
        <p style={note}>This page shows what each AI agent in this organization is allowed to do today. Brand voice, topics, approval and autopilot are set on each agent, so they stay next to the thing they change.</p>
        <p style={note}>{t.agents} agent{t.agents === 1 ? '' : 's'}, {t.active} active. {t.autopilot} on autopilot. {t.awaitingApproval} article{t.awaitingApproval === 1 ? '' : 's'} waiting for a person to approve.</p>
        <p style={{ ...note, marginBottom: 0 }}>
          <Link href="/client-acquisition/visibility/settings" style={{ color: '#7c3aed' }}>Visibility Agent settings</Link> · <Link href="/client-acquisition/visibility/agents" style={{ color: '#7c3aed' }}>All agents</Link>
        </p>
      </div>
      <div style={card}>
        <strong>Agents</strong>
        {data.agents.length === 0 ? <p style={note}>No agents yet in this organization.</p> : data.agents.map((a) => (
          <div key={a.id} style={{ borderTop: '1px solid #f3f4f6', padding: '10px 0', fontSize: 13 }}>
            <div><strong>{a.name}</strong> <span style={{ color: '#6b7280' }}>· {kindLabel(a.kind)} · {a.status}</span></div>
            {a.kind === 'visibility' && a.publishMode && <div style={note}>{MODE[a.publishMode] ?? a.publishMode}{a.publishMode === 'autopilot' && a.weeklyCap ? ` (up to ${a.weeklyCap} a week)` : ''}{a.autopilotPaused ? ' · autopilot is paused' : ''}</div>}
            {a.tone && <div style={note}>Tone: {a.tone}</div>}
            <div style={note}>Last run: {when(a.lastRunAt)}{a.nextRunAt ? ` · next: ${when(a.nextRunAt)}` : ''}</div>
          </div>
        ))}
      </div>
      <div style={card}>
        <strong>What is not here yet</strong>
        <p style={{ ...note, marginBottom: 0 }}>There is no organization-wide brand voice, shared instruction set or approval rule that applies to every agent. Each agent has its own. We will add shared ones only once agents actually read them.</p>
      </div>
    </div>
  );
}
