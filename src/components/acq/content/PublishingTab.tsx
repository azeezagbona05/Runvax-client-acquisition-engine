'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Card, EmptyState, Skeleton } from '../ui';
import { CopyButton, Msg, api, useAction, useApi, useCan } from './shared';
import WebhooksPanel from './WebhooksPanel';

interface Settings { mode: 'manual' | 'scheduled' | 'autopilot'; paused: boolean; weeklyCap: number; hasAgent: boolean }
const MODES: Array<{ id: Settings['mode']; title: string; body: string }> = [
  { id: 'manual', title: 'Manual approval', body: 'You publish every article yourself. Nothing goes live without a person pressing Publish.' },
  { id: 'scheduled', title: 'Scheduled', body: 'You approve articles, then choose when each one goes live.' },
  { id: 'autopilot', title: 'Autopilot', body: 'The agent publishes articles that pass its quality check, one at a time and within your weekly limit. Articles that do not pass wait for you.' },
];

export default function PublishingTab() {
  const { data, error, reload } = useApi<Settings>('/api/client-acquisition/content/settings'); const can = useCan(); const act = useAction(); const [cap, setCap] = useState(3);
  useEffect(() => { if (data) setCap(data.weeklyCap); }, [data]);
  const save = (body: unknown) => act.run('save', async () => { await api('/api/client-acquisition/content/settings', 'PATCH', body); await reload(); return 'Saved.'; });
  const [origin, setOrigin] = useState('https://your-runvax-address'); // set after mount so the server and browser render the same text
  useEffect(() => setOrigin(window.location.origin), []);
  const snippet = `// Server-side only. Keep the key out of browser code.\nconst res = await fetch('${origin}/api/v1/content/posts?limit=10', {\n  headers: { Authorization: 'Bearer ' + process.env.RUNVAX_CONTENT_KEY },\n});\nconst { data } = await res.json();`;
  return (
    <div className="acq-stack">
      <Card title="How articles are published">
        {error ? <EmptyState title="Couldn’t load your settings" body={error} /> : !data ? <Skeleton h={120} /> : !data.hasAgent ? <EmptyState title="Create a Visibility Agent first" body="Publishing settings belong to your Visibility Agent." action={<Link className="acq-btn acq-btn-primary" href="/client-acquisition/visibility/agents/new">Create Visibility Agent</Link>} /> : (
          <div style={{ display: 'grid', gap: 10 }}>
            <Msg error={act.error} ok={act.ok} onClose={act.clear} />
            {MODES.map((m) => (
              <label key={m.id} style={{ display: 'flex', gap: 10, border: `1px solid ${data.mode === m.id ? '#9333ea' : 'var(--line)'}`, background: data.mode === m.id ? '#faf5ff' : '#fff', borderRadius: 12, padding: '12px 14px', cursor: can('content.settings') ? 'pointer' : 'default' }}>
                <input type="radio" name="mode" checked={data.mode === m.id} disabled={!can('content.settings') || !!act.busy} onChange={() => { if (m.id === 'autopilot' && !window.confirm('Autopilot lets the agent publish articles to your website without you pressing Publish. Only articles that pass the quality check are published, and never more than your weekly limit. Turn it on?')) return; void save({ publishMode: m.id }); }} />
                <span><b style={{ fontSize: 14 }}>{m.title}</b><br /><span className="acq-sub" style={{ fontSize: 13 }}>{m.body}</span></span>
              </label>))}
            {data.mode === 'autopilot' && (
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                <label style={{ fontSize: 13.5 }}>Most articles per week <input type="number" min={1} max={14} className="acq-input" style={{ width: 80, display: 'inline-block', marginLeft: 6 }} value={cap} disabled={!can('content.settings')} onChange={(e) => setCap(Number(e.target.value))} /></label>
                {can('content.settings') && <><button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy || cap === data.weeklyCap || cap < 1 || cap > 14} onClick={() => void save({ weeklyCap: cap })}>Save limit</button>
                  <button type="button" className={`acq-btn acq-btn-sm ${data.paused ? 'acq-btn-green' : ''}`} disabled={!!act.busy} onClick={() => void save({ autopilotPaused: !data.paused })}>{data.paused ? 'Resume autopilot' : 'Pause autopilot'}</button></>}
                {data.paused && <span className="acq-faint" style={{ fontSize: 12.5 }}>Autopilot is paused: nothing will be published automatically.</span>}
              </div>)}
            {!can('content.settings') && <p className="acq-faint" style={{ fontSize: 12.5 }}>Only organization admins and owners can change how articles are published.</p>}
          </div>)}
      </Card>
      <Card title="Connect your website">
        <p className="acq-sub" style={{ fontSize: 13.5, marginBottom: 10 }}>Your website reads your published articles from RUNVAX with an API key. RUNVAX never logs in to your site, and the key can only read published articles.</p>
        <ol style={{ margin: '0 0 12px', paddingLeft: 22, fontSize: 13.5, display: 'grid', gap: 4, listStyle: 'decimal' }}>
          <li>Make a key in <Link className="acq-link" href="/client-acquisition/settings/api-keys">Settings → API Keys</Link>. It is shown once.</li>
          <li>Keep it on your server (an environment variable), never in browser code.</li>
          <li>Fetch <code>{origin}/api/v1/content/posts</code> and show the articles on your blog page.</li>
        </ol>
        <pre style={{ background: '#f8fafc', border: '1px solid var(--line)', borderRadius: 10, padding: 12, fontSize: 12, overflowX: 'auto' }}>{snippet}</pre>
        <div style={{ marginTop: 8 }}><CopyButton text={snippet} label="Copy example" /></div>
      </Card>
      <WebhooksPanel />
    </div>
  );
}
