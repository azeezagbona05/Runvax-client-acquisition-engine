'use client';
import { useEffect, useRef } from 'react';

/** For a row of tabs that scrolls sideways on a phone: brings the current one into view, moving only the row and never the page. */
export function useShowCurrent<T extends HTMLElement>(key: string) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const row = ref.current, on = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!row || !on || row.scrollWidth <= row.clientWidth) return;
    const r = row.getBoundingClientRect(), t = on.getBoundingClientRect();
    row.scrollLeft += t.left - r.left - (r.width - t.width) / 2;
  }, [key]);
  return ref;
}
