'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

type ListRow = { id: string; name: string; count: number };
const NEW = '__new';

/** Saves the selected prospects to a lead list (an existing one, or a new one named here). Duplicates are merged by the server. */
export default function SaveToList({ count, build, onDone, onError }: { count: number; build: () => unknown[]; onDone: (msg: string, listId: string) => void; onError: (msg: string) => void }) {
  const [lists, setLists] = useState<ListRow[] | null>(null);
  const [choice, setChoice] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [canWrite, setCanWrite] = useState(true);

  const load = () => fetch('/api/client-acquisition/lead-lists').then((r) => (r.ok ? r.json() : null)).then((j: { lists?: ListRow[]; canWrite?: boolean } | null) => { setLists(j?.lists ?? []); setCanWrite(j?.canWrite !== false); }).catch(() => setLists([]));
  useEffect(() => { void load(); }, []);

  const save = async () => {
    const items = build();
    if (!items.length) { onError('Nothing to save from the selection.'); return; }
    setBusy(true);
    try {
      let listId = choice;
      if (choice === NEW) {
        const res = await fetch('/api/client-acquisition/lead-lists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
        const j = await res.json().catch(() => ({})) as { id?: string; error?: string; existing?: { id: string } };
        if (res.status === 409 && j.existing) listId = j.existing.id;
        else if (!res.ok || !j.id) { onError(j.error ?? 'Could not create the list.'); return; }
        else listId = j.id;
      }
      const res = await fetch(`/api/client-acquisition/lead-lists/${listId}/items`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) });
      const j = await res.json().catch(() => ({})) as { added?: number; merged?: number; skipped?: number; error?: string };
      if (!res.ok) { onError(j.error ?? 'Could not save them.'); return; }
      onDone(`Saved ${j.added ?? 0} new${j.merged ? `, ${j.merged} already there and updated` : ''}${j.skipped ? `, ${j.skipped} skipped (nothing to identify them by)` : ''}.`, listId);
      setName(''); void load();
    } catch { onError('Could not save them.'); } finally { setBusy(false); }
  };

  if (!canWrite) return null;
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <select className="acq-select" aria-label="Save to lead list" style={{ width: 'auto', minWidth: 170, height: 36 }} value={choice} onChange={(e) => setChoice(e.target.value)}>
        <option value="">Save to a list…</option>
        {(lists ?? []).map((l) => <option key={l.id} value={l.id}>{l.name} ({l.count})</option>)}
        <option value={NEW}>+ New list…</option>
      </select>
      {choice === NEW && <input className="acq-input" aria-label="New list name" style={{ width: 160, height: 36 }} placeholder="List name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />}
      <button type="button" className="acq-btn acq-btn-sm" disabled={busy || !count || !choice || (choice === NEW && name.trim().length < 2)} onClick={() => void save()}>{busy ? <Loader2 size={14} className="animate-spin" /> : null} Save {count || ''} to list</button>
    </span>
  );
}
