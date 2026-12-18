/**
 * GSAP for the public home page, loaded on demand so it never weighs on the app's own pages.
 * Everything animated must also read correctly with motion off: callers check
 * prefersReducedMotion() and leave the server-rendered layout as it is.
 */
import type { gsap as GsapType } from 'gsap';
import type { ScrollTrigger as ScrollTriggerType } from 'gsap/ScrollTrigger';

let loading: Promise<{ gsap: typeof GsapType; ScrollTrigger: typeof ScrollTriggerType }> | null = null;

export function loadGsap() {
  if (!loading) {
    loading = Promise.all([import('gsap'), import('gsap/ScrollTrigger')]).then(([g, st]) => {
      const gsap = g.gsap ?? g.default;
      const ScrollTrigger = st.ScrollTrigger ?? st.default;
      gsap.registerPlugin(ScrollTrigger);
      return { gsap, ScrollTrigger };
    });
  }
  return loading;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
