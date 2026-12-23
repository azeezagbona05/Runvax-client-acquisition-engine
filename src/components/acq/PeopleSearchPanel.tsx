'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, Search } from 'lucide-react';
import { Card } from './ui';
import SaveToList from './SaveToList';
import { LEVEL_IDS, type ProspectFilters } from '@/lib/prospecting/capabilities';

type Hit = { providerId: string; firstName: string | null; lastNameMasked: string | null; title: string | null; company: { name: string | null }; has: { email: boolean; directPhone: boolean } };
type Reply = { hits: Hit[]; page: number; perPage: number; total: number | null; notes: string[] };
const LEVEL_LABEL: Record<string, string> = { c_level: 'C-level', vp_level: 'VP', director_level: 'Director', manager_level: 'Manager', staff: 'Staff' };
const SIZES = ['Self', '1-10', '11-50', '51-200', '201-500', '501-1000', '1001-5000'];
const PER_PAGE = 25;
const nameOf = (h: Hit) => [h.firstName, h.lastNameMasked].filter(Boolean).join(' ') || 'Unnamed';

/**
 * People search through the user's own Apollo account. It runs only when the user presses Search, spends no Apollo credits,
 * and shows exactly what Apollo returns: a first name, a masked surname, a title and a company. Contact details are not part of search.
 */
