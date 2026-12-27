'use client';

import { useEffect } from 'react';

/**
 * The page's scroll effects, in one small script (no animation library).
 *  - [data-reveal]: fades and rises the first time it is seen.
 *  - [data-scroll]: gets `--p`, 0 → 1, as it travels through the screen; CSS turns that into zoom and depth.
 * The server's HTML is fully visible on its own: only things still below the screen are hidden before revealing,
 * and nothing moves for people who ask for reduced motion.
 */
export default function ScrollFx() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.mk');
    if (!root || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    root.dataset.motion = 'on';

    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { (e.target as HTMLElement).dataset.reveal = 'in'; io.unobserve(e.target); }
    }, { rootMargin: '0px 0px -8% 0px' });
    root.querySelectorAll<HTMLElement>('[data-reveal]').forEach((el) => {
      if (el.getBoundingClientRect().top > window.innerHeight) { el.dataset.reveal = 'wait'; io.observe(el); }
    });

    const tracked = Array.from(root.querySelectorAll<HTMLElement>('[data-scroll]'));
    let frame = 0;
    const update = () => {
      frame = 0;
      const vh = window.innerHeight;
      root.style.setProperty('--page', (window.scrollY / Math.max(1, document.documentElement.scrollHeight - vh)).toFixed(4));
      for (const el of tracked) {
        const r = el.getBoundingClientRect();
        if (r.bottom < -200 || r.top > vh + 200) continue;
        const mode = el.dataset.scroll;
        // hero: from the top of the page; enter: as it comes up the screen; through: while it crosses the middle.
        const p = mode === 'hero' ? window.scrollY / (vh * 0.75)
          : mode === 'through' ? (vh * 0.6 - r.top) / Math.max(1, r.height)
          : (vh - r.top) / (vh * 0.75);
        el.style.setProperty('--p', Math.min(1, Math.max(0, p)).toFixed(3));
      }
    };
    const queue = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    // With a mouse, the hero scene leans a little toward the pointer (--mx, --my: -1 to 1).
    const hero = root.querySelector<HTMLElement>('.mk-hero');
    let lean = 0;
    const point = (e: PointerEvent) => {
      if (lean || !hero || e.pointerType !== 'mouse') return;
      lean = requestAnimationFrame(() => {
        lean = 0;
        hero.style.setProperty('--mx', ((e.clientX / window.innerWidth) * 2 - 1).toFixed(3));
        hero.style.setProperty('--my', ((e.clientY / window.innerHeight) * 2 - 1).toFixed(3));
      });
    };
    hero?.addEventListener('pointermove', point, { passive: true });

    // Cards marked [data-spot] carry a light that follows the mouse (--x, --y inside the card).
    const spot = (e: PointerEvent) => {
      const card = e.pointerType === 'mouse' ? (e.target as Element).closest<HTMLElement>('[data-spot]') : null;
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--x', `${Math.round(e.clientX - r.left)}px`);
      card.style.setProperty('--y', `${Math.round(e.clientY - r.top)}px`);
    };
    root.addEventListener('pointermove', spot, { passive: true });

    return () => {
      root.removeEventListener('pointermove', spot);
      hero?.removeEventListener('pointermove', point);
      cancelAnimationFrame(lean);
      io.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
      delete root.dataset.motion;
    };
  }, []);
  return null;
}
