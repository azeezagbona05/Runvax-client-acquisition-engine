'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { Stat, Table, num } from '@/components/growth/ui';
import { summarise, type PageAudit, type Severity } from '@/lib/growth/auditShared';

interface Files { robots: { status: number; mentionsSitemap: boolean; blocksEverything: boolean }; sitemap: { status: number; urls: number } }
interface Speed { performance: number | null; seo: number | null; accessibility: number | null; lcp: string | null; cls: string | null; tbt: string | null }
interface Inspection { verdict: string; coverage: string; indexed: boolean; lastCrawl: string | null; googleCanonical: string | null }
const SEV: Record<Severity, [string, string]> = { error: ['Error', '#b91c1c'], warning: ['Warning', '#b45309'], notice: ['Notice', '#6b6785'] };
const BATCH = 10;

export default function WebsiteHealthPage() {
  const [pages, setPages] = useState<PageAudit[]>([]);
  const [total, setTotal] = useState(0);
  const [files, setFiles] = useState<Files | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [finishedAt, setFinishedAt] = useState('');
  const [filter, setFilter] = useState<'all' | Severity>('all');
  const stop = useRef(false);

  const run = useCallback(async () => {
    setRunning(true); setError(''); setPages([]); setFinishedAt(''); stop.current = false;
    try {
      const f = await fetch('/api/growth/health?files=1', { cache: 'no-store' });
      if (f.status === 401 || f.status === 403) { window.location.href = '/admin/login'; return; }
      if (f.ok) setFiles(await f.json() as Files);
      let offset = 0; let all: PageAudit[] = [];
      for (;;) {
        const res = await fetch(`/api/growth/health?offset=${offset}&limit=${BATCH}`, { cache: 'no-store' });
        const body = await res.json() as { total?: number; pages?: PageAudit[]; error?: string };
        if (!res.ok || !body.pages) throw new Error(body.error ?? `The server answered ${res.status}.`);
        all = [...all, ...body.pages]; offset += BATCH;
        setPages(all); setTotal(body.total ?? 0);
        if (stop.current || offset >= (body.total ?? 0)) break;
      }
      setFinishedAt(new Date().toLocaleString());
    } catch (e) { setError(e instanceof Error ? e.message : 'The check stopped.'); }
    finally { setRunning(false); }
  }, []);

  const sum = useMemo(() => summarise(pages), [pages]);
  const rows = useMemo(() => sum.pages
    .filter((p) => p.issues.length && (filter === 'all' || p.issues.some((i) => i.severity === filter)))
    .sort((a, b) => b.issues.filter((i) => i.severity === 'error').length - a.issues.filter((i) => i.severity === 'error').length || b.issues.length - a.issues.length), [sum, filter]);

  // PageSpeed and indexing checks, one page at a time on request.
  const [path, setPath] = useState('/');
  const [busy, setBusy] = useState('');
  const [speed, setSpeed] = useState<Speed | null>(null);
  const [insp, setInsp] = useState<Inspection | null>(null);
  const [toolError, setToolError] = useState('');
  async function tool(kind: 'speed' | 'inspect') {
    setBusy(kind); setToolError(''); if (kind === 'speed') setSpeed(null); else setInsp(null);
    try {
      const res = await fetch(`/api/growth/health?${kind}=${encodeURIComponent(path.trim())}`, { cache: 'no-store' });
      const body = await res.json() as { speed?: Speed; inspection?: Inspection; error?: string };
      if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
      if (body.speed) setSpeed(body.speed); if (body.inspection) setInsp(body.inspection);
    } catch (e) { setToolError(e instanceof Error ? e.message : 'The check failed.'); }
    finally { setBusy(''); }
  }

  return (
    <div className="gc-page">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, alignItems: 'end' }}>
        <div>
          <h1 className="gc-h1">Website Health</h1>
          <p className="gc-muted">Checks every public page in the sitemap for problems that hold back search visibility.</p>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {running && <button type="button" className="gc-btn" onClick={() => { stop.current = true; }}>Stop</button>}
          <button type="button" className="gc-btn" aria-pressed={false} disabled={running} onClick={() => void run()}>{running ? `Checking ${pages.length} / ${total || '…'}` : pages.length ? 'Check again' : 'Check the site'}</button>
        </div>
      </div>
      {error && <div className="gc-notice" style={{ marginTop: 20 }}>{error}</div>}
      {!pages.length && !running && !error && <p className="gc-muted" style={{ marginTop: 20 }}>Press “Check the site”. It visits each page of the live site once, a few at a time, and takes a minute or two.</p>}

      {files && <>
        <h2 className="gc-h2">Files search engines read first</h2>
        <div className="gc-grid">
          <Stat label="robots.txt" value={files.robots.status === 200 ? 'Found' : `Status ${files.robots.status || 'unreachable'}`} note={files.robots.blocksEverything ? 'Blocks the whole site for all crawlers' : files.robots.mentionsSitemap ? 'Points to the sitemap' : 'Does not mention the sitemap'} />
          <Stat label="sitemap.xml" value={files.sitemap.status === 200 ? `${num(files.sitemap.urls)} pages` : `Status ${files.sitemap.status || 'unreachable'}`} />
        </div>
      </>}

      {pages.length > 0 && <>
        <h2 className="gc-h2">Summary{finishedAt ? ` · finished ${finishedAt}` : ''}</h2>
        <div className="gc-grid">
          <Stat label="Pages checked" value={num(sum.checked)} note={total ? `of ${num(total)} in the sitemap` : undefined} />
          <Stat label="Pages with no errors or warnings" value={num(sum.healthy)} />
          <Stat label="Errors" value={<span style={{ color: sum.errors ? '#b91c1c' : undefined }}>{num(sum.errors)}</span>} />
          <Stat label="Warnings" value={num(sum.warnings)} />
          <Stat label="Notices" value={num(sum.notices)} />
        </div>

        <h2 className="gc-h2">Issues by type</h2>
        <div className="gc-card"><Table head={['Issue', 'Level', 'Pages']} empty="No issues found." rows={sum.byIssue.map((i) => [i.message, <b key={i.code} style={{ color: SEV[i.severity][1] }}>{SEV[i.severity][0]}</b>, num(i.pages)])} /></div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'end', flexWrap: 'wrap', gap: 8 }}>
          <h2 className="gc-h2" style={{ marginBottom: 0 }}>Pages with issues</h2>
          <div style={{ display: 'flex', gap: 6 }} role="group" aria-label="Filter by level">
            {(['all', 'error', 'warning', 'notice'] as const).map((f) => <button key={f} type="button" className="gc-btn" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : SEV[f][0]}</button>)}
          </div>
        </div>
        <div className="gc-card" style={{ marginTop: 10 }}>
          <Table head={['Page', 'Status', 'Issues']} empty="No pages match." rows={rows.map((p) => [
            <a key={p.url} className="gc-link" href={p.url} target="_blank" rel="noreferrer">{p.url.replace(/^https?:\/\/[^/]+/, '') || '/'}</a>,
            p.status || 'x',
            <ul key="i" style={{ textAlign: 'left', margin: 0, paddingLeft: 16, listStyle: 'disc' }}>{p.issues.map((i, n) => <li key={n}><span style={{ color: SEV[i.severity][1], fontWeight: 700 }}>{SEV[i.severity][0]}:</span> {i.message}</li>)}</ul>,
          ])} />
        </div>
      </>}

      <h2 className="gc-h2">Check one page</h2>
      <div className="gc-card">
        <p className="gc-muted">PageSpeed uses Google’s free PageSpeed Insights (mobile). The indexing check asks Search Console what Google itself knows about the page, so it needs the Search Console connection.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <input aria-label="Page path" value={path} onChange={(e) => setPath(e.target.value)} placeholder="/pricing" style={{ border: '1px solid #ddd6fe', borderRadius: 10, padding: '7px 10px', fontSize: 13, minWidth: 220 }} />
          <button type="button" className="gc-btn" disabled={!!busy} onClick={() => void tool('speed')}>{busy === 'speed' ? 'Measuring… up to 1 minute' : 'Measure speed'}</button>
          <button type="button" className="gc-btn" disabled={!!busy} onClick={() => void tool('inspect')}>{busy === 'inspect' ? 'Asking Google…' : 'Check indexing'}</button>
        </div>
        {toolError && <div className="gc-notice" style={{ marginTop: 10 }}>{toolError}</div>}
        {speed && <div className="gc-grid" style={{ marginTop: 12 }}>
          <Stat label="Performance" value={speed.performance ?? '–'} note={`Largest paint ${speed.lcp ?? '–'}`} />
          <Stat label="SEO" value={speed.seo ?? '–'} />
          <Stat label="Accessibility" value={speed.accessibility ?? '–'} />
          <Stat label="Layout shift" value={speed.cls ?? '–'} note={`Blocking time ${speed.tbt ?? '–'}`} />
        </div>}
        {insp && <div className="gc-grid" style={{ marginTop: 12 }}>
          <Stat label="In Google’s index" value={insp.indexed ? 'Yes' : 'No'} note={insp.coverage} />
          <Stat label="Last crawled" value={insp.lastCrawl ? insp.lastCrawl.slice(0, 10) : 'Never'} />
          <Stat label="Google’s canonical" value={<span style={{ fontSize: 13, wordBreak: 'break-all' }}>{insp.googleCanonical ?? '–'}</span>} />
        </div>}
      </div>
      <p className="gc-muted" style={{ marginTop: 16 }}>Checks read the page’s HTML as the server sends it. Problems that only appear after scripts run, broken external links and backlinks are not covered.</p>
    </div>
  );
}
