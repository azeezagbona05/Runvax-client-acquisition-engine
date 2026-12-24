'use client';

import { useState } from 'react';
import { Data, Header, Notice, RangePicker, Table, TableMissing, inputStyle, num, useAction, useAdminData } from '@/components/growth/ui';
import type { Section } from '@/lib/growth/metrics';
import type { referringSites } from '@/lib/growth/links';

interface Link { id: string; domain: string; url: string; target: string; kind: string; status: string; notes: string | null; lastCheckedAt: string | null; foundOnPage: boolean | null }
interface Payload { referrals: Section<Awaited<ReturnType<typeof referringSites>>>; links: Link[]; tableMissing: boolean; kinds: string[]; statuses: string[] }
const nice = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export default function BacklinkAuthorityPage() {
  const [days, setDays] = useState(90);
  const { data, error, loading, reload } = useAdminData<Payload>(`/api/growth/links?days=${days}`);
  const { busy, msg, setMsg, act } = useAction('/api/growth/links', reload);
  const [form, setForm] = useState({ url: '', target: '/', kind: 'other', status: 'idea', notes: '' });

  async function check(id: string) {
    const r = await act<{ found: boolean; follow: boolean }>(`check:${id}`, { action: 'check', id });
    if (r) setMsg(r.found ? `Link found${r.follow ? '' : ', but it is marked nofollow or sponsored, so it passes little or no ranking value'}.` : 'No link to RUNVAX was found on that page. If the page builds links with scripts, check it by eye.');
  }

  return (
    <div className="gc-page">
      <Header title="Backlink & Authority" right={<RangePicker days={days} set={setDays} loading={loading} reload={() => void reload()} options={[28, 90]} />}>
        Sites that send visitors, and the links you are working to earn.
      </Header>
      <Notice>No backlink provider is connected, so there is no list of every link to RUNVAX and no authority score. Google Search Console shows some under <b>Links</b>, but Google offers no way to read that here.</Notice>
      {error && <Notice>{error}</Notice>}
      {msg && <Notice>{msg}</Notice>}
      {data && <>
        <h2 className="gc-h2">Websites that sent visitors</h2>
        <Data of={data.referrals} name="Visitor tracking">{(r) => <div className="gc-card"><Table head={['Website', 'Visitors', 'Landed on']} empty="No referrals recorded in this period." rows={r.map((x) => [x.host, num(x.visitors), x.landings.join(', ')])} /></div>}</Data>

        <h2 className="gc-h2">Link register</h2>
        {data.tableMissing ? <TableMissing /> : <>
          <form onSubmit={(e) => { e.preventDefault(); void act('add', { action: 'add', ...form }).then((r) => { if (r) setForm({ url: '', target: '/', kind: 'other', status: 'idea', notes: '' }); }); }} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            <input aria-label="Page that links or should link" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://site.com/page that links, or should" style={{ ...inputStyle, flex: 2, minWidth: 240 }} />
            <input aria-label="Our page" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} placeholder="/ (our page)" style={{ ...inputStyle, width: 120 }} />
            <select aria-label="Kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} style={inputStyle}>{data.kinds.map((k) => <option key={k} value={k}>{nice(k)}</option>)}</select>
            <select aria-label="Status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} style={inputStyle}>{data.statuses.map((k) => <option key={k} value={k}>{nice(k)}</option>)}</select>
            <input aria-label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Notes (contact, what was agreed)" style={{ ...inputStyle, flex: 1, minWidth: 180 }} />
            <button type="submit" className="gc-btn" disabled={!!busy || !form.url.trim()}>Add</button>
          </form>
          <div className="gc-card">
            <Table head={['Page', 'Our page', 'Kind', 'Status', 'Last check', '']} empty="Nothing recorded yet." rows={data.links.map((l) => [
              <div key="u" style={{ textAlign: 'left' }}><a className="gc-link" href={l.url} target="_blank" rel="noreferrer noopener">{l.domain}</a>{l.notes && <div className="gc-muted">{l.notes}</div>}</div>,
              l.target, nice(l.kind),
              <select key="s" aria-label={`Status of ${l.domain}`} value={l.status} disabled={!!busy} onChange={(e) => void act('status', { action: 'status', id: l.id, status: e.target.value })} style={inputStyle}>{data.statuses.map((k) => <option key={k} value={k}>{nice(k)}</option>)}</select>,
              l.lastCheckedAt ? `${l.foundOnPage ? 'Found' : 'Not found'} ${l.lastCheckedAt.slice(0, 10)}` : 'Never',
              <span key="b" style={{ whiteSpace: 'nowrap' }}><button type="button" className="gc-btn" disabled={!!busy} onClick={() => void check(l.id)}>{busy === `check:${l.id}` ? 'Checking…' : 'Check'}</button> <button type="button" className="gc-btn" disabled={!!busy} onClick={() => { if (confirm('Remove this entry?')) void act('remove', { action: 'remove', id: l.id }); }}>Remove</button></span>,
            ])} />
          </div>
          <p className="gc-muted" style={{ marginTop: 8 }}>Do not pay for links or trade them in bulk: search engines penalise it.</p>
        </>}
      </>}
    </div>
  );
}
