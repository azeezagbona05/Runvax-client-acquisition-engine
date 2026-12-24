'use client';

import { useMemo, useState } from 'react';
import { Stat, Table, num, useAdminData } from '@/components/growth/ui';
import { STATUS_LABEL, STATUSES, wordCount, type Check, type ContentStatus } from '@/lib/growth/contentShared';
import type { InventoryPost, Cluster } from '@/lib/growth/contentInventory';
import type { Brief } from '@/lib/growth/contentAgent';

interface Item {
  id: string; status: ContentStatus; keyword: string; title: string; slug: string; description: string; body: string | null;
  brief: Brief | null; approvedBy: string | null; prUrl: string | null; prOpenedAt: string | null; live: boolean; updatedAt: string;
  state: { checks: Check[]; claims: string[]; factIssues: Array<{ statement: string; problem: string }> | null; factCheckedBody: string | null };
}
interface Data {
  items: Item[]; tableMissing: boolean; inventory: InventoryPost[]; clusters: Cluster[];
  performance: { status: string; missing?: string[]; message?: string };
  limit: { weekly: number; used: number }; config: { openai: boolean; github: boolean };
}
const LEVEL = { block: ['Must fix', '#b91c1c'], warn: ['Check', '#b45309'], info: ['Note', '#6b6785'] } as const;
const input = { border: '1px solid #ddd6fe', borderRadius: 10, padding: '7px 10px', fontSize: 13, width: '100%' } as const;

