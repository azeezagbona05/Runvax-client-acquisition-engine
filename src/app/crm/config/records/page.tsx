'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';

export default function Tags() {
  const { data, error, reload } = useApi<{ tags: { tag: string; count: number }[] }>('/api/crm-core/tags');
  const [err, setErr] = useState('');
  const change = async (tag: string, to: string | null) => { const r = await api('/api/crm-core/tags', { method: 'POST', body: { tag, to } }); if (r.ok) { setErr(''); reload(); } else setErr(r.error); };
  return (
    <>
      <Title title="Tags" sub="Rename or remove the labels on your contacts. Renaming to a tag that exists joins the two. Managers and above." right={<Link className="acq-btn" href="/crm/settings">← Settings</Link>} />
      <Err msg={error || err} />
      {!data ? (!error && <Skeleton h={120} />) : <Card>
        {data.tags.length === 0 ? <EmptyState title="No tags yet" body="Add a tag to a contact and it appears here." /> : (
          <ul className="crm-list">{data.tags.map((t) => (
            <li key={t.tag} className="crm-row crm-tag" style={{ flexWrap: 'wrap' }}>
              <form className="grow" style={{ display: 'flex', gap: 8 }} onSubmit={(e) => { e.preventDefault(); const to = String(new FormData(e.currentTarget).get('to') ?? '').trim(); if (to && to !== t.tag) void change(t.tag, to); }}>
                <input className="acq-input" name="to" aria-label={`Name of tag ${t.tag}`} defaultValue={t.tag} />
                <button type="submit" className="acq-btn acq-btn-sm" aria-label={`Rename ${t.tag}`}>Rename</button>
              </form>
              <span className="acq-faint" style={{ fontSize: 13 }}>{t.count} {t.count === 1 ? 'contact' : 'contacts'}</span>
              <button type="button" className="acq-btn acq-btn-sm acq-btn-danger" aria-label={`Remove ${t.tag}`} onClick={() => { if (confirm(`Remove the tag ${t.tag} from ${t.count} ${t.count === 1 ? 'contact' : 'contacts'}?`)) void change(t.tag, null); }}>Remove</button>
            </li>))}</ul>
        )}
      </Card>}
    </>
  );
}
