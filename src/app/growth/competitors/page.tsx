'use client';

import { useState } from 'react';
import { Stat, num, useAdminData } from '@/components/growth/ui';
import type { Competitor, Snapshot } from '@/lib/growth/competitors';

interface Row extends Competitor { snapshot: Snapshot | null }

export default function CompetitorIntelligencePage() {
  const { data, error, loading, reload } = useAdminData<{ competitors: Row[]; max: number }>('/api/growth/competitors');
  const [domain, setDomain] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  async function act(action: 'add' | 'remove' | 'refresh', d: string) {
    setBusy(`${action}:${d}`); setMsg('');
    try {
      const res = await fetch('/api/growth/competitors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, domain: d }) });
      const body = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
      if (action === 'add') setDomain('');
      await reload();
    } catch (e) { setMsg(e instanceof Error ? e.message : 'That did not work.'); }
    finally { setBusy(''); }
  }

  return (
    <div className="gc-page">
      <h1 className="gc-h1">Competitor Intelligence</h1>
      <p className="gc-muted">Watches competitors’ public home pages and sitemaps and tells you what changed since the last check. Nothing is checked automatically; press Check now.</p>
      <div className="gc-notice" style={{ marginTop: 14 }}>Only public pages are read. This does not show competitors’ traffic, rankings, backlinks or ad spend: those need a paid data provider, and none is connected. Some sites block automated visits and will show as unreachable.</div>
      {error && <div className="gc-notice" style={{ marginTop: 12 }}>{error}</div>}
      {msg && <div className="gc-notice" style={{ marginTop: 12 }}>{msg}</div>}

      <form onSubmit={(e) => { e.preventDefault(); if (domain.trim()) void act('add', domain); }} style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
        <input aria-label="Competitor website" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="competitor.com" style={{ border: '1px solid #ddd6fe', borderRadius: 10, padding: '7px 10px', fontSize: 13, minWidth: 240 }} />
        <button type="submit" className="gc-btn" disabled={!!busy || !domain.trim() || (data ? data.competitors.length >= data.max : false)}>Add competitor</button>
        {data && <span className="gc-muted" style={{ alignSelf: 'center' }}>{data.competitors.length} of {data.max}</span>}
      </form>

      {!data && loading && <p className="gc-muted" style={{ marginTop: 20 }}>Loading…</p>}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {data?.competitors.map((c) => {
          const s = c.snapshot;
          return (
            <div key={c.domain} className="gc-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div><b>{c.name}</b> <a className="gc-link" href={`https://${c.domain}`} target="_blank" rel="noreferrer">{c.domain}</a></div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="gc-btn" disabled={!!busy} onClick={() => void act('refresh', c.domain)}>{busy === `refresh:${c.domain}` ? 'Checking…' : 'Check now'}</button>
                  <button type="button" className="gc-btn" disabled={!!busy} onClick={() => { if (confirm(`Stop watching ${c.domain}?`)) void act('remove', c.domain); }}>Remove</button>
                </div>
              </div>
              {!s && <p className="gc-muted" style={{ marginTop: 8 }}>Not checked yet.</p>}
              {s?.error && <p className="gc-muted" style={{ marginTop: 8 }}>{s.error}</p>}
              {s && !s.error && <>
                <p className="gc-muted" style={{ marginTop: 6 }}>Checked {s.at.slice(0, 16).replace('T', ' ')} UTC{s.previousAt ? `, compared with ${s.previousAt.slice(0, 10)}` : ' (first check, nothing to compare yet)'}</p>
                {s.changes.length > 0 && <div className="gc-notice" style={{ marginTop: 10 }}><b>Since the last check</b><ul style={{ listStyle: 'disc', paddingLeft: 18, marginTop: 4 }}>{s.changes.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
                {s.previousAt && !s.changes.length && <p className="gc-muted" style={{ marginTop: 8 }}>No changes found since the last check.</p>}
                <div style={{ marginTop: 12, display: 'grid', gap: 4 }}>
                  <div><span className="gc-label">Title: </span>{s.title || '–'}</div>
                  <div><span className="gc-label">Headline: </span>{s.h1 || '–'}</div>
                  <div><span className="gc-label">Description: </span>{s.description || '–'}</div>
                  <div><span className="gc-label">Pricing page: </span>{s.pricingUrl ? <a className="gc-link" href={new URL(s.pricingUrl, `https://${c.domain}`).href} target="_blank" rel="noreferrer">{s.pricingUrl}</a> : 'No pricing link on the home page'}</div>
                </div>
                <div className="gc-grid" style={{ marginTop: 12 }}>
                  <Stat label="Pages in sitemap" value={s.sitemapUrls === null ? '–' : num(s.sitemapUrls)} note={s.sitemapUrls === null ? 'No readable sitemap.xml' : undefined} />
                  <Stat label="Blog or resource pages" value={s.blogUrls === null ? '–' : num(s.blogUrls)} />
                </div>
                {s.newSincePrevious.length > 0 && <details style={{ marginTop: 10 }}><summary className="gc-label" style={{ cursor: 'pointer' }}>New or updated pages ({s.newSincePrevious.length})</summary><ul style={{ marginTop: 6, fontSize: 13, display: 'grid', gap: 2 }}>{s.newSincePrevious.map((u) => <li key={u}><a className="gc-link" href={u} target="_blank" rel="noreferrer">{u.replace(/^https?:\/\//, '')}</a></li>)}</ul></details>}
              </>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
