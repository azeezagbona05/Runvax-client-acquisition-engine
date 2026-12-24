'use client';

import { useEffect, useState } from 'react';
import { Header, Notice, Stat, Table, TableMissing, inputStyle, num, useAction, useAdminData } from '@/components/growth/ui';
import type { AutomationSettings, AutomationId } from '@/lib/growth/automationShared';

interface Run { id: string; createdAt: string; automation: AutomationId; trigger: string; status: string; summary: string; ms: number; aiCalls: number; detail: { changes?: string[]; errorPages?: string[] } | null }
interface Payload { settings: AutomationSettings; automations: Array<{ id: AutomationId; name: string; everyDays: number; what: string }>; runs: Run[]; aiCallsThisMonth: number; cronSecret: boolean; tableMissing: boolean }
const COLOR: Record<string, string> = { ok: '#047857', error: '#b91c1c', skipped: '#b45309', running: '#6b6785' };

export default function GrowthAutomationsPage() {
  const { data, error, loading, reload } = useAdminData<Payload>('/api/growth/automations');
  const { busy, msg, act } = useAction('/api/growth/automations', reload);
  const [budget, setBudget] = useState('');
  useEffect(() => { if (data) setBudget(String(data.settings.monthlyAiCalls)); }, [data]);
  const save = (settings: object) => void act('save', { action: 'save', settings });

  return (
    <div className="gc-page">
      <Header title="Growth Automations">Checks that can run on a schedule. None of them publishes, posts or emails anything.</Header>
      {error && <Notice>{error}</Notice>}
      {msg && <Notice>{msg}</Notice>}
      {!data && loading && <p className="gc-muted" style={{ marginTop: 16 }}>Loading…</p>}
      {data && <>
        {data.tableMissing && <TableMissing />}
        <Notice>Scheduled runs need one daily job calling <code>/api/cron/growth-automations</code> with the <code>CRON_SECRET</code> bearer header (cron-job.org). Each daily call runs at most one due automation. {data.cronSecret ? '' : 'CRON_SECRET is not set here, so scheduled calls are refused.'}</Notice>
        <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
          {data.automations.map((a) => {
            const last = data.runs.find((r) => r.automation === a.id);
            return (
              <div key={a.id} className="gc-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'start' }}>
                  <div><b>{a.name}</b><p className="gc-muted">{a.what} Every {a.everyDays} days when on.</p>
                    {last && <p style={{ fontSize: 13, marginTop: 4 }}><b style={{ color: COLOR[last.status] }}>{last.createdAt.slice(0, 10)} {last.status}:</b> {last.summary}</p>}</div>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                    <label style={{ fontSize: 13, display: 'flex', gap: 6 }}><input type="checkbox" checked={data.settings.enabled[a.id]} disabled={!!busy} onChange={(e) => save({ enabled: { [a.id]: e.target.checked } })} /> On</label>
                    <button type="button" className="gc-btn" disabled={!!busy || data.tableMissing} onClick={() => void act(a.id, { action: 'run', id: a.id })}>{busy === a.id ? 'Running… a few minutes' : 'Run now'}</button>
                  </div>
                </div>
                {!!last?.detail?.changes?.length && <ul style={{ listStyle: 'disc', paddingLeft: 18, fontSize: 13, marginTop: 6 }}>{last.detail.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>}
                {!!last?.detail?.errorPages?.length && <p className="gc-muted" style={{ marginTop: 6, wordBreak: 'break-all' }}>Pages with errors: {last.detail.errorPages.join(', ')}</p>}
              </div>
            );
          })}
        </div>

        <h2 className="gc-h2">AI budget</h2>
        <div className="gc-grid">
          <Stat label="AI calls this month" value={`${num(data.aiCallsThisMonth)} / ${num(data.settings.monthlyAiCalls)}`} note="Automated AI checks stop at the limit" />
          <div className="gc-card"><div className="gc-label">Monthly limit (0 to 2,000)</div><div style={{ display: 'flex', gap: 6, marginTop: 8 }}><input aria-label="Monthly AI call limit" type="number" min="0" max="2000" value={budget} onChange={(e) => setBudget(e.target.value)} style={{ ...inputStyle, width: 100 }} /><button type="button" className="gc-btn" disabled={!!busy} onClick={() => save({ monthlyAiCalls: Number(budget) })}>Save</button></div><p className="gc-note">Briefs, drafts and social posts you ask for yourself are limited per hour instead.</p></div>
        </div>

        <h2 className="gc-h2">Execution log</h2>
        <div className="gc-card"><Table head={['When (UTC)', 'Automation', 'Started by', 'Result', 'Seconds', 'AI calls']} empty="Nothing has run yet." rows={data.runs.map((r) => [r.createdAt.slice(0, 16).replace('T', ' '), data.automations.find((a) => a.id === r.automation)?.name ?? r.automation, r.trigger, <span key="s" style={{ textAlign: 'left', display: 'block' }}><b style={{ color: COLOR[r.status] }}>{r.status}</b> {r.summary}</span>, Math.round(r.ms / 1000), r.aiCalls])} /></div>
      </>}
    </div>
  );
}
