'use client';

import { useEffect, useRef, useState } from 'react';

const TABS = [{ id: 'agents', label: 'AI employees' }, { id: 'campaign', label: 'Campaigns' }] as const;

/** Phones show one tour at a time; this picks which. Wider screens show both and never see it. */
export default function TourSwitch() {
  const [on, setOn] = useState<(typeof TABS)[number]['id']>('agents');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (window.location.hash === '#tour') setOn('campaign'); }, []);
  useEffect(() => { ref.current?.parentElement?.setAttribute('data-tour', on); }, [on]);
  return (
    <div className="mk-tour-switch mk-wrap" ref={ref}>
      <p>Product tour</p>
      <div role="group" aria-label="Choose a tour">
        {TABS.map((t) => <button key={t.id} type="button" aria-pressed={on === t.id} onClick={() => setOn(t.id)}>{t.label}</button>)}
      </div>
    </div>
  );
}
