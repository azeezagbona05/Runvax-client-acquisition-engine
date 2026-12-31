'use client';

import { useEffect, useState } from 'react';
import { Card, EmptyState, Pill, Skeleton } from '../ui';
import { CopyButton, Field, Modal, Msg, STATUS_LABEL, STATUS_TONE, api, dayOf, useAction, useApi, useCan, when } from './shared';

interface Check { id: string; label: string; status: 'pass' | 'warn' | 'fail'; blocker: boolean; detail: string }
interface Report { passed: boolean; score: number; reviewedAt: string; checks: Check[]; stale?: boolean }
interface Row { id: string; title: string; slug: string; excerpt: string; status: string; source: string; /** Written by the Visibility Agent, which can write it again. */ byAgent?: boolean; scheduledFor: string | null; publishedAt: string | null; updatedAt: string; qualityReport: Report | null; internalNotes: string | null }
interface Full extends Row { contentHtml: string; seoTitle: string | null; metaDescription: string | null; primaryKeyword: string | null; featuredImageUrl: string | null; featuredImageAlt: string | null; categories: string[]; tags: string[] }
interface List { posts: Row[]; total: number; page: number; pages: number; counts: Record<string, number> }

const STATUSES = ['draft', 'in_review', 'approved', 'scheduled', 'published', 'failed', 'archived'];
/** Which lifecycle steps the editor offers for each status (the server enforces the real rules and roles). */
const STEPS: Record<string, Array<{ a: string; label: string; need: 'content.edit' | 'content.publish'; primary?: boolean; danger?: boolean }>> = {
  draft: [{ a: 'submit_review', label: 'Send for review', need: 'content.edit' }, { a: 'approve', label: 'Approve', need: 'content.publish', primary: true }, { a: 'archive', label: 'Archive', need: 'content.edit', danger: true }],
  in_review: [{ a: 'approve', label: 'Approve', need: 'content.publish', primary: true }, { a: 'request_changes', label: 'Send back to draft', need: 'content.edit' }, { a: 'archive', label: 'Archive', need: 'content.edit', danger: true }],
  approved: [{ a: 'publish', label: 'Publish now', need: 'content.publish', primary: true }, { a: 'schedule', label: 'Schedule…', need: 'content.publish' }, { a: 'request_changes', label: 'Send back to draft', need: 'content.edit' }],
  scheduled: [{ a: 'publish', label: 'Publish now', need: 'content.publish', primary: true }, { a: 'unschedule', label: 'Cancel schedule', need: 'content.publish' }],
  published: [{ a: 'unpublish', label: 'Unpublish', need: 'content.publish' }, { a: 'archive', label: 'Archive', need: 'content.publish', danger: true }],
  failed: [{ a: 'retry', label: 'Back to draft', need: 'content.edit' }, { a: 'archive', label: 'Archive', need: 'content.edit', danger: true }],
  archived: [{ a: 'restore', label: 'Restore', need: 'content.edit' }],
};

