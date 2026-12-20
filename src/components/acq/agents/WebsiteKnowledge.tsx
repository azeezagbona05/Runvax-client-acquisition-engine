'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Globe, Loader2, RefreshCw, Trash2 } from 'lucide-react';

interface Side { factId: string; origin: string; status: string; text: string; sourceUrl: string | null; sourceName: string }
interface Conflict { key: string; type: string; subject: string | null; sides: Side[] }
interface Learned { text: string; subject: string | null; sourceUrl: string | null; origin: string; status: string; pages: number; ids: string[] }
interface Problem { id: string; url: string; status: string; error: string | null; excluded: boolean }
interface Overview {
  source: { id: string; name: string; status: string; error: string | null; lastSuccessAt: string | null };
  scanning: boolean; running: { discovered: number; processed: number; failed: number } | null;
  readiness: { state: string; reasons: string[]; limitations: string[]; stats: { pages: number; ok: number; failed: number; chunks: number; facts: number; conflicts: number } };
  learned: Record<string, Learned[]>; conflicts: Conflict[]; problems: Problem[]; manual: Array<{ id: string; type: string; subject: string | null; text: string; sourceId: string }>;
}
const TYPES: Array<[string, string]> = [['business_name', 'Business name'], ['description', 'What you do'], ['phone', 'Phone'], ['email', 'Email'], ['address', 'Address'], ['hours', 'Opening hours'], ['service', 'A service'], ['price', 'A price'], ['policy', 'A policy'], ['booking', 'Booking'], ['faq', 'A question and answer']];
const LABEL = Object.fromEntries(TYPES.concat([['product', 'Products'], ['team', 'Team']])) as Record<string, string>;
const WHY: Record<string, string> = { failed: 'Could not be read', robots_blocked: 'Your site asks readers to skip it', gone: 'No longer on your site', insufficient: 'Not enough readable text', deferred: 'Waiting to be processed' };
const api = (path: string, body?: unknown) => fetch(`/api/client-acquisition/knowledge${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });

/**
 * What happens after the owner enters a website address: RUNVAX reads it (progress shown), then the owner reviews what it learned,
 * settles any disagreement between their own details and the site, and sees which pages could not be read. While a read is queued this
 * component asks the server to do a slice of it (one request at a time), so a first read finishes without waiting for a scheduled job.
 */
export default function WebsiteKnowledge({ id, onFactSource }: { id: string; onFactSource?: (sourceId: string) => void }) {
  const [o, setO] = useState<Overview | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(''); const [note, setNote] = useState('');
  const driving = useRef(false); const alive = useRef(true);
  const [fact, setFact] = useState({ type: 'hours', subject: '', text: '' });
  const load = useCallback(async () => { const r = await api(`/${id}/site`); const j = await r.json().catch(() => ({})); if (!alive.current) return null; if (!r.ok) { setErr(j.error || 'Could not load this website.'); return null; } setErr(''); setO(j); return j as Overview; }, [id]);

  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [load]);
  // While a read is waiting or running, do a slice of it, then look again. One at a time.
  useEffect(() => {
    if (!o?.scanning || driving.current) return; driving.current = true;
    (async () => { try { await api(`/${id}/site`, { action: 'run' }); } catch { /* the next poll shows the state */ } await new Promise((res) => setTimeout(res, 2500)); /* never hammer the server when there is nothing to do yet */ driving.current = false; if (alive.current) await load(); })();
  }, [o, id, load]);

  async function act(key: string, path: string, body: unknown, done?: string) {
    setBusy(key); setNote(''); setErr('');
    const r = await api(path, body); const j = await r.json().catch(() => ({})); setBusy('');
    if (!r.ok) { setErr(j.error || 'That did not work.'); return false; }
    if (done) setNote(done); if (j.sourceId && onFactSource) onFactSource(j.sourceId); await load(); return true;
  }
  async function dismissAll(ids: string[]) { for (const fid of ids) { if (!(await act('n' + fid, '/facts', { action: 'dismiss', id: fid }))) return; } setNote('Removed. The receptionist will not use it.'); }
  if (err && !o) return <p role="alert" className="acq-notice" style={{ color: '#b91c1c', fontSize: 13 }}>{err}</p>;
  if (!o) return <p className="acq-sub" style={{ fontSize: 13 }}><Loader2 size={14} className="animate-spin" style={{ display: 'inline', marginRight: 6 }} />Loading…</p>;

  const r = o.running; const s = o.source; const reading = o.scanning || s.status === 'pending' || s.status === 'scanning';
  const learnedTypes = Object.keys(o.learned);
  return (
    <div style={{ display: 'grid', gap: 14 }} aria-live="polite">
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <b style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Globe size={18} style={{ color: '#7e22ce' }} />{s.name}</b>
        <span style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="acq-btn acq-btn-sm" disabled={!!busy || reading} onClick={() => void act('rescan', `/${id}/site`, { action: 'rescan' }, 'Reading it again.')}>{busy === 'rescan' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Read again</button>
          {o.problems.some((p) => p.status === 'failed' || p.status === 'robots_blocked') && <button type="button" className="acq-btn acq-btn-sm" disabled={!!busy || reading} onClick={() => void act('retry', `/${id}/site`, { action: 'retry_failed' }, 'Trying the failed pages again.')}>Retry failed pages</button>}
        </span>
      </div>
      {err && <p role="alert" className="acq-notice" style={{ color: '#b91c1c', fontSize: 13 }}>{err}</p>}
      {note && <p role="status" className="acq-notice" style={{ color: '#166534', fontSize: 13 }}>{note}</p>}

      {reading && <div className="acq-notice" style={{ fontSize: 13.5 }}><Loader2 size={14} className="animate-spin" style={{ display: 'inline', marginRight: 6 }} />
        {r ? `Reading your website: ${r.processed} of ${r.discovered || '…'} pages done${r.failed ? `, ${r.failed} could not be read` : ''}.` : 'Finding the pages on your website…'}
        <span className="acq-faint" style={{ display: 'block', fontSize: 12 }}>You can keep this window open or come back later. Your receptionist starts using it as soon as the first read finishes.</span></div>}

      {!reading && s.status === 'failed' && <div role="alert" className="acq-notice" style={{ fontSize: 13.5, color: '#b91c1c' }}><AlertTriangle size={14} style={{ display: 'inline', marginRight: 6 }} /><b>We could not learn from this website.</b> {s.error}
        <span style={{ display: 'block', color: '#334155' }}>You can upload documents (PDF, price list, FAQs) or write what the receptionist should know instead. Nothing is guessed in the meantime.</span></div>}
      {!reading && s.status === 'needs_review' && <div className="acq-notice" style={{ fontSize: 13.5 }}><AlertTriangle size={14} style={{ display: 'inline', marginRight: 6 }} /><b>Read, with gaps.</b> {o.readiness.reasons.join(' ')}</div>}
      {!reading && s.status === 'ready' && <div className="acq-notice" style={{ fontSize: 13.5, color: '#166534' }}><Check size={14} style={{ display: 'inline', marginRight: 6 }} />Learned from {o.readiness.stats.ok} page{o.readiness.stats.ok === 1 ? '' : 's'}.</div>}
      {s.error && s.status !== 'failed' && <p className="acq-faint" style={{ fontSize: 12.5 }}>{s.error}</p>}
      {!reading && o.readiness.limitations.length > 0 && <ul className="acq-sub" style={{ fontSize: 13, paddingLeft: 18, display: 'grid', gap: 2 }}>{o.readiness.limitations.map((l) => <li key={l}>{l}</li>)}</ul>}

      {o.conflicts.length > 0 && <section aria-label="Details that disagree" style={{ display: 'grid', gap: 8 }}>
        <b style={{ fontSize: 14 }}>These details disagree. Your own version is used until you choose.</b>
        {o.conflicts.map((c) => <div key={c.key} style={{ border: '1px solid #fde68a', background: '#fffbeb', borderRadius: 12, padding: 10, display: 'grid', gap: 6 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{LABEL[c.type] ?? c.type}{c.subject ? ` · ${c.subject}` : ''}</span>
          {c.sides.map((x) => <div key={x.factId} style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', fontSize: 13 }}>
            <span><b>{x.origin === 'manual' ? 'You wrote' : 'Your website says'}:</b> {x.text}{x.sourceUrl && x.origin !== 'manual' ? <span className="acq-faint"> ({x.sourceUrl.replace(/^https?:\/\//, '')})</span> : null}</span>
            <button type="button" className="acq-btn acq-btn-sm" disabled={!!busy} onClick={() => void act('r' + x.factId, '/facts', { action: 'resolve', key: c.key, keep: x.factId }, 'Saved. The receptionist will use that one.')}>Use this</button>
          </div>)}
        </div>)}
      </section>}

      {learnedTypes.length > 0 && <details open={!reading}><summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>What your receptionist learned</summary>
        <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>{learnedTypes.map((t) => <div key={t}><div className="acq-faint" style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '.04em' }}>{LABEL[t] ?? t}</div>
          {o.learned[t].slice(0, 8).map((x, i) => <div key={i} style={{ fontSize: 13.5, display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'baseline' }}>
            <span>{x.subject ? <b>{x.subject}: </b> : null}{x.text}{x.status === 'needs_review' ? <em style={{ color: '#b45309' }}> (needs your review)</em> : null}</span>
            <span className="acq-faint" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }}>{x.origin === 'manual' ? 'from you' : 'from your website'}{x.origin !== 'manual' && <button type="button" className="acq-link" style={{ marginLeft: 8, fontSize: 11.5 }} aria-label={`Not right: ${x.text}`} disabled={!!busy} onClick={() => void dismissAll(x.ids)}>Not right</button>}</span></div>)}</div>)}</div></details>}

      {o.problems.length > 0 && <details><summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>Pages that were skipped or could not be read ({o.problems.length})</summary>
        <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>{o.problems.slice(0, 40).map((p) => <div key={p.id} style={{ fontSize: 13, display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.url.replace(/^https?:\/\//, '')}<span className="acq-faint"> · {p.excluded ? 'You turned it off' : WHY[p.status] ?? p.status}</span></span>
          <button type="button" className="acq-btn acq-btn-sm" disabled={!!busy} onClick={() => void act('x' + p.id, `/${id}/site`, { action: p.excluded ? 'include' : 'exclude', pageId: p.id })}>{p.excluded ? 'Use this page' : 'Skip this page'}</button></div>)}</div></details>}

      <details><summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>Add or correct a detail yourself</summary>
        <p className="acq-faint" style={{ fontSize: 12.5, margin: '6px 0' }}>What you write here always wins over what the website says.</p>
        {o.manual.map((m) => <div key={m.id} style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', fontSize: 13.5 }}><span><b>{LABEL[m.type] ?? m.type}{m.subject ? ` · ${m.subject}` : ''}:</b> {m.text}</span>
          <button type="button" className="acq-icon-btn" aria-label={`Remove ${m.text}`} disabled={!!busy} onClick={() => void act('d' + m.id, '/facts', { action: 'remove', id: m.id })}><Trash2 size={14} /></button></div>)}
        <form style={{ display: 'grid', gap: 8, marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); void act('add', '/facts', { action: 'add', ...fact }, 'Added.').then((ok) => { if (ok) setFact({ ...fact, subject: '', text: '' }); }); }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <select aria-label="Kind of detail" className="acq-select" value={fact.type} onChange={(e) => setFact({ ...fact, type: e.target.value })}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <input aria-label="What it is about (for example the service name)" className="acq-input" style={{ flex: 1, minWidth: 160 }} placeholder="About (optional), e.g. Check-up" maxLength={160} value={fact.subject} onChange={(e) => setFact({ ...fact, subject: e.target.value })} />
          </div>
          <input aria-label="The detail" className="acq-input" placeholder="e.g. Check-up costs £45" maxLength={400} value={fact.text} onChange={(e) => setFact({ ...fact, text: e.target.value })} />
          <div><button type="submit" className="acq-btn acq-btn-sm" disabled={!!busy || fact.text.trim().length < 2}>{busy === 'add' ? <Loader2 size={13} className="animate-spin" /> : null} Add detail</button></div>
        </form></details>
      <p className="acq-faint" style={{ fontSize: 12 }}>To try it, ask the receptionist a question in the preview next to the setup. It says which of your sources it used.</p>
    </div>
  );
}
