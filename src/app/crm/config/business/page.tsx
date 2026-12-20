'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, useApi, useMembers, SOURCE_LABEL, STATUS_LABEL } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';
import { LEAD_SOURCES, LEAD_STATUSES } from '@/lib/crm/core/normalize';

interface Setup {
  canManage: boolean; canAdmin: boolean; businessType: string; businessTypes: { id: string; label: string }[];
  terms: Record<string, string>; wording: Record<string, string>; defaultCountryCode: string;
  labels: { status: Record<string, string>; source: Record<string, string> }; assignment: { mode: string; members: string[] };
  suggested: { fields: { entity: string; label: string }[]; pipeline: { name: string; stages: string[] } | null };
}
const WORDS: [string, string][] = [['customer', 'One customer'], ['customers', 'Several customers'], ['appointment', 'One appointment'], ['appointments', 'Several appointments']];

// The usual names that plain capitalising would get wrong.
const FIXED: Record<string, string> = { ai_receptionist: 'AI Receptionist', whatsapp: 'WhatsApp' };

export default function BusinessSetup() {
  const { data: d, error, reload } = useApi<Setup>('/api/crm-core/setup');
  const [err, setErr] = useState(''), [msg, setMsg] = useState('');
  const [form, setForm] = useState<{ wording: Record<string, string>; code: string; labels: Setup['labels']; mode: string; members: string[] } | null>(null);
  const { members, name } = useMembers();
  useEffect(() => { if (d) setForm({ wording: d.wording, code: d.defaultCountryCode, labels: d.labels, mode: d.assignment.mode, members: d.assignment.members }); }, [d]);
  const save = async (body: Record<string, unknown>, done: string) => {
    setMsg('');
    const r = await api('/api/crm-core/setup', { method: 'POST', body });
    if (!r.ok) return setErr(r.error);
    setErr(''); setMsg(done); reload();
  };
  if (!d || !form) return <><Title title="Your business" /><Err msg={error} />{!error && <Skeleton h={160} />}</>;
  const off = !d.canManage, workers = members.filter((m) => m.role !== 'viewer');
  const rename = (group: 'status' | 'source', key: string, v: string) => setForm({ ...form, labels: { ...form.labels, [group]: { ...form.labels[group], [key]: v } } });
  const names = (group: 'status' | 'source', keys: readonly string[], shown: Record<string, string>) => keys.map((k) => (
    <label key={k}>{FIXED[k] ?? k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ')}<input className="acq-input" disabled={off} placeholder={d.labels[group][k] ? '' : shown[k]} value={form.labels[group][k] ?? ''} onChange={(e) => rename(group, k, e.target.value)} /></label>));
  return (
    <>
      <Title title="Your business" sub="Make the CRM use your words and work the way you do." right={<Link className="acq-btn" href="/crm/settings">← Settings</Link>} />
      <Err msg={error || err} />
      {msg && <p role="status" className="acq-sub" style={{ marginBottom: 10 }}>{msg}</p>}
      {off && <p className="acq-sub" style={{ marginBottom: 10 }}>You can look, but only managers and above can change these.</p>}
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))', alignItems: 'start' }}>
        <Card title="Kind of business">
          <div className="crm-form">
            <label>Business type<select className="acq-input" disabled={off} value={d.businessType} onChange={(e) => void save({ businessType: e.target.value }, 'Business type saved.')}>{d.businessTypes.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select></label>
            {(d.suggested.fields.length > 0 || d.suggested.pipeline) ? <>
              <p className="acq-sub" style={{ fontSize: 13 }}>Suggested for this kind of business:
                {d.suggested.fields.length > 0 && <><br />Extra details: {d.suggested.fields.map((f) => f.label).join(', ')}.</>}
                {d.suggested.pipeline && <><br />A “{d.suggested.pipeline.name}” pipeline: {d.suggested.pipeline.stages.join(' → ')}.</>}
              </p>
              {d.canAdmin ? <div><button type="button" className="acq-btn acq-btn-sm" onClick={() => void save({ action: 'apply_suggested' }, 'Added. You can change or delete them under Custom fields and Pipelines.')}>Add these</button></div> : <p className="acq-faint" style={{ fontSize: 12.5 }}>An admin can add them.</p>}
            </> : <p className="acq-faint" style={{ fontSize: 12.5 }}>The suggested fields and pipeline are already set up.</p>}
          </div>
        </Card>
        <Card title="Your words">
          <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void save({ wording: form.wording, defaultCountryCode: form.code }, 'Saved. Reload the page to see it everywhere.'); }}>
            <p className="acq-faint" style={{ fontSize: 12.5 }}>Used on the Overview and Reports. Leave blank to use the usual word for your business type.</p>
            {WORDS.map(([k, label]) => <label key={k}>{label}<input className="acq-input" disabled={off} placeholder={d.terms[k]} value={form.wording[k] ?? ''} onChange={(e) => setForm({ ...form, wording: { ...form.wording, [k]: e.target.value } })} /></label>)}
            <label>Phone country code, for numbers typed without one<input className="acq-input" inputMode="numeric" disabled={off} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></label>
            <div><button type="submit" className="acq-btn acq-btn-primary" disabled={off}>Save</button></div>
          </form>
        </Card>
        <Card title="Who gets new enquiries">
          <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void save({ assignment: { mode: form.mode, members: form.members } }, 'Assignment rule saved.'); }}>
            <label>Rule<select className="acq-input" disabled={off} value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value, members: [] })}><option value="off">Leave them unassigned</option><option value="person">Give them all to one person</option><option value="round_robin">Share them between several people</option></select></label>
            {form.mode === 'person' && <label>Person<select className="acq-input" disabled={off} value={form.members[0] ?? ''} onChange={(e) => setForm({ ...form, members: e.target.value ? [e.target.value] : [] })}><option value="">Choose</option>{workers.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select></label>}
            {form.mode === 'round_robin' && <fieldset style={{ border: 0, padding: 0 }}><legend style={{ fontSize: 13 }}>People</legend>{workers.map((m) => <label key={m.userId} style={{ display: 'flex', gap: 8, flexDirection: 'row', alignItems: 'center' }}><input type="checkbox" disabled={off} checked={form.members.includes(m.userId)} onChange={(e) => setForm({ ...form, members: e.target.checked ? [...form.members, m.userId] : form.members.filter((x) => x !== m.userId) })} />{name(m.userId)}</label>)}<p className="acq-faint" style={{ fontSize: 12.5 }}>Each new enquiry goes to whoever has the fewest open ones.</p></fieldset>}
            <p className="acq-faint" style={{ fontSize: 12.5 }}>Applies to enquiries that arrive by themselves, such as from the receptionist or a landing page. A customer who already has an owner stays with them. Agents only see their own and unassigned customers.</p>
            <div><button type="submit" className="acq-btn acq-btn-primary" disabled={off}>Save rule</button></div>
          </form>
        </Card>
        <Card title="Names for statuses and sources">
          <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void save({ labels: form.labels }, 'Names saved. Reload the page to see them everywhere.'); }}>
            <p className="acq-faint" style={{ fontSize: 12.5 }}>Only the wording changes. Type a new name, or leave blank for the usual one.</p>
            <b style={{ fontSize: 13 }}>Lead statuses</b>{names('status', LEAD_STATUSES, STATUS_LABEL)}
            <b style={{ fontSize: 13 }}>Lead sources</b>{names('source', LEAD_SOURCES, SOURCE_LABEL)}
            <div><button type="submit" className="acq-btn acq-btn-primary" disabled={off}>Save names</button></div>
          </form>
        </Card>
      </div>
    </>
  );
}