export default function ArticlesTab() {
  const [status, setStatus] = useState(''); const [q, setQ] = useState(''); const [page, setPage] = useState(1); const [open, setOpen] = useState<string | 'new' | null>(null);
  const url = `/api/client-acquisition/content/posts?page=${page}${status ? `&status=${status}` : ''}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`;
  const { data, error, reload } = useApi<List>(url); const can = useCan();
  return (
    <div className="acq-stack">
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <input className="acq-input" style={{ maxWidth: 260 }} placeholder="Search articles" aria-label="Search articles" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={`acq-tab ${status === '' ? 'active' : ''}`} onClick={() => { setStatus(''); setPage(1); }}>All</button>
          {STATUSES.map((s) => <button key={s} type="button" className={`acq-tab ${status === s ? 'active' : ''}`} onClick={() => { setStatus(s); setPage(1); }}>{STATUS_LABEL[s]}{data ? ` ${data.counts[s] ?? 0}` : ''}</button>)}
        </div>
        {can('content.edit') && <button type="button" className="acq-btn acq-btn-primary" style={{ marginLeft: 'auto' }} onClick={() => setOpen('new')}>Write an article</button>}
      </div>
      {error ? <Card><EmptyState title="Couldn’t load your articles" body={error} action={<button type="button" className="acq-btn" onClick={() => void reload()}>Try again</button>} /></Card>
        : !data ? <Skeleton h={160} />
        : !data.posts.length ? <Card><EmptyState title={status || q ? 'No articles match' : 'No articles yet'} body={status || q ? 'Try another filter.' : 'Add a topic in the Topics tab and the agent will write a draft for you to review, or write one yourself.'} /></Card>
        : (
          <Card pad={false}>
            <table className="acq-table"><thead><tr><th>Article</th><th>Status</th><th>Quality</th><th>Date</th></tr></thead><tbody>
              {data.posts.map((p) => (
                <tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(p.id)}>
                  <td><button type="button" className="acq-link" style={{ fontWeight: 600, textAlign: 'left' }} onClick={() => setOpen(p.id)}>{p.title || '(untitled)'}</button><div className="acq-faint" style={{ fontSize: 12 }}>{p.source === 'ai' ? 'Written by the agent' : 'Written by your team'} · /{p.slug}</div></td>
                  <td><Pill label={STATUS_LABEL[p.status] ?? p.status} tone={STATUS_TONE[p.status]} /></td>
                  <td>{p.qualityReport ? <span title={p.qualityReport.stale ? 'Edited since it was reviewed' : undefined}>{p.qualityReport.stale ? 'Needs re-check' : `${p.qualityReport.score}/100${p.qualityReport.passed ? ' ✓' : ''}`}</span> : <span className="acq-faint">–</span>}</td>
                  <td className="acq-faint" style={{ fontSize: 12.5 }}>{p.status === 'scheduled' ? `Goes live ${when(p.scheduledFor)}` : p.publishedAt ? dayOf(p.publishedAt) : dayOf(p.updatedAt)}</td>
                </tr>))}
            </tbody></table>
          </Card>)}
      {data && data.pages > 1 && <div className="acq-pager"><button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button><span className="acq-faint" style={{ fontSize: 13 }}>Page {page} of {data.pages}</span><button type="button" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>›</button></div>}
      {open && <Editor id={open} onClose={() => setOpen(null)} onChanged={() => void reload()} />}
    </div>
  );
}

const blank: Full = { id: '', title: '', slug: '', excerpt: '', status: 'draft', source: 'human', scheduledFor: null, publishedAt: null, updatedAt: '', qualityReport: null, internalNotes: null, contentHtml: '', seoTitle: '', metaDescription: '', primaryKeyword: '', featuredImageUrl: '', featuredImageAlt: '', categories: [], tags: [] };

