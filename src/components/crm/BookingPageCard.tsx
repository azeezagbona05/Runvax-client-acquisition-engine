'use client';
import { useEffect, useState } from 'react';
import { useOrg } from '@/context/OrgContext';
import { api, type SchedConfig } from './api';
import { Err, Pill } from './parts';
import { Card } from '@/components/acq/ui';

/** Switches the public booking page on and sets its address. */
export default function BookingPageCard({ page, reload }: { page: SchedConfig['page']; reload: () => void }) {
  const [slug, setSlug] = useState(page.slug || page.suggested), [intro, setIntro] = useState(page.intro), [err, setErr] = useState(''), [said, setSaid] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { setSlug(page.slug || page.suggested); setIntro(page.intro); }, [page.slug, page.suggested, page.intro]);
  const { active } = useOrg(), manager = !!active && ['owner', 'admin', 'manager'].includes(active.role);
  const save = async (body: Record<string, unknown>, ok: string) => { setBusy(true); const r = await api('/api/crm-core/scheduling/config', { method: 'POST', body: { kind: 'page', ...body } }); setBusy(false); if (r.ok) { setErr(''); setSaid(ok); reload(); } else { setSaid(''); setErr(r.error); } };
  const toggle = () => { if (page.on && !confirm('Switch the booking page off? The link will stop working until you switch it on again.')) return; void save(page.on ? { on: false } : { on: true, slug, intro }, page.on ? 'The page is off.' : 'The page is on.'); };
  return (
    <Card title="Booking page">
      <p className="acq-sub" style={{ marginBottom: 10 }}>A page where customers choose a free time themselves. It offers the same times as your calendar and follows the same rules. <Pill tone={page.on ? 'acq-pill-green' : 'acq-pill-gray'}>{page.on ? 'On' : 'Off'}</Pill></p>
      <Err msg={err} />{said && <div role="status" className="acq-sub" style={{ marginBottom: 8 }}>{said}</div>}
      {page.on && page.url && <div className="crm-bar" style={{ marginBottom: 10 }}><a href={page.url} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline', overflowWrap: 'anywhere' }}>{page.url}</a><button className="acq-btn" onClick={() => void navigator.clipboard?.writeText(page.url!).then(() => setSaid('Link copied.'), () => setErr('Could not copy. Select the link and copy it.'))}>Copy link</button></div>}
      {!page.ready && !page.on && <p className="crm-note">Add a service first, then give somebody who offers it working hours under Availability &amp; Staff.</p>}
      {!manager ? <p className="acq-faint">Managers can switch it on and change it.</p> : <div className="crm-form">
        <label>Page address<input className="acq-input" value={slug} maxLength={50} placeholder="bright-smiles" onChange={(e) => setSlug(e.target.value.toLowerCase())} /><span className="acq-faint" style={{ fontWeight: 400 }}>Ends with /book/{slug || '…'}{page.on ? '. Changing it stops the old link working.' : ''}</span></label>
        <label>Welcome text (optional)<textarea className="acq-input" rows={2} maxLength={400} style={{ height: 'auto' }} value={intro} onChange={(e) => setIntro(e.target.value)} /></label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className={`acq-btn${page.on ? '' : ' acq-btn-primary'}`} disabled={busy || (!page.on && !page.ready)} onClick={toggle}>{page.on ? 'Switch off' : 'Switch on'}</button>
          {(slug !== page.slug || intro !== page.intro) && (page.on || page.slug) && <button className="acq-btn acq-btn-primary" disabled={busy} onClick={() => void save({ slug, intro }, 'Saved.')}>Save changes</button>}
        </div>
      </div>}
    </Card>
  );
}
