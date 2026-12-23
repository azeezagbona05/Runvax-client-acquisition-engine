'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { Bot, Loader2, Play, Square, X } from 'lucide-react';
import { Card } from './ui';
import SaveToList from './SaveToList';
import EnrichPanel from './EnrichPanel';
import type { ProspectFilters } from '@/lib/prospecting/capabilities';
import { applySuggestion, clampTarget, MAX_TARGET, MIN_TARGET, type AgentPlan, type Strategy } from '@/lib/prospecting/agent/plan';
import { runPlan, PAGE_SIZE, type Candidate, type RunReport, type SearchFn } from '@/lib/prospecting/agent/run';

const EXAMPLE = 'I sell ERP software to manufacturing businesses in Nigeria. Find 200 suitable companies and identify their operations directors, managing directors or IT directors.';
const nameOf = (c: Candidate) => [c.hit.firstName, c.hit.lastNameMasked].filter(Boolean).join(' ') || 'Unnamed';
const STATE_TEXT: Record<string, string> = { waiting: 'Waiting', running: 'Searching…', done: 'Done', failed: 'Stopped', skipped: 'Not needed' };

/** The search the runner uses: the same people-search endpoint as the manual panel, 100 per page, on the user's own Apollo key. */
const search: SearchFn = async (filters: ProspectFilters, page: number) => {
  try {
    const res = await fetch('/api/client-acquisition/prospecting/people-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filters, page, perPage: PAGE_SIZE }) });
    const j = await res.json().catch(() => ({})) as { hits?: RunReport['candidates'][number]['hit'][]; total?: number | null; error?: string; needsKey?: boolean };
    if (!res.ok) return { ok: false, status: res.status, message: j.error ?? 'Search failed.', needsKey: j.needsKey };
    return { ok: true, data: { hits: j.hits ?? [], total: j.total ?? null } };
  } catch { return { ok: false, status: 0, message: 'Could not reach the service.' }; }
};

export default function ProspectingAgent({ onSaved }: { onSaved: (msg: string) => void }) {
  const [objective, setObjective] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  const [peopleReady, setPeopleReady] = useState(true);
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [target, setTarget] = useState(100);
  const [report, setReport] = useState<RunReport | null>(null);
  const [running, setRunning] = useState(false);
  const [showWeak, setShowWeak] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [savedList, setSavedList] = useState<string | null>(null);
  const canceled = useRef(false);

  const makePlan = async () => {
    setBusy(true); setError(''); setPlan(null); setReport(null); setPicked(new Set()); setSavedList(null);
    try {
      const res = await fetch('/api/client-acquisition/prospecting/agent/plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ objective }) });
      const j = await res.json().catch(() => ({})) as { plan?: AgentPlan; peopleReady?: boolean; error?: string };
      if (!res.ok || !j.plan) { setError(j.error ?? 'Could not make a plan.'); return; }
      setPlan(j.plan); setStrategies(j.plan.strategies); setTarget(j.plan.target); setPeopleReady(j.peopleReady !== false);
    } catch { setError('Could not reach the service.'); } finally { setBusy(false); }
  };

  const setTitles = (id: string, text: string) => setStrategies((all) => all.map((s) => s.id === id ? { ...s, filters: { ...s.filters, jobTitles: text.split(',').map((x) => x.trim()).filter(Boolean) } } : s));
  const drop = (id: string) => setStrategies((all) => all.filter((s) => s.id !== id));

  const run = async () => {
    canceled.current = false; setRunning(true); setError(''); setPicked(new Set()); setSavedList(null);
    try {
      const r = await runPlan({ strategies, target, search, onProgress: setReport, isCanceled: () => canceled.current });
      setReport(r);
      if (r.stopped === 'error') setError(r.message);
    } finally { setRunning(false); }
  };

  const good = report ? report.candidates.filter((c) => c.fit !== 'weak') : [];
  const shown = report ? (showWeak ? report.candidates : good) : [];
  const counts = report ? { strong: report.candidates.filter((c) => c.fit === 'strong').length, possible: report.candidates.filter((c) => c.fit === 'possible').length, weak: report.candidates.filter((c) => c.fit === 'weak').length } : null;
  const listItems = () => shown.filter((c) => picked.has(c.hit.providerId)).map((c) => ({ kind: 'person', name: nameOf(c), title: c.hit.title ?? undefined, company: c.hit.company.name ?? undefined, source: 'apollo', sourceRef: c.hit.providerId }));
  const pct = report ? Math.min(100, Math.round((good.length / report.target) * 100)) : 0;

  return (
    <Card title="Prospecting Agent">
      <p className="acq-faint" style={{ margin: '0 0 8px', fontSize: 12.5 }}>Describe what you sell and who to reach. The agent plans the searches, you review the plan, then it runs it and grades the people it finds. It never invents a prospect and never sends anything.</p>
      <form onSubmit={(e) => { e.preventDefault(); if (objective.trim().length >= 15) void makePlan(); }} style={{ display: 'grid', gap: 8 }}>
        <label className="sr-only" htmlFor="pa-obj">Your objective</label>
        <textarea id="pa-obj" className="acq-input" rows={3} maxLength={800} value={objective} onChange={(e) => setObjective(e.target.value)} placeholder={EXAMPLE} style={{ resize: 'vertical' }} />
        <div><button className="acq-btn acq-btn-primary" type="submit" disabled={busy || running || objective.trim().length < 15}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Bot size={16} />} Make a plan</button></div>
      </form>
      {error && <p role="alert" className="acq-warn" style={{ marginTop: 10 }}>{error}{/Apollo key/i.test(error) && <> <Link href="/client-acquisition/integrations" style={{ textDecoration: 'underline' }}>Open Integrations</Link>.</>}</p>}

      {plan && (
        <div style={{ marginTop: 14, display: 'grid', gap: 12 }} aria-label="Plan">
          <div>
            <b style={{ fontSize: 13 }}>Who buys</b>
            <p style={{ margin: '2px 0 0', fontSize: 13 }}>{plan.icp.summary || 'No summary was given.'}{plan.icp.buyerRoles.length > 0 && <> Likely buyers: {plan.icp.buyerRoles.join(', ')}.</>}</p>
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            <b style={{ fontSize: 13 }}>Searches ({strategies.length})</b>
            {strategies.map((s, i) => (
              <div key={s.id} style={{ border: '1px solid #ede9fe', background: '#faf8ff', borderRadius: 8, padding: 10, fontSize: 13 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><b>{i + 1}. {s.name}</b><span className="acq-faint" style={{ flex: 1 }}>{s.why}</span>
                  {strategies.length > 1 && !running && <button type="button" aria-label={`Remove ${s.name}`} onClick={() => drop(s.id)}><X size={14} /></button>}</div>
                <div className="acq-muted" style={{ marginTop: 4 }}>
                  {[s.filters.location ? `Place: ${s.filters.location.locality}` : '', s.filters.levels?.length ? `Seniority: ${s.filters.levels.join(', ')}` : '', s.filters.sizes?.length ? `Size: ${s.filters.sizes.join(', ')}` : '', s.filters.keywords?.length ? `Keywords: ${s.filters.keywords.join(', ')}` : '', s.filters.industry ? `Industry: ${s.filters.industry}` : ''].filter(Boolean).join(' · ') || 'No other filters.'}
                </div>
                <label style={{ display: 'block', marginTop: 6, fontSize: 12 }}>Job titles (comma separated)
                  <input className="acq-input" disabled={running} style={{ marginTop: 2 }} value={(s.filters.jobTitles ?? []).join(', ')} onChange={(e) => setTitles(s.id, e.target.value)} />
                </label>
                {s.notes.map((n) => <div key={n} className="acq-faint" style={{ fontSize: 12, marginTop: 4 }}>{n}</div>)}
              </div>
            ))}
          </div>
          {plan.suggestions.length > 0 && (
            <div style={{ fontSize: 13 }}><b>Suggested additions</b>
              <ul style={{ margin: '4px 0 0', paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 4 }}>
                {plan.suggestions.map((sg) => (
                  <li key={sg.reason}>{sg.reason}: {[...(sg.patch.jobTitles ?? []), ...(sg.patch.levels ?? []), ...(sg.patch.keywords ?? [])].join(', ')} {strategies[0] && !running && <button type="button" className="acq-btn acq-btn-sm" onClick={() => setStrategies((all) => all.map((s, i) => i === 0 ? { ...s, filters: applySuggestion(s.filters, sg.patch) } : s))}>Add to search 1</button>}</li>
                ))}
              </ul>
            </div>
          )}
          {plan.unsupported.length > 0 && (
            <div className="acq-notice" role="status" style={{ margin: 0 }}><b>Not available, so not searched:</b><ul style={{ margin: '4px 0 0 18px' }}>{plan.unsupported.map((u) => <li key={u.ask}>{u.ask}: {u.reason}</li>)}</ul></div>
          )}
          {plan.assumptions.length > 0 && <div className="acq-faint" style={{ fontSize: 12 }}>Assumed: {plan.assumptions.join(' ')}</div>}
          <ul className="acq-faint" style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>{plan.limits.map((l) => <li key={l}>{l}</li>)}</ul>
          {!peopleReady && <p className="acq-notice" role="status" style={{ margin: 0 }}>Running this needs your own Apollo API key. <Link href="/client-acquisition/integrations" style={{ textDecoration: 'underline' }}>Open Integrations</Link>.</p>}
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ fontSize: 13 }}>Aim for <input type="number" aria-label="Target number of people" className="acq-input" style={{ width: 90, display: 'inline-block' }} min={MIN_TARGET} max={MAX_TARGET} value={target} disabled={running} onChange={(e) => setTarget(clampTarget(Number(e.target.value)))} /> suitable people</label>
            {!running
              ? <button type="button" className="acq-btn acq-btn-primary" disabled={!strategies.length} onClick={() => void run()}><Play size={16} /> Run plan</button>
              : <button type="button" className="acq-btn" onClick={() => { canceled.current = true; }}><Square size={16} /> Stop</button>}
            <span className="acq-faint" style={{ fontSize: 12 }}>Uses no Apollo credits.</span>
          </div>
        </div>
      )}

      {report && counts && (
        <div style={{ marginTop: 14, display: 'grid', gap: 10 }} aria-label="Progress and results">
          <div role="progressbar" aria-label="Progress toward target" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} style={{ height: 6, background: '#ede9fe', borderRadius: 999, overflow: 'hidden' }}><div style={{ width: `${pct}%`, height: '100%', background: '#9333ea' }} /></div>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4, fontSize: 13 }}>
            {report.steps.map((s) => <li key={s.id}><b>{s.name}</b>: {STATE_TEXT[s.state]}{s.pages > 0 && <span className="acq-muted"> · {s.seen} read{s.total != null ? ` of ${s.total.toLocaleString('en-US')} Apollo matches` : ''}, {s.added} suitable added</span>}{s.message && <span className="acq-warn"> · {s.message}</span>}</li>)}
          </ul>
          {!running && report.message && <p role="status" className="acq-notice" style={{ margin: 0 }}>{report.message}</p>}
          <div style={{ fontSize: 13 }}><b>{good.length}</b> suitable of {report.target} aimed for · {counts.strong} strong title match, {counts.possible} fits the seniority{counts.weak > 0 && <>, {counts.weak} weak <label style={{ marginLeft: 8 }}><input type="checkbox" checked={showWeak} onChange={(e) => setShowWeak(e.target.checked)} /> show weak</label></>}</div>
          {shown.length > 0 && !running && (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button type="button" className="acq-btn acq-btn-sm" onClick={() => setPicked(new Set(shown.filter((c) => c.fit === 'strong').map((c) => c.hit.providerId)))}>Select strong matches</button>
                <button type="button" className="acq-btn acq-btn-sm" onClick={() => setPicked(new Set(shown.filter((c) => c.fit !== 'weak').map((c) => c.hit.providerId)))}>Select all suitable</button>
                <SaveToList count={picked.size} build={listItems} onError={setError} onDone={(m, listId) => { onSaved(m); setPicked(new Set()); setSavedList(listId); }} />
              </div>
              <div style={{ overflowX: 'auto', maxHeight: 420 }}>
                <table className="acq-table" style={{ minWidth: 680 }}>
                  <thead><tr><th style={{ width: 32 }} /><th>Name</th><th>Title</th><th>Company</th><th>Fit</th><th>Why</th></tr></thead>
                  <tbody>{shown.slice(0, 300).map((c) => (
                    <tr key={c.hit.providerId}>
                      <td><input type="checkbox" aria-label={`Select ${nameOf(c)}`} checked={picked.has(c.hit.providerId)} onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(c.hit.providerId)) n.delete(c.hit.providerId); else n.add(c.hit.providerId); return n; })} /></td>
                      <td>{nameOf(c)}</td><td>{c.hit.title ?? '—'}</td><td>{c.hit.company.name ?? '—'}</td>
                      <td><span className={`acq-pill ${c.fit === 'strong' ? '' : 'acq-pill-gray'}`}>{c.fit}</span></td><td className="acq-faint" style={{ fontSize: 12 }}>{c.reason}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              {savedList && <EnrichPanel key={savedList} listId={savedList} canWrite kinds={['apollo_email']} title="Next: find their emails" onChanged={() => {}} />}
              {shown.length > 300 && <p className="acq-faint" style={{ margin: 0, fontSize: 12 }}>Showing the first 300 of {shown.length}. Select all suitable still saves every one.</p>}
              <p className="acq-faint" style={{ margin: 0, fontSize: 12 }}>Surnames are masked by Apollo, and no emails are included yet. After saving, use “Look up emails with Apollo” below the table (or later from <Link href="/client-acquisition/lists" style={{ textDecoration: 'underline' }}>Saved lists</Link>). It spends your own Apollo credits and always shows the maximum first. Fit is graded from the job title only; company size, industry and place were filters of the search and are not re-checked.</p>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
