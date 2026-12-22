'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Building2, Check, ChevronDown, Plus, User, X } from 'lucide-react';
import { ROLE_LABEL, useOrg, type OrgSummary } from '@/context/OrgContext';

const TINTS = ['#9333ea', '#7c3aed', '#a855f7', '#6d28d9', '#c026d3', '#8b5cf6'];
const tint = (id: string) => TINTS[Array.from(id).reduce((n, c) => n + c.charCodeAt(0), 0) % TINTS.length];

/** Logo when the organization has one, otherwise its initial on a purple tile. */
export function OrgAvatar({ org, size = 32 }: { org: Pick<OrgSummary, 'id' | 'name' | 'logoUrl'>; size?: number }) {
  const common = { width: size, height: size, borderRadius: Math.round(size * 0.28), flex: 'none' as const };
  if (org.logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={org.logoUrl} alt="" style={{ ...common, objectFit: 'cover', border: '1px solid var(--line)', background: '#fff' }} />;
  }
  return <span aria-hidden="true" style={{ ...common, background: tint(org.id), color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: Math.round(size * 0.45) }}>{(org.name.trim()[0] ?? '?').toUpperCase()}</span>;
}

function CreateOrgModal({ onClose }: { onClose: () => void }) {
  const { create } = useOrg();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) { setErr('Give the organization a name.'); return; }
    setBusy(true); setErr('');
    const r = await create(name.trim());
    setBusy(false);
    if (r.ok) onClose(); else setErr(r.error);
  };
  // Rendered outside the top bar: its backdrop-filter would otherwise trap this fixed popup underneath the sidebar.
  // .acq-root rather than body, so the popup keeps the app's colours and button styles.
  return createPortal(
    <div className="acq-modal-scrim" role="dialog" aria-modal="true" aria-label="Create organization" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="acq-modal" style={{ maxWidth: 440, padding: 24 }} onSubmit={submit}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <h2 className="acq-title" style={{ fontSize: 19 }}>Create an organization</h2>
            <p className="acq-sub" style={{ marginTop: 4, fontSize: 13.5 }}>A separate workspace for a business or team. You become its owner and can invite people later.</p>
          </div>
          <button type="button" className="acq-icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <label className="acq-sub" htmlFor="org-name" style={{ display: 'block', margin: '18px 0 6px', fontSize: 13, fontWeight: 600 }}>Organization name</label>
        <input id="org-name" className="acq-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} autoFocus placeholder="e.g. Acme Dental Group" />
        {err && <p role="alert" style={{ color: '#b91c1c', fontSize: 13, marginTop: 8 }}>{err}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
          <button type="button" className="acq-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="acq-btn acq-btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create organization'}</button>
        </div>
      </form>
    </div>,
    document.querySelector('.acq-root') ?? document.body,
  );
}

/**
 * The organization selector: who you are acting as, your role there, a way to switch and a way to create another.
 * `rail` is the collapsed sidebar (avatar only); `compact` is the phone top bar (avatar + chevron).
 */
