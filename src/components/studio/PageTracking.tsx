'use client';

import { useEffect, useRef, useState } from 'react';
import { hasVendors, type ResolvedTracking } from '@/lib/studio/tracking/config';
import type { EventKind } from '@/lib/studio/tracking/events';
import { loadVendors, sendToVendors } from '@/lib/studio/tracking/vendors';
import { readAttribution } from './attribution';

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`);
/** The visitor's browser asked not to be tracked (Global Privacy Control or Do Not Track): no pixels, no banner, no analytics events. */
const optedOut = () => typeof navigator !== 'undefined' && ((navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true || navigator.doNotTrack === '1');
type Choice = 'granted' | 'denied' | null;

/**
 * Tracking for a PUBLISHED page only. Our own event counts need no cookie. Third-party pixels load only if the business configured them and, unless the
 * business turned asking off, only after the visitor accepts.
 */
export default function PageTracking({ slug, tracking, appointment }: { slug: string; tracking: ResolvedTracking; appointment: boolean }) {
  const vendors = hasVendors(tracking); const key = `cp_consent_${slug}`;
  const [choice, setChoice] = useState<Choice>(null); const [ready, setReady] = useState(false); const [blocked, setBlocked] = useState(false); const [open, setOpen] = useState(false);
  const pixelsOn = useRef(false); const viewId = useRef(''); const last = useRef<Record<string, number>>({});

  const record = (kind: EventKind, eventId: string) => {
    if (optedOut()) return;
    void fetch(`/api/c/${slug}/event`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, eventId, attribution: readAttribution(slug) }) }).catch(() => null);
  };
  const emit = (kind: EventKind, eventId = newId()) => { record(kind, eventId); if (pixelsOn.current) sendToVendors(tracking, kind, eventId); };

  useEffect(() => {
    setBlocked(optedOut());
    try { const v = localStorage.getItem(key); if (v === 'granted' || v === 'denied') setChoice(v); } catch { /* private mode: ask again */ }
    setReady(true);
    const w = window as unknown as { __cpViewed?: Record<string, string> };
    w.__cpViewed ??= {};
    if (!w.__cpViewed[slug]) { w.__cpViewed[slug] = newId(); record('page_viewed', w.__cpViewed[slug]); }
    viewId.current = w.__cpViewed[slug];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  useEffect(() => {
    if (!ready || blocked || !vendors || pixelsOn.current || !(tracking.consentMode === 'off' || choice === 'granted')) return;
    loadVendors(tracking); pixelsOn.current = true; sendToVendors(tracking, 'page_viewed', viewId.current);
  }, [ready, blocked, vendors, choice, tracking]);

  useEffect(() => {
    const once = (kind: EventKind) => { const now = Date.now(); if (now - (last.current[kind] ?? 0) < 1000) return; last.current[kind] = now; emit(kind); };
    const click = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('[data-action]')?.getAttribute('data-action');
      const kind = a === 'phone' ? 'phone_clicked' : a === 'whatsapp' ? 'whatsapp_clicked' : a === 'email' ? 'email_clicked' : a === 'cta' ? 'cta_clicked' : null;
      if (kind) once(kind);
    };
    // The server records the submission and any appointment request itself; here they are only passed to the pixels, with the same ids.
    const lead = (e: Event) => {
      const sid = (e as CustomEvent<{ submissionId: string }>).detail?.submissionId; if (!sid || !pixelsOn.current) return;
      sendToVendors(tracking, 'form_submitted', `sub:${sid}`); if (appointment) sendToVendors(tracking, 'appointment_requested', `apt:${sid}`);
    };
    let seen = false;
    const form = document.getElementById('enquire');
    const io = form && 'IntersectionObserver' in window ? new IntersectionObserver((es) => { if (!seen && es.some((x) => x.isIntersecting)) { seen = true; emit('form_viewed'); io?.disconnect(); } }, { threshold: 0.25 }) : null;
    if (form && io) io.observe(form);
    document.addEventListener('click', click, true); window.addEventListener('cp:lead', lead);
    return () => { document.removeEventListener('click', click, true); window.removeEventListener('cp:lead', lead); io?.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, tracking, appointment]);

  const decide = (v: 'granted' | 'denied') => {
    try { localStorage.setItem(key, v); } catch { /* still applies to this visit */ }
    setChoice(v); setOpen(false);
    if (v === 'denied' && pixelsOn.current) window.location.reload(); // a script already running can only be removed by starting over
  };
  if (!ready || !vendors || blocked || tracking.consentMode !== 'ask') return null;
  if (choice && !open) return <button type="button" className="cp-privacy" onClick={() => setOpen(true)}>Privacy choices</button>;
  return (
    <div className="cp-consentbar" role="dialog" aria-label="Privacy choice">
      <p>We would like to use cookies and similar tools from advertising and analytics providers to measure how our ads perform. The page works the same either way.</p>
      <div><button type="button" onClick={() => decide('granted')}>Accept</button><button type="button" onClick={() => decide('denied')}>Decline</button></div>
    </div>
  );
}
