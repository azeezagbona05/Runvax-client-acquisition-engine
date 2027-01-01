'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { privatePage } from '@/lib/privatePage';

/** Sends one first-party page view per navigation. The server decides what, if anything, to keep. */
export default function GrowthTracker() {
  const pathname = usePathname();
  const last = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname || last.current === pathname || pathname.startsWith('/book/') || privatePage(pathname)) return; // a customer's own link is private
    const load = last.current === null; // only the first one after a full page load is an arrival
    last.current = pathname;
    const q = new URLSearchParams(window.location.search);
    void fetch('/api/growth/collect', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: pathname,
        load,
        referrer: load ? document.referrer : '',
        utm: { source: q.get('utm_source'), medium: q.get('utm_medium'), campaign: q.get('utm_campaign') },
      }),
    }).catch(() => {});
  }, [pathname]);

  return null;
}
