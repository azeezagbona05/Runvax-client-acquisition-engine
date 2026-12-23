'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useOrg } from '@/context/OrgContext';
import { alertBox, card, note, when } from './ui';

interface Data {
  mailbox: { state: string; checkedAt: string | null }; whatsapp: { state: string; checkedAt: string | null };
  campaigns: { running: number; paused: number; draft: number; completed: number; sendingFromShared: number; sendingFromPersonal: number };
  people: { unsubscribed: number; replied: number };
  defaults: { windowStart: number; windowEnd: number; weekdaysOnly: boolean; timezone: string };
}
const STATE: Record<string, { text: string; color: string }> = { connected: { text: 'Connected', color: '#15803d' }, error: { text: 'Needs attention', color: '#b91c1c' }, not_connected: { text: 'Not connected', color: '#6b7280' } };
const link = { color: '#7c3aed' };

/** How this organization sends today. Read-only: sender choice and windows are per campaign, and connections live in Integrations. */
export default function OutreachSettingsPanel() {
  const { version } = useOrg();
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    setD(null); setErr('');
    fetch('/api/client-acquisition/settings/outreach', { cache: 'no-store' }).then(async (r) => (r.ok ? setD(await r.json()) : setErr((await r.json().catch(() => ({}))).error || 'Could not load.'))).catch(() => setErr('Could not load.'));
  }, [version]);
  if (err) return <div style={alertBox('err')}>{err}</div>;
  if (!d) return <p style={note}>Loading…</p>;
  const row = (label: string, s: { state: string; checkedAt: string | null }) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #f3f4f6', padding: '8px 0', fontSize: 13 }}>
      <span>{label}</span><span style={{ color: STATE[s.state]?.color }}>{STATE[s.state]?.text ?? s.state}{s.checkedAt ? ` · checked ${when(s.checkedAt)}` : ''}</span>
    </div>
  );
  const c = d.campaigns, w = d.defaults;
  return (
    <div>
      <div style={card}>
        <strong>Shared sending accounts</strong>
        <p style={note}>Owners and admins connect these. A campaign sends from the shared account only if someone chose that on the campaign. It never switches between your own mailbox and the shared one by itself.</p>
        {row('Shared mailbox', d.mailbox)}{row('Shared WhatsApp number', d.whatsapp)}
        <p style={{ ...note, marginBottom: 0 }}><Link href="/client-acquisition/integrations" style={link}>Manage in Integrations</Link></p>
      </div>
      <div style={card}>
        <strong>Campaigns</strong>
        <p style={note}>{c.running} running, {c.paused} paused, {c.draft} draft, {c.completed} completed. Of those not finished, {c.sendingFromShared} use the shared account and {c.sendingFromPersonal} use their creator&apos;s own.</p>
      </div>
      <div style={card}>
        <strong>Rules that always apply</strong>
        <ul style={{ ...note, paddingLeft: 20, listStyle: 'disc' }}>
          <li>Automatic daily sends stay inside each campaign&apos;s sending window. New campaigns start at {w.windowStart}:00 to {w.windowEnd}:00{w.weekdaysOnly ? ', weekdays' : ''} ({w.timezone}). You can change it on the campaign.</li>
          <li>Follow-ups wait for a click unless automatic follow-ups are switched on for that campaign.</li>
          <li>Anyone who replies or unsubscribes gets no further automatic follow-ups.</li>
          <li>Emails include a one-click unsubscribe link.</li>
        </ul>
        <p style={{ ...note, marginBottom: 0 }}>So far: {d.people.replied} {d.people.replied === 1 ? 'person has' : 'people have'} replied and {d.people.unsubscribed} unsubscribed.</p>
      </div>
      <div style={card}>
        <strong>What is not here yet</strong>
        <p style={{ ...note, marginBottom: 0 }}>Organization-wide daily limits, signatures and a shared suppression list are not settings yet. Limits and windows are set per campaign. Suppression is kept per account. We will add shared ones only when sending reads them.</p>
      </div>
    </div>
  );
}
