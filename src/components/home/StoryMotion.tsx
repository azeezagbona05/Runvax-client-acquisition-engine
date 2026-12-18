'use client';

import { useEffect } from 'react';
import { loadGsap, prefersReducedMotion } from './motion';

/**
 * Scroll choreography for the public home page. Renders nothing. Content is fully visible
 * without it: reveals only hide things once JS has added .rvx-js, and reduced motion skips
 * everything except the journey rail's active state.
 */
export default function StoryMotion() {
  useEffect(() => {
    const story = document.querySelector('[data-rvx-story]');
    if (!story) return;
    const reduced = prefersReducedMotion();

    // Journey rail: which chapter is on screen.
    const steps = Array.from(document.querySelectorAll<HTMLElement>('[data-rail-step]'));
    const chapters = Array.from(document.querySelectorAll<HTMLElement>('[data-chapter]'));
    const fill = document.querySelector<HTMLElement>('[data-rail-fill]');
    const setActive = (i: number) => {
      steps.forEach((s, k) => s.setAttribute('data-on', String(k <= i)));
      fill?.style.setProperty('--p', String(chapters.length > 1 ? i / (chapters.length - 1) : 1));
    };
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.chapter)); });
    }, { rootMargin: '-45% 0px -45% 0px' });
    chapters.forEach((c) => io.observe(c));

    if (reduced) return () => io.disconnect();

    // Reveals
    document.documentElement.classList.add('rvx-js');
    const reveals = Array.from(story.querySelectorAll<HTMLElement>('.rvx-reveal'));
    const rio = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); rio.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    reveals.forEach((r) => rio.observe(r));

    let ctx: { revert: () => void } | null = null;
    let cancelled = false;
    loadGsap().then(({ gsap, ScrollTrigger }) => {
      if (cancelled) return;
      ctx = gsap.context(() => {
        // Product screens tilt up into place as they arrive.
        gsap.utils.toArray<HTMLElement>('[data-shot] .rvx-frame').forEach((el) => {
          gsap.fromTo(el, { rotateX: 9, y: 60, scale: 0.96, opacity: 0.35, transformPerspective: 1400 }, {
            rotateX: 0, y: 0, scale: 1, opacity: 1, ease: 'none',
            scrollTrigger: { trigger: el, start: 'top 95%', end: 'top 45%', scrub: 0.6 },
          });
        });

        // Agent orchestration: signals travel along the connections, outbound then inbound.
        const pulses = gsap.utils.toArray<SVGPathElement>('[data-pulse]');
        pulses.forEach((p, i) => {
          const len = p.getTotalLength();
          gsap.set(p, { strokeDasharray: `26 ${len + 40}`, strokeDashoffset: 26 });
          gsap.to(p, { strokeDashoffset: -len, duration: 1.6 + len / 400, ease: 'power1.inOut', repeat: -1, delay: (i % 2) * 0.9 + Math.floor(i / 2) * 0.45, repeatDelay: 0.8 });
        });
        gsap.from('[data-orch] .node', {
          opacity: 0, y: 16, duration: 0.8, stagger: 0.12, ease: 'expo.out',
          scrollTrigger: { trigger: '[data-orch]', start: 'top 80%' },
        });

        // Chapter titles: a gentle kinetic lift.
        gsap.utils.toArray<HTMLElement>('.rvx-chapter h3, .rvx-sec-head .rvx-h2').forEach((el) => {
          gsap.from(el, { yPercent: 30, opacity: 0, duration: 1.1, ease: 'expo.out', scrollTrigger: { trigger: el, start: 'top 88%' } });
        });
      }, story);
      ScrollTrigger.refresh();
    });

    return () => { cancelled = true; io.disconnect(); rio.disconnect(); ctx?.revert(); document.documentElement.classList.remove('rvx-js'); };
  }, []);

  return null;
}
