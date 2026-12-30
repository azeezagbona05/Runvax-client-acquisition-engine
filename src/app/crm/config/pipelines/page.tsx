'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';

interface Pipe { id: string; name: string; currency: string; stages: { id: string; name: string; kind: string; probability: number | null }[] }

export default function Pipelines() {
  const { data, error, reload } = useApi<{ pipelines: Pipe[] }>('/api/crm-core/pipelines');
  const [err, setErr] = useState(''), [name, setName] = useState(''), [stage, setStage] = useState<Record<string, string>>({});
  const send = async (url: string, method: string, body: Record<string, unknown>) => { const r = await api(url, { method, body }); if (r.ok) { setErr(''); reload(); return true; } setErr(r.error); return false; };
  const act = (id: string, body: Record<string, unknown>) => send(`/api/crm-core/pipelines/${id}`, 'PATCH', body);
  return (
    <>
      <Title title="Pipelines and stages" sub="The steps a sale goes through in your business. Managers and above can change them." right={<Link className="acq-btn" href="/crm/pipeline">← Pipeline</Link>} />
      <Err msg={error || err} />
      {!data && !error && <Skeleton h={160} />}
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        {data?.pipelines.map((p) => (
          <Card key={p.id} title={p.name}>
            <div className="crm-fields" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <label className="acq-faint" style={{ fontSize: 12.5 }}>Name <input key={p.name} className="acq-input" defaultValue={p.name} onBlur={(e) => e.target.value !== p.name && void act(p.id, { action: 'rename', name: e.target.value })} style={{ width: 'auto' }} /></label>
              <label className="acq-faint" style={{ fontSize: 12.5 }}>Currency <input key={p.currency} className="acq-input" maxLength={3} defaultValue={p.currency} onBlur={(e) => e.target.value !== p.currency && void act(p.id, { action: 'rename', currency: e.target.value })} style={{ width: 80 }} /></label>
              {data.pipelines.length > 1 && <button type="button" className="acq-btn acq-btn-sm acq-btn-danger" onClick={() => { if (confirm(`Archive ${p.name}?`)) void act(p.id, { action: 'archive' }); }}>Archive</button>}
            </div>
            <ul className="crm-list">{p.stages.map((s, i) => (
              <li key={s.id} className="crm-row crm-stage" style={{ flexWrap: 'wrap' }}>
                <input key={s.name} className="acq-input grow" aria-label={`Name of stage ${i + 1}`} defaultValue={s.name} onBlur={(e) => e.target.value !== s.name && void act(p.id, { action: 'stage', stageId: s.id, name: e.target.value })} />
                <select className="acq-input" aria-label={`Type of ${s.name}`} value={s.kind} onChange={(e) => void act(p.id, { action: 'stage', stageId: s.id, kind: e.target.value })} style={{ width: 'auto' }}><option value="open">Still open</option><option value="won">Means won</option><option value="lost">Means lost</option></select>
                {s.kind === 'open' && <label className="acq-faint" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>Chance of winning <input key={s.probability ?? ''} className="acq-input" type="number" min={0} max={100} placeholder="—" aria-label={`Chance of winning from ${s.name}, percent`} defaultValue={s.probability ?? ''} onBlur={(e) => e.target.value !== String(s.probability ?? '') && void act(p.id, { action: 'stage', stageId: s.id, probability: e.target.value === '' ? null : Number(e.target.value) })} style={{ width: 70 }} /> %</label>}
                <button type="button" className="acq-btn acq-btn-sm" aria-label={`Move ${s.name} earlier`} disabled={i === 0} onClick={() => void act(p.id, { action: 'move_stage', stageId: s.id, direction: 'up' })}>↑</button>
                <button type="button" className="acq-btn acq-btn-sm" aria-label={`Move ${s.name} later`} disabled={i === p.stages.length - 1} onClick={() => void act(p.id, { action: 'move_stage', stageId: s.id, direction: 'down' })}>↓</button>
                <button type="button" className="acq-btn acq-btn-sm" aria-label={`Delete ${s.name}`} onClick={() => void act(p.id, { action: 'delete_stage', stageId: s.id })}>Delete</button>
              </li>))}</ul>
            <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 8 }}>The chance of winning is your own judgement, used only for the forecast. Leave it empty and that stage is left out of the estimate.</p>
            <form style={{ display: 'flex', gap: 8, marginTop: 8 }} onSubmit={async (e) => { e.preventDefault(); if (await act(p.id, { action: 'stage', name: stage[p.id] })) setStage({ ...stage, [p.id]: '' }); }}>
              <input className="acq-input" aria-label={`New stage in ${p.name}`} placeholder="New stage name" value={stage[p.id] ?? ''} onChange={(e) => setStage({ ...stage, [p.id]: e.target.value })} />
              <button type="submit" className="acq-btn acq-btn-sm" disabled={!stage[p.id]?.trim()}>Add stage</button>
            </form>
          </Card>
        ))}
        <Card title="Another pipeline">
          <p className="acq-sub" style={{ marginBottom: 8 }}>For a different kind of sale with its own steps.</p>
          <form style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} onSubmit={async (e) => { e.preventDefault(); if (await send('/api/crm-core/pipelines', 'POST', { name })) setName(''); }}>
            <input className="acq-input" aria-label="New pipeline name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} style={{ maxWidth: 320 }} />
            <button type="submit" className="acq-btn acq-btn-sm" disabled={!name.trim()}>Add pipeline</button>
          </form>
        </Card>
      </div>
    </>
  );
}