export default function OrgSwitcher({ variant = 'sidebar', rail = false, onNavigate }: { variant?: 'sidebar' | 'compact' | 'header'; rail?: boolean; onNavigate?: () => void }) {
  const { available, active, orgs, switchTo, switching, error } = useOrg();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onClick = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', onClick); window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onClick); window.removeEventListener('keydown', onKey); };
  }, []);
  if (!available || !active) return null;

  const header = variant === 'header';
  const compact = variant === 'compact' || header;
  const choose = async (id: string) => { if (await switchTo(id)) { setOpen(false); onNavigate?.(); } };
  return (
    <div ref={ref} style={{ position: 'relative', padding: compact ? 0 : rail ? '0 10px 6px' : '0 12px 6px' }} data-org-switcher>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="listbox" aria-expanded={open} aria-label={`Organization: ${active.name}, ${ROLE_LABEL[active.role]}. Switch organization`} title={rail ? `${active.name} · ${ROLE_LABEL[active.role]}` : undefined}
        style={compact
          ? (header
            ? { display: 'inline-flex', alignItems: 'center', gap: 8, border: '1px solid var(--line)', borderRadius: 12, background: '#fff', padding: '4px 10px 4px 6px', maxWidth: 260 }
            : { display: 'inline-flex', alignItems: 'center', gap: 6, border: 0, background: 'transparent', padding: 2 })
          : { width: '100%', display: 'flex', alignItems: 'center', justifyContent: rail ? 'center' : 'flex-start', gap: 10, padding: rail ? '8px 0' : '8px 10px', border: '1px solid var(--line)', borderRadius: 12, background: '#fff', textAlign: 'left' }}>
        <OrgAvatar org={active} size={compact ? 30 : 32} />
        {!rail && !compact && <>
          <span style={{ flex: 1, minWidth: 0, lineHeight: 1.2 }}>
            <span className="acq-faint" style={{ display: 'block', fontSize: 10.5, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase' }}>Organization</span>
            <span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{active.name}</span>
            <span className="acq-sub" style={{ display: 'block', fontSize: 12 }}>{ROLE_LABEL[active.role]}</span>
          </span>
          <ChevronDown size={16} style={{ color: '#64748b', flex: 'none', transform: open ? 'rotate(180deg)' : undefined }} />
        </>}
        {header && (
          <span className="acq-only-desktop" style={{ minWidth: 0, lineHeight: 1.15, textAlign: 'left' }}>
            <span style={{ display: 'block', fontSize: 13.5, fontWeight: 700, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{active.name}</span>
            <span className="acq-sub" style={{ display: 'block', fontSize: 11.5 }}>{ROLE_LABEL[active.role]}</span>
          </span>
        )}
        {compact && <ChevronDown size={14} style={{ color: '#64748b' }} />}
      </button>
      {open && (
        <div className="acq-dropdown" role="listbox" aria-label="Organizations" style={{ top: 'calc(100% + 4px)', left: compact ? 0 : rail ? 10 : 12, right: compact || rail ? undefined : 12, width: compact || rail ? 280 : undefined, padding: 6, zIndex: 60 }}>
          <p className="acq-faint" style={{ padding: '6px 10px 4px', fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase' }}>Your organizations</p>
          {orgs.map((o) => {
            const on = o.id === active.id;
            return (
              <button key={o.id} type="button" role="option" aria-selected={on} disabled={switching} onClick={() => void choose(o.id)} className={`acq-nav-item${on ? ' active' : ''}`} style={{ width: '100%', height: 'auto', padding: '8px 10px', border: 0, background: on ? undefined : 'transparent', textAlign: 'left', gap: 10 }}>
                <OrgAvatar org={o} size={30} />
                <span style={{ flex: 1, minWidth: 0, lineHeight: 1.25 }}>
                  <span style={{ display: 'block', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.name}</span>
                  <span className="acq-faint" style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 400 }}>
                    {o.kind === 'personal' ? <User size={11} /> : <Building2 size={11} />}{o.kind === 'personal' ? 'Personal' : 'Business'} · {ROLE_LABEL[o.role]}
                  </span>
                </span>
                {on && <Check size={16} />}
              </button>
            );
          })}
          {error && <p role="alert" style={{ color: '#b91c1c', fontSize: 12.5, padding: '4px 10px' }}>{error}</p>}
          <div style={{ height: 1, background: 'var(--line)', margin: '6px 4px' }} />
          <button type="button" onClick={() => { setOpen(false); setCreating(true); }} className="acq-nav-item" style={{ width: '100%', height: 40, border: 0, background: 'transparent', textAlign: 'left' }}>
            <Plus size={17} /><span>Create organization</span>
          </button>
        </div>
      )}
      {creating && <CreateOrgModal onClose={() => setCreating(false)} />}
    </div>
  );
}
