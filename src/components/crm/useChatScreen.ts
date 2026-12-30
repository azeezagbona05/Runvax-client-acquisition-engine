'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Behaviour of a conversation screen (styles in crm.css):
 * - the message list starts at the newest message, and moves there again when one arrives (count every message, shown or not, so that
 *   bringing in earlier ones does not move the reader);
 * - on a phone the screen is sized to the part of the page the keyboard leaves visible, so the reply box stays above it.
 *   iOS does not shrink the page for its keyboard, so this has to be measured (--vvh and --vvt).
 */
export function useChatScreen(messageCount: number, view: string) {
  // State rather than refs: both elements only appear once the conversation has loaded.
  const [screenEl, screen] = useState<HTMLDivElement | null>(null);
  const listEl = useRef<HTMLDivElement | null>(null);
  const toLatest = useCallback(() => { const el = listEl.current; if (el) el.scrollTop = el.scrollHeight; }, []);
  const list = useCallback((el: HTMLDivElement | null) => { listEl.current = el; }, []);

  useEffect(() => { toLatest(); }, [messageCount, view, screenEl, toLatest]);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!screenEl || !vv) return;
    const fit = () => {
      if (vv.scale > 1.01) return; // pinch-zoomed: leave the layout alone
      const el = listEl.current;
      const atEnd = !!el && el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      screenEl.style.setProperty('--vvh', `${vv.height}px`);
      screenEl.style.setProperty('--vvt', `${vv.offsetTop}px`);
      if (atEnd) toLatest();
    };
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); };
  }, [screenEl, toLatest]);

  return { screen, list };
}