function Editor({ id, onClose, onChanged }: { id: string | 'new'; onClose: () => void; onChanged: () => void }) {
  const isNew = id === 'new'; const can = useCan(); const act = useAction();
  const [p, setP] = useState<Full | null>(isNew ? blank : null); const [loadErr, setLoadErr] = useState(''); const [dirty, setDirty] = useState(false); const [at, setAt] = useState('');
  const base = '/api/client-acquisition/content/posts';
  useEffect(() => { if (!isNew) api<{ post: Full }>(`${base}/${id}`).then((r) => setP(r.post)).catch((e: Error) => setLoadErr(e.message)); }, [id, isNew]);
  if (loadErr) return <Modal title="Article" onClose={onClose}><Msg error={loadErr} /></Modal>;
  if (!p) return <Modal title="Article" onClose={onClose}><Skeleton h={200} /></Modal>;
  const set = <K extends keyof Full>(k: K, v: Full[K]) => { setP({ ...p, [k]: v }); setDirty(true); };
  const editable = can('content.edit') && p.status !== 'archived';
  const body = () => ({ title: p.title, excerpt: p.excerpt, contentHtml: p.contentHtml, seoTitle: p.seoTitle, metaDescription: p.metaDescription, primaryKeyword: p.primaryKeyword, featuredImageUrl: p.featuredImageUrl, featuredImageAlt: p.featuredImageAlt, categories: p.categories, tags: p.tags, ...(p.status === 'published' ? {} : { slug: p.slug || undefined }) });
  const save = () => act.run('save', async () => {
    const r = isNew ? await api<{ post: Full }>(base, 'POST', body()) : await api<{ post: Full }>(`${base}/${p.id}`, 'PATCH', body());
    setP(r.post); setDirty(false); onChanged(); return isNew ? 'Saved as a draft.' : 'Saved.';
  });
  const step = (a: string) => act.run(a, async () => {
    let seenAt = p.updatedAt; // what goes live is the version on this screen, not one changed meanwhile
    if (dirty) { const s = await api<{ post: Full }>(`${base}/${p.id}`, 'PATCH', body()); setP(s.post); setDirty(false); seenAt = s.post.updatedAt; }
    if (a === 'schedule' && !at) throw new Error('Choose when it should go live.');
    const r = await api<{ post: Full }>(`${base}/${p.id}/transition`, 'POST', { action: a, seenAt, ...(a === 'schedule' ? { scheduledFor: new Date(at).toISOString() } : {}) });
    setP((cur) => ({ ...(cur as Full), ...r.post })); onChanged(); return `Done: ${STATUS_LABEL[r.post.status] ?? r.post.status}.`;
  });
  const review = () => act.run('review', async () => { await api(`${base}/${p.id}/review`, 'POST'); const r = await api<{ post: Full }>(`${base}/${p.id}`); setP(r.post); onChanged(); return 'Reviewed again.'; });
  const again = () => act.run('again', async () => { const r = await api<{ alreadyQueued: boolean }>(`${base}/${p.id}/regenerate`, 'POST'); return r.alreadyQueued ? 'It is already queued to be written.' : 'The agent will write it again. Check the Topics tab for progress.'; });
  const steps = (STEPS[p.status] ?? []).filter((s) => can(s.need));
  const q = p.qualityReport;
  return (
    <Modal title={isNew ? 'Write an article' : p.title || 'Article'} onClose={() => { if (!dirty || window.confirm('Close without saving your changes?')) onClose(); }} wide>
      <div style={{ display: 'grid', gap: 14 }}>
        {!isNew && <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><Pill label={STATUS_LABEL[p.status] ?? p.status} tone={STATUS_TONE[p.status]} /><span className="acq-faint" style={{ fontSize: 12.5 }}>{p.source === 'ai' ? 'Written by the agent: please read it before it goes live.' : 'Written by your team.'}</span>{p.status === 'published' && <span className="acq-faint" style={{ fontSize: 12.5 }}>Live at <code>/api/v1/content/posts/{p.slug}</code></span>}{p.status === 'published' && <CopyButton text={p.slug} label="Copy slug" />}</div>}
        <Msg error={act.error} ok={act.ok} onClose={act.clear} />
        {p.status === 'published' && editable && <div className="acq-notice">This article is live. Changes you save go out to your website straight away.</div>}
        <Field id="ar-title" label="Title"><input id="ar-title" className="acq-input" maxLength={200} value={p.title} disabled={!editable} onChange={(e) => set('title', e.target.value)} /></Field>
        <Field id="ar-slug" label="Web address (slug)" hint={p.status === 'published' ? 'A live article’s address cannot change, because websites already link to it.' : 'Letters, numbers and dashes. Leave empty to make it from the title.'}><input id="ar-slug" className="acq-input" maxLength={120} value={p.slug} disabled={!editable || p.status === 'published'} onChange={(e) => set('slug', e.target.value)} /></Field>
        <Field id="ar-ex" label="Short summary" hint="Shown in lists and used as the default search description."><textarea id="ar-ex" className="acq-textarea" rows={2} maxLength={400} value={p.excerpt} disabled={!editable} onChange={(e) => set('excerpt', e.target.value)} /></Field>
        <Field id="ar-body" label="Article text (HTML)" hint="Headings, paragraphs, lists and links are kept. Scripts and styles are removed when it is saved."><textarea id="ar-body" className="acq-textarea" rows={14} style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12.5 }} value={p.contentHtml} disabled={!editable} onChange={(e) => set('contentHtml', e.target.value)} /></Field>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
          <Field id="ar-kw" label="Main keyword"><input id="ar-kw" className="acq-input" value={p.primaryKeyword ?? ''} disabled={!editable} onChange={(e) => set('primaryKeyword', e.target.value)} /></Field>
          <Field id="ar-st" label="Search title" hint="About 50–60 characters."><input id="ar-st" className="acq-input" value={p.seoTitle ?? ''} disabled={!editable} onChange={(e) => set('seoTitle', e.target.value)} /></Field>
          <Field id="ar-md" label="Search description" hint="About 140–160 characters."><input id="ar-md" className="acq-input" value={p.metaDescription ?? ''} disabled={!editable} onChange={(e) => set('metaDescription', e.target.value)} /></Field>
          <Field id="ar-img" label="Featured image address" hint="A link to an image you already host."><input id="ar-img" className="acq-input" placeholder="https://" value={p.featuredImageUrl ?? ''} disabled={!editable} onChange={(e) => set('featuredImageUrl', e.target.value)} /></Field>
          <Field id="ar-alt" label="Image description"><input id="ar-alt" className="acq-input" value={p.featuredImageAlt ?? ''} disabled={!editable} onChange={(e) => set('featuredImageAlt', e.target.value)} /></Field>
          <Field id="ar-cat" label="Categories" hint="Separate with commas."><input id="ar-cat" className="acq-input" value={p.categories.join(', ')} disabled={!editable} onChange={(e) => set('categories', e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} /></Field>
          <Field id="ar-tag" label="Tags" hint="Separate with commas."><input id="ar-tag" className="acq-input" value={p.tags.join(', ')} disabled={!editable} onChange={(e) => set('tags', e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} /></Field>
        </div>
        {!isNew && <OnWebsites id={p.id} />}
        {p.internalNotes && <div className="acq-warn"><b>Note from the agent:</b> {p.internalNotes}</div>}
        {q && (
          <Card title={<>Quality check <span className="acq-faint" style={{ fontWeight: 500, fontSize: 13 }}>{q.stale ? 'Edited since this check: run it again' : `${q.score}/100 · ${q.passed ? 'passed' : 'not passed'} · ${when(q.reviewedAt)}`}</span></>}>
            <ul style={{ display: 'grid', gap: 6, margin: 0, paddingLeft: 18, fontSize: 13.5 }}>{q.checks.filter((c) => c.status !== 'pass').map((c) => <li key={c.id}><b>{c.label}</b>{c.blocker ? ' (must fix)' : ''}: {c.detail}</li>)}{q.checks.every((c) => c.status === 'pass') && <li>Every check passed.</li>}</ul>
            <p className="acq-faint" style={{ fontSize: 12, marginTop: 8 }}>Checks look for invented statistics, prices and awards, keyword stuffing, copies of your other articles and missing search fields. They cannot judge whether the facts are right: you can.</p>
          </Card>)}
        {p.status === 'approved' && can('content.publish') && <Field id="ar-at" label="Schedule for"><input id="ar-at" type="datetime-local" className="acq-input" style={{ maxWidth: 260 }} value={at} onChange={(e) => setAt(e.target.value)} /></Field>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {editable && <button type="button" className="acq-btn acq-btn-primary" disabled={!!act.busy || (!dirty && !isNew)} onClick={() => void save()}>{act.busy === 'save' ? 'Saving…' : isNew ? 'Save draft' : 'Save changes'}</button>}
          {!isNew && steps.map((s) => <button key={s.a} type="button" className={`acq-btn ${s.primary ? 'acq-btn-green' : s.danger ? 'acq-btn-danger' : ''}`} disabled={!!act.busy} onClick={() => { if (s.a === 'archive' && p.status === 'published' && !window.confirm('Archiving removes this article from your website. Continue?')) return; if (s.a === 'unpublish' && !window.confirm('Unpublishing removes this article from your website. Continue?')) return; void step(s.a); }}>{act.busy === s.a ? 'Working…' : s.label}</button>)}
          {!isNew && editable && <button type="button" className="acq-btn" disabled={!!act.busy} onClick={() => void review()}>{act.busy === 'review' ? 'Checking…' : 'Run quality check'}</button>}
          {!isNew && editable && p.source === 'ai' && p.byAgent && ['failed', 'draft'].includes(p.status) && <button type="button" className="acq-btn" disabled={!!act.busy} onClick={() => void again()}>Write again</button>}
        </div>
        {!can('content.edit') && <p className="acq-faint" style={{ fontSize: 12.5 }}>Your role can read articles but not change them.</p>}
      </div>
    </Modal>
  );
}

/** Where this article is on the connected websites. Nothing is shown when no website reports back. */
function OnWebsites({ id }: { id: string }) {
  const { data } = useApi<{ publications: Array<{ site: string; status: string; url: string | null; error: string | null }> }>(`/api/client-acquisition/content/connections?postId=${encodeURIComponent(id)}`);
  if (!data?.publications.length) return null;
  const word: Record<string, string> = { published: 'Posted', draft: 'Draft on the website', kept: 'Left as edited there', failed: 'Failed' };
  return (
    <div className="acq-notice"><b>On your websites</b>
      {data.publications.map((x) => <div key={x.site} style={{ fontSize: 13 }}>{x.site}: {word[x.status] ?? x.status}{x.url && <> · <a className="acq-link" href={x.url} target="_blank" rel="noopener noreferrer">View</a></>}{x.error && x.status !== 'draft' && <> · {x.error}</>}</div>)}
    </div>
  );
}
