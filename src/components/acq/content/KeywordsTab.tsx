'use client';

import { useState } from 'react';
import { Card, EmptyState, Pill, Skeleton } from '../ui';
import { Msg, api, useAction, useApi, useCan } from './shared';

interface Kw { id: string; phrase: string; intent: string; kind: string; source: string; status: string; coverage: string; mappedUrl: string | null; note: string | null }
const COVER: Record<string, { label: string; tone: string }> = { page: { label: 'Covered by a page', tone: 'acq-pill-green' }, article: { label: 'Covered by an article', tone: 'acq-pill-green' }, gap: { label: 'Not covered yet', tone: 'acq-pill-amber' }, unknown: { label: 'Not checked yet', tone: 'acq-pill-gray' } };
const SOURCE: Record<string, string> = { config: 'Your agent settings', site: 'Your website', ai: 'Suggested by the agent', rules: 'From your topics', manual: 'Added by your team' };
const base = '/api/client-acquisition/content/keywords';

export default function KeywordsTab() {
  const { data, error, reload } = useApi<{ keywords: Kw[]; note: string }>(base); const can = useCan(); const act = useAction(); const [phrase, setPhrase] = useState(''); const [cover, setCover] = useState('');
  const add = () => act.run('add', async () => { await api(base, 'POST', { phrase }); setPhrase(''); await reload(); return 'Keyword added.'; });
  const find = () => act.run('find', async () => { await api(`${base}/discover`, 'POST'); await reload(); return 'The agent is looking for keyword ideas. Refresh in a minute.'; });
  const set = (k: Kw, status: string) => act.run(k.id, async () => { await api(`${base}/${k.id}`, 'PATCH', { status }); await reload(); });
  const topic = (k: Kw) => act.run(k.id, async () => { await api(`${base}/${k.id}/topic`, 'POST'); await reload(); return 'Added to your topics. Find it in the Topics tab.'; });
  if (error) return <Card><EmptyState title="Couldn’t load keywords" body={error} action={<button type="button" className="acq-btn" onClick={() => void reload()}>Try again</button>} /></Card>;
  if (!data) return <Skeleton h={160} />;
  const rows = data.keywords.filter((k) => !cover || k.coverage === cover);
  return (
    <div className="acq-stack">
      <Msg error={act.error} ok={act.ok} onClose={act.clear} />
      <div className="acq-notice">{data.note}</div>
      <Card title="Keywords" right={can('content.edit') && <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => void find()}>{act.busy === 'find' ? 'Asking…' : 'Suggest keywords'}</button>}>
        {can('content.edit') && <form style={{ display: 'flex', gap: 10, marginBottom: 12, flexWrap: 'wrap' }} onSubmit={(e) => { e.preventDefault(); void add(); }}><input className="acq-input" style={{ maxWidth: 320 }} aria-label="Add a keyword" placeholder="Add a keyword or phrase" maxLength={100} value={phrase} onChange={(e) => setPhrase(e.target.value)} /><button type="submit" className="acq-btn" disabled={!!act.busy || phrase.trim().length < 2}>Add</button></form>}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>{['', 'gap', 'page', 'article', 'unknown'].map((c) => <button key={c} type="button" className={`acq-tab ${cover === c ? 'active' : ''}`} onClick={() => setCover(c)}>{c ? COVER[c].label : 'All'}</button>)}</div>
        {!rows.length ? <EmptyState title="No keywords here" body="Add the phrases your customers search for, or ask the agent to suggest some. They are matched against your pages and articles after each website check." /> : (
          <table className="acq-table"><thead><tr><th>Keyword</th><th>Intent</th><th>Coverage</th><th>Where from</th><th /></tr></thead><tbody>{rows.map((k) => (
            <tr key={k.id}><td><b>{k.phrase}</b>{k.status === 'tracked' && <> <Pill label="Tracked" tone="acq-pill-blue" /></>}{k.mappedUrl && <div><a className="acq-link" style={{ fontSize: 12 }} href={k.mappedUrl} target="_blank" rel="noreferrer">{k.mappedUrl}</a></div>}</td>
              <td style={{ textTransform: 'capitalize' }}>{k.intent}<div className="acq-faint" style={{ fontSize: 11.5 }}>{k.kind}</div></td><td><Pill label={COVER[k.coverage]?.label ?? k.coverage} tone={COVER[k.coverage]?.tone} /></td><td className="acq-faint" style={{ fontSize: 12.5 }}>{SOURCE[k.source] ?? k.source}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{can('content.edit') && <>{k.coverage !== 'page' && k.coverage !== 'article' && <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => void topic(k)}>Make a topic</button>} <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => void set(k, k.status === 'tracked' ? 'suggested' : 'tracked')}>{k.status === 'tracked' ? 'Untrack' : 'Track'}</button> <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => void set(k, 'dismissed')}>Remove</button></>}</td></tr>))}</tbody></table>)}
      </Card>
    </div>
  );
}
