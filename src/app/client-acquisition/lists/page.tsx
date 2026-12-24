'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, Linkedin, Loader2, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useAcq } from '@/components/acq/AcqProvider';
import { Card, EmptyState } from '@/components/acq/ui';
import EnrichPanel from '@/components/acq/EnrichPanel';

type ListRow = { id: string; name: string; description: string | null; count: number; updatedAt: string };
type Item = { id: string; kind: string; name: string; title: string | null; company: string | null; website: string | null; email: string | null; emailStatus: string | null; emailBasis: string | null; phone: string | null; linkedinUrl: string | null; source: string };
type Detail = { list: { id: string; name: string }; canWrite: boolean; total: number; page: number; pageSize: number; items: Item[] };
const STATUS: Record<string, { label: string; tone: string }> = { verified: { label: 'Verified', tone: 'acq-pill-green' }, unverified: { label: 'Not verified', tone: 'acq-pill-amber' }, invalid: { label: 'Invalid', tone: 'acq-pill-red' } };

/** Saved lead lists of the organization: review, remove, export, and start a campaign from one. */
export default function LeadListsPage() {
  const { data } = useAcq();
  const [lists, setLists] = useState<ListRow[] | null>(null);
  const [open, setOpen] = useState('');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState('');
  const [includeUnverified, setIncludeUnverified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadLists = useCallback(() => fetch('/api/client-acquisition/lead-lists').then((r) => r.json()).then((j: { lists?: ListRow[] }) => setLists(j.lists ?? [])).catch(() => setError('Could not load your lists.')), []);
  const loadDetail = useCallback(async () => {
    if (!open) { setDetail(null); return; }
    const res = await fetch(`/api/client-acquisition/lead-lists/${open}?page=${page}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`);
    if (res.ok) setDetail(await res.json() as Detail); else setError('Could not load that list.');
  }, [open, page, q]);
  useEffect(() => { void loadLists(); }, [loadLists]);
  useEffect(() => { void loadDetail(); }, [loadDetail]);

  const removeSelected = async () => {
    if (!picked.size || !window.confirm(`Remove ${picked.size} from this list? They stay in any campaign they were already added to.`)) return;
    const res = await fetch(`/api/client-acquisition/lead-lists/${open}/items`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: Array.from(picked) }) });
    if (res.ok) { setPicked(new Set()); void loadDetail(); void loadLists(); } else setError('Could not remove them.');
  };
  const toCampaign = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await fetch(`/api/client-acquisition/lead-lists/${open}/campaign`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ campaignId: target, includeUnverified }) });
      const j = await res.json().catch(() => ({})) as { added?: number; duplicates?: number; optedOut?: number; bounced?: number; heldBack?: number; withoutEmail?: number; error?: string };
      if (!res.ok) { setError(j.error ?? 'Could not add them.'); return; }
      setNotice(`Added ${j.added ?? 0} to the campaign. Left out: ${j.duplicates ?? 0} already there, ${(j.optedOut ?? 0) + (j.bounced ?? 0)} unsubscribed or bounced, ${j.heldBack ?? 0} not verified or invalid, ${j.withoutEmail ?? 0} with no email. Nothing is sent until you run the campaign.`);
    } catch { setError('Could not add them.'); } finally { setBusy(false); }
  };

  const campaigns = data?.campaigns ?? [];
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}>
        <h1 className="acq-page-title">Saved lists</h1>
        <p className="acq-sub" style={{ marginTop: 2 }}>Prospects you saved from Find Prospects, shared with your organization. <Link href="/client-acquisition/leads" style={{ textDecoration: 'underline' }}>Campaign leads</Link> are listed separately.</p>
      </div>
      {error && <p role="alert" className="acq-warn">{error}</p>}
      {notice && <div className="acq-notice" role="status">{notice}</div>}
      {!open && (
        <Card>
          {lists === null ? <p className="acq-sub">Loading…</p> : lists.length === 0
            ? <EmptyState title="No saved lists yet" body="Select prospects in Find Prospects and choose “Save to a list”." />
            : <table className="acq-table acq-rt"><thead><tr><th>List</th><th>Prospects</th><th>Updated</th></tr></thead><tbody>
                {lists.map((l) => <tr key={l.id}><td data-primary><button type="button" className="acq-btn acq-btn-sm" onClick={() => { setOpen(l.id); setPage(1); setQ(''); setPicked(new Set()); }}>{l.name}</button></td><td data-label="Prospects">{l.count.toLocaleString('en-US')}</td><td className="acq-muted" data-label="Updated">{new Date(l.updatedAt).toLocaleDateString()}</td></tr>)}
              </tbody></table>}
        </Card>
      )}
      {open && detail && (
        <Card title={detail.list.name} right={<button type="button" className="acq-btn acq-btn-sm" onClick={() => { setOpen(''); setDetail(null); }}>All lists</button>}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
            <input className="acq-input" aria-label="Search this list" style={{ width: 220, height: 36 }} placeholder="Search this list" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
            <b style={{ fontSize: 13 }}>{detail.total.toLocaleString('en-US')} prospects</b>
            <a className="acq-btn acq-btn-sm" href={`/api/client-acquisition/lead-lists/${open}/export`}><Download size={14} /> Export CSV</a>
            {detail.canWrite && <button type="button" className="acq-btn acq-btn-sm" disabled={!picked.size} onClick={() => void removeSelected()}><Trash2 size={14} /> Remove {picked.size || ''}</button>}
            {detail.canWrite && <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <select className="acq-select" aria-label="Campaign" style={{ width: 'auto', minWidth: 180, height: 36 }} value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Choose a campaign…</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5 }}><input type="checkbox" checked={includeUnverified} onChange={(e) => setIncludeUnverified(e.target.checked)} style={{ accentColor: '#9333ea' }} /> Include unverified</label>
              <button type="button" className="acq-btn acq-btn-primary acq-btn-sm" disabled={!target || busy} onClick={() => void toCampaign()}>{busy ? <Loader2 size={14} className="animate-spin" /> : null} Add list to campaign</button>
            </span>}
          </div>
          <EnrichPanel listId={open} canWrite={detail.canWrite} onChanged={() => { void loadDetail(); void loadLists(); }} />
          {detail.items.length === 0 ? <EmptyState title="Nothing here" body="No prospects match." /> : (
            <div style={{ overflowX: 'auto' }}>
              <table className="acq-table" style={{ minWidth: 820 }}>
                <thead><tr><th style={{ width: 32 }} /><th>Name</th><th>Title</th><th>Company</th><th>Email</th><th>Phone</th><th>Source</th></tr></thead>
                <tbody>{detail.items.map((i) => {
                  const st = i.emailStatus ? STATUS[i.emailStatus] : null;
                  return (
                    <tr key={i.id}>
                      <td><input type="checkbox" aria-label={`Select ${i.name}`} checked={picked.has(i.id)} onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(i.id)) n.delete(i.id); else n.add(i.id); return n; })} style={{ accentColor: '#9333ea' }} /></td>
                      <td style={{ fontWeight: 600 }}>{i.name} {i.linkedinUrl && <a href={i.linkedinUrl} target="_blank" rel="noopener noreferrer" aria-label={`${i.name} on LinkedIn`} title="LinkedIn profile supplied by the data source"><Linkedin size={14} style={{ display: 'inline', color: '#0a66c2' }} /></a>}</td>
                      <td className="acq-muted">{i.title ?? '—'}</td><td>{i.kind === 'business' ? i.name : i.company ?? '—'}</td>
                      <td>{i.email ? <>{i.email} {st && <span className={`acq-pill ${st.tone}`}>{st.label}</span>}</> : <span className="acq-faint">No email</span>}</td>
                      <td className="acq-muted">{i.phone ?? '—'}</td><td className="acq-muted">{i.source}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'center', marginTop: 12 }}>
            <button type="button" className="acq-btn acq-btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span style={{ fontSize: 13 }}>Page {page} of {Math.max(1, Math.ceil(detail.total / detail.pageSize))}</span>
            <button type="button" className="acq-btn acq-btn-sm" disabled={page >= Math.ceil(detail.total / detail.pageSize)} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </Card>
      )}
    </div>
  );
}
