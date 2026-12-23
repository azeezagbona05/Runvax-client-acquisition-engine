'use client';

import { useState } from 'react';
import { Loader2, Sparkles, X } from 'lucide-react';
import { Card } from './ui';
import { INDUSTRIES, activeCount, type ProspectFilters } from '@/lib/prospecting/capabilities';
import type { Interpretation } from '@/lib/prospecting/interpret';

type Reply = Interpretation & { peopleReady: boolean };
const LEVEL_LABEL: Record<string, string> = { c_level: 'C-level', vp_level: 'VP', director_level: 'Director', manager_level: 'Manager', staff: 'Staff' };
const EXAMPLE = 'Managing directors of real estate companies in Lagos with 10–200 employees';

/**
 * Describe the customers you want; the AI proposes filters; you review and edit them; only then do they fill the search form.
 * It never searches by itself, and it lists every part of the request that cannot be run instead of pretending it can.
 */
export default function ProspectAiSearch({ onApply }: { onApply: (f: ProspectFilters) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reply, setReply] = useState<Reply | null>(null);
  const [filters, setFilters] = useState<ProspectFilters>({});

  const run = async () => {
    setBusy(true); setError(''); setReply(null);
    try {
      const res = await fetch('/api/client-acquisition/prospecting/interpret', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      const j = await res.json().catch(() => ({})) as Reply & { error?: string };
      if (!res.ok) { setError(j.error ?? 'Could not read that request.'); return; }
      setReply(j); setFilters(j.filters);
    } catch { setError('Could not reach the service.'); } finally { setBusy(false); }
  };
  const drop = (k: keyof ProspectFilters) => setFilters((f) => { const n = { ...f }; delete n[k]; return n; });
  const chip = (key: keyof ProspectFilters, label: string) => (
    <span key={key} className="acq-pill acq-pill-gray" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      {label}
      <button type="button" aria-label={`Remove ${label}`} onClick={() => drop(key)} style={{ display: 'inline-flex' }}><X size={12} /></button>
    </span>
  );
  const people = reply?.mode === 'people';
  const peopleOnly = people ? [filters.levels?.length ? `Seniority: ${filters.levels.map((l) => LEVEL_LABEL[l] ?? l).join(', ')}` : '', filters.jobTitles?.length ? `Titles: ${filters.jobTitles.join(', ')}` : '', filters.sizes?.length ? `Size: ${filters.sizes.join(', ')}` : '', filters.keywords?.length ? `Keywords: ${filters.keywords.join(', ')}` : ''].filter(Boolean) : [];

  return (
    <Card title="Describe your ideal prospects">
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim().length >= 5) void run(); }} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <label className="sr-only" htmlFor="pai-text">Describe who you want to reach</label>
        <input id="pai-text" className="acq-input" style={{ flex: '1 1 320px' }} value={text} maxLength={600} onChange={(e) => setText(e.target.value)} placeholder={EXAMPLE} autoComplete="off" />
        <button className="acq-btn acq-btn-primary" type="submit" disabled={busy || text.trim().length < 5}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} Interpret</button>
      </form>
      {error && <p role="alert" className="acq-warn" style={{ marginTop: 10 }}>{error}</p>}
      {reply && (
        <div style={{ marginTop: 14, display: 'grid', gap: 10 }}>
          <div style={{ fontSize: 12.5, fontWeight: 600, color: '#64748b' }}>Filters I understood ({activeCount(filters)}). Review and edit before using them.</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label className="sr-only" htmlFor="pai-ind">Industry</label>
            <select id="pai-ind" className="acq-select" style={{ width: 'auto', minWidth: 200 }} value={filters.industry ?? ''} onChange={(e) => setFilters((f) => ({ ...f, industry: e.target.value || undefined }))}>
              <option value="">Any industry</option>
              {INDUSTRIES.companies.map((i) => <option key={i} value={i}>{i}</option>)}
            </select>
            <label className="sr-only" htmlFor="pai-loc">Place</label>
            <input id="pai-loc" className="acq-input" style={{ width: 200 }} placeholder="Place" value={filters.location?.locality ?? ''} onChange={(e) => setFilters((f) => ({ ...f, location: e.target.value.trim() ? { locality: e.target.value, type: f.location?.type ?? 'state' } : undefined }))} />
            {filters.location && chip('location', `${filters.location.locality} (${filters.location.type})`)}
          </div>
          {peopleOnly.length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {peopleOnly.map((l) => <span key={l} className="acq-pill acq-pill-gray">{l}</span>)}
              <span className="acq-faint" style={{ fontSize: 12 }}>These apply to people search.</span>
            </div>
          )}
          {people && !reply.peopleReady && (
            <p className="acq-notice" role="status" style={{ margin: 0 }}>People search needs your own Apollo API key (Integrations). Until it is connected, this searches businesses by industry and place. Titles, seniority and size are kept above for when it is.</p>
          )}
          {people && reply.peopleReady && (
            <p className="acq-notice" role="status" style={{ margin: 0 }}>These filters also fill the people search below. Press Search people there to run it.</p>
          )}
          {reply.unsupported.length > 0 && (
            <div className="acq-notice" role="status" style={{ margin: 0 }}>
              <b>Not available, so not applied:</b>
              <ul style={{ margin: '4px 0 0 18px' }}>{reply.unsupported.map((u) => <li key={u.ask}>{u.ask}: {u.reason}</li>)}</ul>
            </div>
          )}
          {reply.notes.map((n) => <p key={n} className="acq-faint" style={{ margin: 0, fontSize: 12 }}>{n}</p>)}
          <div><button type="button" className="acq-btn acq-btn-primary" disabled={!activeCount(filters)} onClick={() => onApply(filters)}>Use these filters</button> <span className="acq-faint" style={{ fontSize: 12 }}>This fills the search form below. Nothing is searched until you press Find.</span></div>
        </div>
      )}
    </Card>
  );
}