export default function ContentCommandCentrePage() {
  const { data, error, loading, reload } = useAdminData<Data>('/api/growth/content');
  const [tab, setTab] = useState<'pipeline' | 'library' | 'clusters'>('pipeline');
  const [openId, setOpenId] = useState<string | null>(null);
  const [keyword, setKeyword] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  async function act(action: string, id?: string, extra: Record<string, unknown> = {}) {
    setBusy(`${action}:${id ?? ''}`); setMsg('');
    try {
      const res = await fetch('/api/growth/content', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id, ...extra }) });
      const body = await res.json().catch(() => ({})) as { error?: string; id?: string; url?: string };
      if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
      await reload();
      return body;
    } catch (e) { setMsg(e instanceof Error ? e.message : 'That did not work.'); return null; }
    finally { setBusy(''); }
  }

  const item = data?.items.find((i) => i.id === openId) ?? null;
  const counts = useMemo(() => STATUSES.map((s) => [s, data?.items.filter((i) => i.status === s).length ?? 0] as const), [data]);

  return (
    <div className="gc-page">
      <h1 className="gc-h1">Content Command Centre</h1>
      <p className="gc-muted">From a search people make, to a brief, a draft, quality and fact checks, your approval, and a pull request. Nothing is published until you merge the pull request.</p>
      {error && <div className="gc-notice" style={{ marginTop: 16 }}>{error}</div>}
      {msg && <div className="gc-notice" style={{ marginTop: 12 }}>{msg}</div>}
      {!data && loading && <p className="gc-muted" style={{ marginTop: 16 }}>Loading…</p>}

      {data && <>
        {data.tableMissing && <div className="gc-notice" style={{ marginTop: 16 }}><b>The content table is not in this database yet.</b> Apply migration <code>61_growth_content</code> to use the pipeline. The library and clusters below work without it.</div>}
        {!data.config.openai && <div className="gc-notice" style={{ marginTop: 12 }}><code>OPENAI_API_KEY</code> is not set, so briefs, drafts and AI fact checks are unavailable. You can still write a draft by hand.</div>}
        {!data.config.github && <div className="gc-notice" style={{ marginTop: 12 }}><code>GITHUB_TOKEN</code> and <code>GITHUB_REPO</code> are not set, so a pull request cannot be opened.</div>}

        <div style={{ display: 'flex', gap: 6, marginTop: 18 }} role="tablist">
          {([['pipeline', 'Pipeline'], ['library', `Library (${data.inventory.length})`], ['clusters', 'Topic clusters']] as const).map(([k, l]) => <button key={k} type="button" role="tab" className="gc-btn" aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </div>

        {tab === 'pipeline' && <>
          <div className="gc-grid" style={{ marginTop: 16 }}>
            {counts.map(([s, n]) => <Stat key={s} label={STATUS_LABEL[s]} value={n} />)}
            <Stat label="Sent for review this week" value={`${data.limit.used} / ${data.limit.weekly}`} note="A weekly cap keeps the blog from filling with mass-produced posts" />
          </div>

          <form onSubmit={async (e) => { e.preventDefault(); const r = await act('create', undefined, { keyword }); if (r?.id) { setKeyword(''); setOpenId(r.id); } }} style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
            <input aria-label="Search this post should answer" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="The search this post should answer, e.g. how to follow up with a lead" style={{ ...input, flex: 1, minWidth: 260, width: 'auto' }} />
            <button type="submit" className="gc-btn" disabled={!!busy || data.tableMissing || keyword.trim().length < 3}>Add idea</button>
          </form>
          <p className="gc-muted" style={{ marginTop: 6 }}>Good ideas come from <a className="gc-link" href="/growth/keywords">Keyword Intelligence</a>: searches RUNVAX is already shown for with no post written for them.</p>

          <div className="gc-card" style={{ marginTop: 12 }}>
            <Table head={['Idea', 'Stage', 'Updated']} empty="Nothing in the pipeline yet." rows={data.items.map((i) => [
              <button key={i.id} type="button" className="gc-link" style={{ textAlign: 'left' }} onClick={() => setOpenId(i.id === openId ? null : i.id)}>{i.title}<span className="gc-muted"> · {i.keyword}</span></button>,
              i.live ? 'Live' : STATUS_LABEL[i.status],
              i.updatedAt.slice(0, 10),
            ])} />
          </div>

          {item && <ItemEditor key={`${item.id}:${item.updatedAt}`} item={item} data={data} busy={busy} act={act} close={() => setOpenId(null)} />}
        </>}

        {tab === 'library' && <>
          <div className="gc-grid" style={{ marginTop: 16 }}>
            <Stat label="Live posts" value={num(data.inventory.length)} />
            <Stat label="Need attention" value={num(data.inventory.filter((p) => p.action).length)} />
            <Stat label="Not linked from any post" value={num(data.inventory.filter((p) => p.orphan).length)} note="Orphans are hard for search engines to find" />
            <Stat label="Over 6 months old" value={num(data.inventory.filter((p) => p.stale).length)} />
          </div>
          {data.performance.status !== 'ok' && <div className="gc-notice" style={{ marginTop: 12 }}>Search results per post are not shown because Google Search Console is not connected. <a className="gc-link" href="/growth/settings">See how to connect it</a>.</div>}
          <div className="gc-card" style={{ marginTop: 12 }}>
            <Table head={['Post', 'Words', 'Links in', 'Links out', 'Age (days)', 'Clicks (90d)', 'Impressions', 'Position', 'What to do']} empty="No posts." rows={data.inventory.map((p) => [
              <a key={p.slug} className="gc-link" href={`/blog/${p.slug}`} target="_blank" rel="noreferrer">{p.title}</a>,
              num(p.words), p.linksIn, p.linksOut, num(p.ageDays),
              p.perf ? num(p.perf.clicks) : '–', p.perf ? num(p.perf.impressions) : '–', p.perf ? p.perf.position.toFixed(1) : '–',
              <span key="a" style={{ textAlign: 'left', display: 'block', minWidth: 200 }}>{p.action ?? ''}</span>,
            ])} />
          </div>
          <p className="gc-muted" style={{ marginTop: 8 }}>Age counts from the last update. Links are counted between blog posts only; links from product pages are not included, so “not linked” means no other post links to it.</p>
        </>}

        {tab === 'clusters' && <div className="gc-card" style={{ marginTop: 16 }}>
          <Table head={['Topic (category)', 'Posts', 'Avg words', 'Links in', 'Not linked', 'Over 6 months', 'Clicks (90d)', 'Impressions']} empty="No posts." rows={data.clusters.map((c) => [c.name, c.posts, num(c.words), c.linksIn, c.orphans, c.stale, c.clicks === null ? '–' : num(c.clicks), c.impressions === null ? '–' : num(c.impressions)])} />
          <p className="gc-muted" style={{ marginTop: 8 }}>Clusters follow each post’s category. A healthy cluster has few unlinked posts and posts that link to each other. {data.performance.status !== 'ok' && 'Clicks need Search Console.'}</p>
        </div>}
      </>}
    </div>
  );
}

function ItemEditor({ item, data, busy, act, close }: { item: Item; data: Data; busy: string; act: (a: string, id?: string, e?: Record<string, unknown>) => Promise<unknown>; close: () => void }) {
  const [title, setTitle] = useState(item.title);
  const [slug, setSlug] = useState(item.slug);
  const [description, setDescription] = useState(item.description);
  const [body, setBody] = useState(item.body ?? '');
  const [ack, setAck] = useState(false);
  const dirty = title !== item.title || slug !== item.slug || description !== item.description || body !== (item.body ?? '');
  const locked = item.status === 'pr_open';
  const working = (a: string) => busy === `${a}:${item.id}`;
  const anyBusy = !!busy;
  const checks = item.state.checks;
  const blocks = checks.some((c) => c.level === 'block');
  const factsDone = item.state.factIssues !== null && item.state.factCheckedBody === item.body;
  const needAck = (item.state.factIssues?.length ?? 0) > 0 || item.state.claims.length > 0;

  return (
    <div className="gc-card" style={{ marginTop: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <b>{item.live ? 'Live' : STATUS_LABEL[item.status]} · search: {item.keyword}</b>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="gc-btn" disabled={anyBusy || locked} onClick={() => { if (confirm('Delete this item?')) void act('delete', item.id).then(close); }}>Delete</button>
          <button type="button" className="gc-btn" onClick={close}>Close</button>
        </div>
      </div>

      <h2 className="gc-h2">1 · Brief</h2>
      {item.brief ? (
        <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
          <div><b>Searcher wants:</b> {item.brief.intent}</div>
          <div><b>Audience:</b> {item.brief.audience}</div>
          <div><b>Angle:</b> {item.brief.angle}</div>
          <div><b>Opening answer:</b> {item.brief.answer}</div>
          <div><b>Outline:</b><ul style={{ listStyle: 'disc', paddingLeft: 18 }}>{item.brief.outline.map((o, i) => <li key={i}>{o.replace(/^#+\s*/, '')}</li>)}</ul></div>
          <div><b>Questions to answer:</b> {item.brief.questions.join(' · ')}</div>
          <div><b>Posts to link to:</b> {item.brief.links.length ? item.brief.links.map((l) => l.title).join(' · ') : 'none found'}</div>
          {item.brief.avoid.length > 0 && <div><b>Avoid (no data):</b> {item.brief.avoid.join(' · ')}</div>}
        </div>
      ) : <p className="gc-muted">No brief yet.</p>}
      {!locked && item.status !== 'approved' && <button type="button" className="gc-btn" style={{ marginTop: 8 }} disabled={anyBusy || !data.config.openai} onClick={() => void act('brief', item.id)}>{working('brief') ? 'Planning…' : item.brief ? 'Redo brief' : 'Make brief'}</button>}

      <h2 className="gc-h2">2 · Draft</h2>
      {!locked && item.status !== 'approved' && <button type="button" className="gc-btn" disabled={anyBusy || !item.brief || !data.config.openai || dirty} onClick={() => { if (!item.body || confirm('Replace the current text with a new draft?')) void act('draft', item.id); }}>{working('draft') ? 'Writing… up to a minute' : item.body ? 'Write a new draft' : 'Write draft'}</button>}
      <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
        <label className="gc-label">Title<input style={input} value={title} onChange={(e) => setTitle(e.target.value)} disabled={locked} /></label>
        <label className="gc-label">Address (/blog/…)<input style={input} value={slug} onChange={(e) => setSlug(e.target.value)} disabled={locked} /></label>
        <label className="gc-label">Description ({description.length}/160)<input style={input} value={description} onChange={(e) => setDescription(e.target.value)} disabled={locked} /></label>
        <label className="gc-label">Body (markdown, {num(wordCount(body))} words)<textarea style={{ ...input, minHeight: 320, fontFamily: 'ui-monospace, monospace' }} value={body} onChange={(e) => setBody(e.target.value)} disabled={locked} /></label>
        {!locked && <div><button type="button" className="gc-btn" disabled={anyBusy || !dirty} onClick={() => void act('save', item.id, { title, slug, description, body })}>{working('save') ? 'Saving…' : 'Save and recheck'}</button>{dirty && <span className="gc-muted"> Unsaved changes</span>}</div>}
      </div>

      {item.body && <>
        <h2 className="gc-h2">3 · Checks</h2>
        {dirty && <p className="gc-muted">Save to recheck the new text.</p>}
        {checks.length === 0 ? <p className="gc-muted">No problems found by the automatic checks.</p> : (
          <ul style={{ display: 'grid', gap: 4, fontSize: 13 }}>{checks.map((c, i) => <li key={i}><b style={{ color: LEVEL[c.level][1] }}>{LEVEL[c.level][0]}:</b> {c.message}</li>)}</ul>
        )}
        {item.state.claims.length > 0 && <details style={{ marginTop: 8 }}><summary className="gc-label" style={{ cursor: 'pointer' }}>Sentences with numbers or strong claims ({item.state.claims.length})</summary><ul style={{ listStyle: 'disc', paddingLeft: 18, fontSize: 13, marginTop: 4 }}>{item.state.claims.map((c, i) => <li key={i}>{c}</li>)}</ul></details>}

        <div style={{ marginTop: 10 }}>
          {!locked && <button type="button" className="gc-btn" disabled={anyBusy || dirty || !data.config.openai} onClick={() => void act('factcheck', item.id)}>{working('factcheck') ? 'Checking…' : factsDone ? 'Run fact check again' : 'Run AI fact check'}</button>}
          {factsDone && (item.state.factIssues!.length === 0
            ? <p className="gc-muted" style={{ marginTop: 6 }}>The AI fact check found no unsupported statements about RUNVAX. It is a second opinion, not proof: it only knows RUNVAX’s own documentation.</p>
            : <div className="gc-notice" style={{ marginTop: 8 }}><b>Unsupported statements</b><ul style={{ listStyle: 'disc', paddingLeft: 18, marginTop: 4 }}>{item.state.factIssues!.map((f, i) => <li key={i}>“{f.statement}” — {f.problem}</li>)}</ul></div>)}
          {!factsDone && <p className="gc-muted" style={{ marginTop: 6 }}>Required before approval, on this exact text.</p>}
        </div>

        <h2 className="gc-h2">4 · Approve and send for review</h2>
        {item.status === 'draft' && <>
          {needAck && <label style={{ display: 'flex', gap: 8, fontSize: 13, alignItems: 'start', marginBottom: 8 }}><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I have checked every number, strong claim and flagged statement against a real source, and removed or fixed any that cannot be supported.</label>}
          <button type="button" className="gc-btn" disabled={anyBusy || dirty || blocks || !factsDone || (needAck && !ack)} onClick={() => void act('approve', item.id, { acknowledged: ack })}>{working('approve') ? 'Approving…' : 'Approve this post'}</button>
          {blocks && <span className="gc-muted"> Fix the “Must fix” items first.</span>}
        </>}
        {item.status === 'approved' && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="gc-muted">Approved by {item.approvedBy}.</span>
          <button type="button" className="gc-btn" disabled={anyBusy || !data.config.github || data.limit.used >= data.limit.weekly} onClick={() => void act('open_pr', item.id)}>{working('open_pr') ? 'Opening…' : 'Open pull request'}</button>
          <button type="button" className="gc-btn" disabled={anyBusy} onClick={() => void act('unapprove', item.id)}>Withdraw approval</button>
          {data.limit.used >= data.limit.weekly && <span className="gc-muted">Weekly limit reached ({data.limit.used}/{data.limit.weekly}).</span>}
        </div>}
        {item.status === 'pr_open' && <p className="gc-muted">{item.live ? 'This post is live.' : 'Waiting for the pull request to be merged.'} <a className="gc-link" href={item.prUrl ?? '#'} target="_blank" rel="noreferrer">Open the pull request</a>. Merging publishes it; closing it discards it.</p>}
      </>}
    </div>
  );
}
