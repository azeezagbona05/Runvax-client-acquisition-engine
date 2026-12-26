'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Card } from '../ui';
import { CopyButton, Msg, api, useAction, useApi, useCan } from './shared';

type Tab = 'wordpress' | 'next' | 'embed';
const TABS: Array<[Tab, string]> = [['wordpress', 'WordPress'], ['next', 'Next.js'], ['embed', 'React, Vite or any website']];
const box = { background: '#f8fafc', border: '1px solid var(--line)', borderRadius: 10, padding: 12, fontSize: 12, overflowX: 'auto' as const };
const steps = { margin: '0 0 12px', paddingLeft: 22, fontSize: 13.5, display: 'grid', gap: 4, listStyle: 'decimal' };
const Code = ({ text, label }: { text: string; label: string }) => <div style={{ marginBottom: 12 }}><pre style={box}>{text}</pre><div style={{ marginTop: 6 }}><CopyButton text={text} label={label} /></div></div>;

const nextLib = (origin: string) => `// lib/runvax.ts  (server only)
export async function runvax(path: string) {
  const res = await fetch('${origin}/api/v1/content' + path, {
    headers: { Authorization: 'Bearer ' + process.env.RUNVAX_CONTENT_KEY },
    next: { revalidate: 300 }, // new articles appear within 5 minutes
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('RUNVAX ' + res.status);
  return res.json();
}`;
const NEXT_LIST = `// app/blog/page.tsx
import Link from 'next/link';
import { runvax } from '../../lib/runvax';

export default async function Blog() {
  const { data } = await runvax('/posts?limit=20');
  return (
    <main>
      <h1>Blog</h1>
      {data.map((p: any) => (
        <article key={p.id}>
          <h2><Link href={'/blog/' + p.slug}>{p.title}</Link></h2>
          <p>{p.excerpt}</p>
        </article>
      ))}
    </main>
  );
}`;
const NEXT_POST = `// app/blog/[slug]/page.tsx
import { notFound } from 'next/navigation';
import { runvax } from '../../../lib/runvax';

type Props = { params: Promise<{ slug: string }> };
const load = async ({ params }: Props) => (await runvax('/posts/' + encodeURIComponent((await params).slug)))?.data;

export async function generateMetadata(props: Props) {
  const p = await load(props);
  return p ? { title: p.seo_title, description: p.meta_description } : {};
}

export default async function Post(props: Props) {
  const p = await load(props);
  if (!p) notFound();
  return (
    <article>
      <h1>{p.title}</h1>
      <div dangerouslySetInnerHTML={{ __html: p.content_html }} />
    </article>
  );
}`;