export default function PeopleSearchPanel({ seed, onSaved }: { seed: { nonce: number; filters?: ProspectFilters }; onSaved: (msg: string) => void }) {
  const [titles, setTitles] = useState('');
  const [levels, setLevels] = useState<string[]>([]);
  const [sizes, setSizes] = useState<string[]>([]);
  const [place, setPlace] = useState('');
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needsKey, setNeedsKey] = useState(false);
  const [reply, setReply] = useState<Reply | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const last = useRef<ProspectFilters>({});

  useEffect(() => {
    const f = seed.filters; if (!seed.nonce || !f) return;
    setTitles((f.jobTitles ?? []).join(', ')); setLevels(f.levels ?? []); setSizes(f.sizes ?? []);
    setPlace(f.location?.locality ?? ''); setWords([f.industry, ...(f.keywords ?? [])].filter(Boolean).join(', '));
  }, [seed]);

  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const current = (): ProspectFilters => {
    const split = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
    const kw = split(words);
    return {
      ...(split(titles).length ? { jobTitles: split(titles) } : {}), ...(levels.length ? { levels: levels as ProspectFilters['levels'] } : {}), ...(sizes.length ? { sizes } : {}),
      ...(place.trim() ? { location: { locality: place.trim(), type: seed.filters?.location?.type ?? 'state' } } : {}), ...(kw.length ? { keywords: kw } : {}),
    };
  };

  const search = async (page: number, filters: ProspectFilters = current()) => {
    setBusy(true); setError(''); setNeedsKey(false);
    try {
      const res = await fetch('/api/client-acquisition/prospecting/people-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filters, page, perPage: PER_PAGE }) });
      const j = await res.json().catch(() => ({})) as Reply & { error?: string; needsKey?: boolean };
      if (!res.ok) { setError(j.error ?? 'Search failed.'); setNeedsKey(!!j.needsKey); if (j.needsKey) setReply(null); return; }
      last.current = filters; setReply(j); setPicked(new Set());
    } catch { setError('Could not reach the service.'); } finally { setBusy(false); }
  };

  const pages = reply?.total != null ? Math.min(500, Math.ceil(reply.total / PER_PAGE)) : null;
  const hits = reply?.hits ?? [];
  const listItems = () => hits.filter((h) => picked.has(h.providerId)).map((h) => ({ kind: 'person', name: nameOf(h), title: h.title ?? undefined, company: h.company.name ?? undefined, source: 'apollo', sourceRef: h.providerId }));

  return (
    <Card title="Search people (your Apollo account)">
      <form onSubmit={(e) => { e.preventDefault(); void search(1); }} style={{ display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input className="acq-input" aria-label="Job titles" style={{ flex: '1 1 260px' }} placeholder="Job titles, comma separated (Owner, Managing Director)" value={titles} maxLength={300} onChange={(e) => setTitles(e.target.value)} />
          <input className="acq-input" aria-label="Person location" style={{ width: 200 }} placeholder="Place (city, state or country)" value={place} maxLength={80} onChange={(e) => setPlace(e.target.value)} />
          <input className="acq-input" aria-label="Industry or company keywords" style={{ flex: '1 1 220px' }} placeholder="Industry or company keywords" value={words} maxLength={200} onChange={(e) => setWords(e.target.value)} />
        </div>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
          <legend className="acq-faint" style={{ fontSize: 12, marginBottom: 4 }}>Seniority</legend>
          {LEVEL_IDS.map((l) => <label key={l} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={levels.includes(l)} onChange={() => toggle(levels, setLevels, l)} /> {LEVEL_LABEL[l]}</label>)}
        </fieldset>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
          <legend className="acq-faint" style={{ fontSize: 12, marginBottom: 4 }}>Company size (employees)</legend>
          {SIZES.map((s) => <label key={s} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={sizes.includes(s)} onChange={() => toggle(sizes, setSizes, s)} /> {s}</label>)}
        </fieldset>
        <div><button className="acq-btn acq-btn-primary" type="submit" disabled={busy}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />} Search people</button> <span className="acq-faint" style={{ fontSize: 12 }}>Searching uses no Apollo credits. It does not return email addresses or phone numbers.</span></div>
      </form>

      {error && <p role="alert" className="acq-warn" style={{ marginTop: 10 }}>{error}{needsKey && <> <Link href="/client-acquisition/integrations" style={{ textDecoration: 'underline' }}>Open Integrations</Link>.</>}</p>}

      {reply && (
        <div style={{ marginTop: 14, display: 'grid', gap: 10 }}>
          {reply.notes.map((n) => <p key={n} className="acq-notice" role="status" style={{ margin: 0 }}>{n}</p>)}
          {hits.length === 0 ? <p className="acq-faint" style={{ margin: 0 }}>Apollo found nobody for these filters. Try fewer filters.</p> : (
            <>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
                <span><b>{reply.total != null ? reply.total.toLocaleString() : hits.length}</b> match{reply.total === 1 ? '' : 'es'} at Apollo{pages ? ` · page ${reply.page} of ${pages}` : ''}</span>
                <SaveToList count={picked.size} build={listItems} onError={setError} onDone={(m) => { onSaved(m); setPicked(new Set()); }} />
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table className="acq-table" style={{ minWidth: 640 }}>
                  <thead><tr>
                    <th style={{ width: 32 }}><input type="checkbox" aria-label="Select all on this page" checked={hits.length > 0 && picked.size === hits.length} onChange={(e) => setPicked(e.target.checked ? new Set(hits.map((h) => h.providerId)) : new Set())} /></th>
                    <th>Name</th><th>Title</th><th>Company</th><th>Apollo has</th>
                  </tr></thead>
                  <tbody>{hits.map((h) => (
                    <tr key={h.providerId}>
                      <td><input type="checkbox" aria-label={`Select ${nameOf(h)}`} checked={picked.has(h.providerId)} onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(h.providerId)) n.delete(h.providerId); else n.add(h.providerId); return n; })} /></td>
                      <td>{nameOf(h)}</td><td>{h.title ?? '—'}</td><td>{h.company.name ?? '—'}</td>
                      <td className="acq-faint" style={{ fontSize: 12 }}>{[h.has.email ? 'email' : '', h.has.directPhone ? 'phone' : ''].filter(Boolean).join(', ') || 'no contact listed'}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="acq-btn acq-btn-sm" disabled={busy || reply.page <= 1} onClick={() => void search(reply.page - 1, last.current)}>Previous</button>
                <button type="button" className="acq-btn acq-btn-sm" disabled={busy || (pages != null ? reply.page >= pages : hits.length < PER_PAGE)} onClick={() => void search(reply.page + 1, last.current)}>Next</button>
              </div>
              <p className="acq-faint" style={{ margin: 0, fontSize: 12 }}>Surnames are masked by Apollo at search time. "Apollo has" only says Apollo holds that contact detail; it is not shown here and nothing has been verified.</p>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
