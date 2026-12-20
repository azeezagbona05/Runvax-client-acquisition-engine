'use client';

import { useEffect, useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Card, Skeleton } from '@/components/acq/ui';
import { TRACK_FIELDS, TRACK_KEYS, type TrackField } from '@/lib/studio/tracking/config';

type Row = Partial<Record<TrackField, string | null>> & { consentMode?: string | null };

/** Tracking IDs for the organization (url /api/studio/tracking) or one campaign. Saving needs a manager; the server says so if you are not one. */
export default function TrackingForm({ url, campaign }: { url: string; campaign: boolean }) {
  const { data, error, reload } = useApi<{ tracking: Row | null; defaults?: Row | null }>(url);
  const [f, setF] = useState<Record<string, string>>({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setF(Object.fromEntries([...TRACK_KEYS, 'consentMode' as const].map((k) => [k, data.tracking?.[k] ?? '']))); }, [data]);
  if (error) return <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>;
  if (!data) return <Skeleton h={200} />;
  const inherited = (k: TrackField) => (campaign && data.defaults?.[k] ? `Using your default: ${data.defaults[k]}` : TRACK_FIELDS[k].hint);
  const save = async () => { setBusy(true); setMsg(''); const r = await api(url, { method: 'PUT', body: f }); setBusy(false); setMsg(r.ok ? 'Saved.' : r.error); if (r.ok) reload(); };
  return (
    <>
      <Card title="Tracking IDs" pad>
        <p className="acq-sub" style={{ fontSize: 13 }}>Copy each ID from your own advertising or analytics account. RUNVAX does not connect to those accounts, and only these IDs can be entered, never script. Leave a box empty {campaign ? 'to use your organization default.' : 'if you do not use that service.'}</p>
        {TRACK_KEYS.map((k) => (
          <label key={k} style={{ display: 'block', marginBottom: 10 }}><span style={{ fontSize: 13 }}>{TRACK_FIELDS[k].label}</span>
            <input className="acq-input" value={f[k] ?? ''} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} style={{ width: '100%' }} autoComplete="off" spellCheck={false} />
            <span className="acq-sub" style={{ fontSize: 11 }}>{inherited(k)}</span></label>
        ))}
      </Card>
      <Card title="Visitor consent" pad>
        <label style={{ display: 'block', fontSize: 13 }}>Before loading these tools
          <select className="acq-input" value={f.consentMode ?? ''} onChange={(e) => setF((x) => ({ ...x, consentMode: e.target.value }))} style={{ display: 'block', marginTop: 4 }}>
            <option value="">{campaign ? `Use your default (${data.defaults?.consentMode === 'off' ? 'load without asking' : 'ask the visitor'})` : 'Ask the visitor (recommended)'}</option>
            <option value="ask">Ask the visitor</option>
            <option value="off">Load without asking</option>
          </select></label>
        <p className="acq-sub" style={{ fontSize: 12 }}>Many countries require consent before advertising cookies are set. Only choose &quot;load without asking&quot; if you have checked that you are allowed to. Visitors whose browser says not to track them are never tracked, whichever you choose.</p>
      </Card>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><button className="acq-btn acq-btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>{msg && <span role="status" style={{ fontSize: 13 }}>{msg}</span>}</div>
    </>
  );
}
