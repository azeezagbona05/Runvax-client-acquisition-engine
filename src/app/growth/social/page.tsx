'use client';

import { useState } from 'react';
import { Data, Header, Notice, RangePicker, Table, TableMissing, inputStyle, num, useAction, useAdminData } from '@/components/growth/ui';
import type { Section } from '@/lib/growth/metrics';

interface Post { id: string; channel: string; body: string; link: string | null; status: string; postedAt: string | null; postedUrl: string | null; createdAt: string }
interface Payload { traffic: Section<Array<{ network: string; visitors: number }>>; posts: Post[]; tableMissing: boolean; articles: Array<{ slug: string; title: string }>; limits: Record<string, number>; openai: boolean }
const NAMES: Record<string, string> = { linkedin: 'LinkedIn', x: 'X', facebook: 'Facebook', instagram: 'Instagram' };

export default function SocialGrowthPage() {
  const [days, setDays] = useState(28);
  const { data, error, loading, reload } = useAdminData<Payload>(`/api/growth/social?days=${days}`);
  const { busy, msg, setMsg, act } = useAction('/api/growth/social', reload);
  const [slug, setSlug] = useState('');
  const [channel, setChannel] = useState('linkedin');

  return (
    <div className="gc-page">
      <Header title="Social Media Growth" right={<RangePicker days={days} set={setDays} loading={loading} reload={() => void reload()} />}>
        Turn articles into posts, publish them yourself, and see which network sends visitors.
      </Header>
      <Notice>Nothing is posted automatically: each network’s publishing API needs an approved app, which RUNVAX does not have yet. Copy a post, publish it, then mark it as posted. Likes, follower counts and reach are not read.</Notice>
      {error && <Notice>{error}</Notice>}
      {msg && <Notice>{msg}</Notice>}
      {data && <>
        <h2 className="gc-h2">Visitors from social networks</h2>
        <Data of={data.traffic} name="Visitor tracking">{(t) => <div className="gc-card"><Table head={['Network', 'Visitors']} empty="No visits from social networks in this period." rows={t.map((x) => [x.network, num(x.visitors)])} /></div>}</Data>

        <h2 className="gc-h2">Posts</h2>
        {data.tableMissing ? <TableMissing /> : <>
          <form onSubmit={(e) => { e.preventDefault(); void act('draft', { action: 'draft', slug, channel }); }} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <select aria-label="Article" value={slug} onChange={(e) => setSlug(e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: 240, maxWidth: 520 }}><option value="">Choose an article…</option>{data.articles.map((a) => <option key={a.slug} value={a.slug}>{a.title}</option>)}</select>
            <select aria-label="Network" value={channel} onChange={(e) => setChannel(e.target.value)} style={inputStyle}>{Object.entries(NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <button type="submit" className="gc-btn" disabled={!!busy || !slug || !data.openai}>{busy === 'draft' ? 'Writing…' : 'Write a draft'}</button>
          </form>
          {!data.openai && <p className="gc-muted"><code>OPENAI_API_KEY</code> is not set, so drafts cannot be written.</p>}
          {!data.posts.length && <p className="gc-muted">No posts yet.</p>}
          <div style={{ display: 'grid', gap: 12 }}>{data.posts.map((p) => <PostCard key={`${p.id}:${p.status}:${p.body}`} post={p} limit={data.limits[p.channel] ?? 3000} busy={busy} act={act} copied={() => setMsg('Copied.')} />)}</div>
        </>}
      </>}
    </div>
  );
}

function PostCard({ post, limit, busy, act, copied }: { post: Post; limit: number; busy: string; act: (k: string, b: Record<string, unknown>) => Promise<unknown>; copied: () => void }) {
  const [body, setBody] = useState(post.body);
  const locked = post.status === 'posted';
  const length = body.length + (post.link ? (post.channel === 'x' ? 23 : post.link.length) + 1 : 0);
  const dirty = body !== post.body;
  return (
    <div className="gc-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <b>{NAMES[post.channel] ?? post.channel}</b>
        <span className="gc-muted">{locked ? `Posted ${post.postedAt?.slice(0, 10)}` : post.status === 'ready' ? 'Ready to post' : 'Draft'} · <span style={{ color: length > limit ? '#b91c1c' : undefined }}>{length}/{limit}</span></span>
      </div>
      <textarea aria-label="Post text" value={body} disabled={locked} onChange={(e) => setBody(e.target.value)} style={{ ...inputStyle, width: '100%', minHeight: 110, marginTop: 8 }} />
      {post.link && <p className="gc-muted" style={{ wordBreak: 'break-all' }}>{post.link}</p>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
        {dirty && <button type="button" className="gc-btn" disabled={!!busy} onClick={() => void act('save', { action: 'save', id: post.id, body })}>Save</button>}
        {post.status === 'draft' && !dirty && <button type="button" className="gc-btn" disabled={!!busy} onClick={() => void act('ready', { action: 'ready', id: post.id })}>Mark ready</button>}
        <button type="button" className="gc-btn" onClick={() => void navigator.clipboard.writeText(post.link ? `${body}\n${post.link}` : body).then(copied)}>Copy</button>
        {!locked && <button type="button" className="gc-btn" disabled={!!busy || dirty} onClick={() => { const url = prompt('Address of the published post (optional):'); if (url !== null) void act('posted', { action: 'posted', id: post.id, url }); }}>Mark as posted</button>}
        {post.postedUrl && <a className="gc-link" href={post.postedUrl} target="_blank" rel="noreferrer noopener">View</a>}
        <button type="button" className="gc-btn" disabled={!!busy} onClick={() => { if (confirm('Remove this post?')) void act('remove', { action: 'remove', id: post.id }); }}>Remove</button>
      </div>
    </div>
  );
}