export default function ConnectPanel() {
  const [tab, setTab] = useState<Tab>('wordpress');
  const [origin, setOrigin] = useState('https://runvax.com'); // set after mount so the server and browser render the same text
  useEffect(() => setOrigin(window.location.origin), []);
  const site = useApi<{ siteId: string | null }>('/api/client-acquisition/content/site-id'); const can = useCan(); const act = useAction();
  const siteId = site.data?.siteId;
  const turnOn = () => act.run('on', async () => { await api('/api/client-acquisition/content/site-id', 'POST'); await site.reload(); return 'The public feed is on.'; });
  const turnOff = () => { if (!window.confirm('Websites using this ID will stop showing your articles. Turn the public feed off?')) return; void act.run('off', async () => { await api('/api/client-acquisition/content/site-id', 'DELETE'); await site.reload(); return 'The public feed is off.'; }); };
  const download = () => act.run('zip', async () => {
    const r = await fetch('/api/client-acquisition/content/wordpress-plugin', { method: 'POST' });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Could not prepare the plugin.');
    const url = URL.createObjectURL(await r.blob()); const link = document.createElement('a'); link.href = url; link.download = 'runvax-blog.zip'; link.click(); URL.revokeObjectURL(url);
    return 'Downloaded. Upload it in WordPress.';
  });
  const embed = `<div data-runvax-blog="${siteId ?? 'YOUR_SITE_ID'}"></div>\n<script src="${origin}/embed/blog.js" async></script>`;
  const react = `import { useEffect } from 'react';

export default function Blog() {
  useEffect(() => {
    if ((window as any).RunvaxBlog) return (window as any).RunvaxBlog.start();
    const s = document.createElement('script');
    s.src = '${origin}/embed/blog.js';
    document.body.appendChild(s);
  }, []);
  return <div data-runvax-blog="${siteId ?? 'YOUR_SITE_ID'}" />;
}`;
  const keyStep = <li>Make an API key in <Link className="acq-link" href="/client-acquisition/settings/api-keys">Settings → API Keys</Link>. It is shown once.</li>;

  return (
    <>
    <ConnectedSites />
    <Card title="Connect your website">
      <p className="acq-sub" style={{ fontSize: 13.5, marginBottom: 10 }}>Connect once. Every article you publish here then appears on your website by itself.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {TABS.map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} className={`acq-btn acq-btn-sm ${tab === id ? 'acq-btn-primary' : ''}`} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      {tab === 'wordpress' && <>
        <p className="acq-sub" style={{ fontSize: 13.5, marginBottom: 10 }}>Your articles are posted to your WordPress blog as normal posts, with their categories, tags and images.</p>
        <Msg error={act.error} ok={act.ok} onClose={act.clear} />
        <ol style={steps}>
          <li>Download the plugin. It already contains a read-only key for this organization, so keep the file private.</li>
          <li>In WordPress: Plugins → Add New → Upload Plugin, choose the file, then Activate. That is all.</li>
        </ol>
        {can('apikey.manage') ? <button type="button" className="acq-btn acq-btn-primary acq-btn-sm" disabled={!!act.busy} onClick={() => void download()}>{act.busy === 'zip' ? 'Preparing…' : 'Download plugin'}</button>
          : <span className="acq-faint" style={{ fontSize: 13 }}>An admin or owner can download the plugin.</span>}
        <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 8 }}>The first articles arrive within a few minutes, then WordPress checks every 10 minutes while your site has visitors. Settings → RUNVAX Blog has a “Sync now” button. Each download makes a new key, listed in Settings → API Keys.</p>
      </>}
      {tab === 'next' && <>
        <ol style={steps}>{keyStep}<li>Add it to your site as the environment variable <code>RUNVAX_CONTENT_KEY</code> (not starting with <code>NEXT_PUBLIC_</code>).</li><li>Add these three files (App Router).</li></ol>
        <Code text={nextLib(origin)} label="Copy lib/runvax.ts" />
        <Code text={NEXT_LIST} label="Copy blog page" />
        <Code text={NEXT_POST} label="Copy article page" />
      </>}
      {tab === 'embed' && <>
        <p className="acq-sub" style={{ fontSize: 13.5, marginBottom: 10 }}>For sites with no server of their own. It uses a public site ID, which anyone can see in your page. It can only read published articles. Search engines may rank articles shown this way less well than WordPress or Next.js.</p>
        <Msg error={act.error} ok={act.ok} onClose={act.clear} />
        {siteId ? <p style={{ fontSize: 13.5, marginBottom: 10 }}>Public feed is <b>on</b>. Site ID: <code>{siteId}</code> {can('apikey.manage') && <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={turnOff}>Turn off</button>}</p>
          : <p style={{ marginBottom: 10 }}>{can('apikey.manage') ? <button type="button" className="acq-btn acq-btn-sm acq-btn-green" disabled={!!act.busy || !site.data} onClick={() => void turnOn()}>Turn on the public feed</button> : <span className="acq-faint" style={{ fontSize: 13 }}>An admin or owner can turn the public feed on.</span>}</p>}
        {siteId && <>
          <p style={{ fontSize: 13.5, marginBottom: 6 }}><b>Any website:</b> paste where the blog should appear.</p>
          <Code text={embed} label="Copy HTML" />
          <p style={{ fontSize: 13.5, marginBottom: 6 }}><b>React or Vite:</b> add this component.</p>
          <Code text={react} label="Copy component" />
        </>}
      </>}
    </Card>
    </>
  );
}

interface Site { id: string; platform: string; name: string; siteUrl: string; lastSeenAt: string; canNudge: boolean; published: number; failed: number }
function ConnectedSites() {
  const sites = useApi<{ connections: Site[] }>('/api/client-acquisition/content/connections'); const can = useCan(); const act = useAction();
  if (!sites.data?.connections.length) return null;
  const url = (id: string) => `/api/client-acquisition/content/connections/${id}`;
  const sync = (s: Site) => act.run(s.id, async () => { await api(url(s.id), 'POST'); return `Asked ${s.name} to sync now.`; });
  const drop = (s: Site) => { if (!window.confirm(`Disconnect ${s.name}? Posts already on the website stay there.`)) return; void act.run(s.id, async () => { await api(url(s.id), 'DELETE'); await sites.reload(); return 'Disconnected.'; }); };
  return (
    <Card title="Connected websites">
      <Msg error={act.error} ok={act.ok} onClose={act.clear} />
      {sites.data.connections.map((s) => (
        <div key={s.id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid var(--line)' }}>
          <div style={{ flex: '1 1 260px', minWidth: 0 }}><b style={{ fontSize: 14 }}>{s.name}</b><div className="acq-faint" style={{ fontSize: 12.5 }}>{s.siteUrl} · last contact {new Date(s.lastSeenAt).toLocaleString()}</div>
            <div className="acq-sub" style={{ fontSize: 12.5 }}>{s.published} posted{s.failed ? ` · ${s.failed} failed` : ''}</div></div>
          {s.canNudge && can('content.publish') && <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => void sync(s)}>Sync now</button>}
          {can('apikey.manage') && <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => drop(s)}>Disconnect</button>}
        </div>))}
    </Card>
  );
}
