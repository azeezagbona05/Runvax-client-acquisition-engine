'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import HeroNetwork, { mapBox } from './HeroNetwork';
import { toGrid } from './worldDots';
import { EXAMPLE_SEARCHES, focusDiscovery, prefillDiscovery } from './discoveryEvents';
import { loadGsap, prefersReducedMotion } from './motion';
import './home.css';

const LINE_1 = 'Your Next Client Is Out There.';
const LINE_2 = 'RUNVAX Will Find Them.';

/** Searches to try, pinned to the map at the sides so they never sit behind the headline. */
const SIGNALS = [
  { lng: -118.24, lat: 34.05, title: 'Restaurants', place: 'Los Angeles, USA' },
  { lng: 139.69, lat: 35.69, title: 'Real estate agencies', place: 'Tokyo, Japan' },
  { lng: 151.2, lat: -33.87, title: 'Dental clinics', place: 'Sydney, Australia' },
];
const SIGNAL_W = 252;

function Words({ text, className }: { text: string; className?: string }) {
  return (
    <span className={`rvx-line-mask ${className ?? ''}`}>
      {text.split(' ').map((w, i, a) => (
        <span key={i} className="rvx-word" data-word>{w}{i < a.length - 1 ? ' ' : ''}</span>
      ))}
    </span>
  );
}

export default function HomeHero() {
  const root = useRef<HTMLElement>(null);
  const [pins, setPins] = useState<Array<{ x: number; y: number; ok: boolean }>>([]);

  // Place the signals on the same map geometry the canvas uses.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const place = () => {
      const r = el.getBoundingClientRect();
      const b = mapBox(r.width, r.height);
      // The copy owns the middle of the hero; a card sits above its city, kept inside the side zone.
      const zone = (r.width - Math.max(780, r.width * 0.56)) / 2;
      setPins(SIGNALS.map((s) => {
        const [c, row] = toGrid(s.lng, s.lat);
        const x = b.left + (c + 0.5) * b.cell, y = b.top + (row + 0.5) * b.cell;
        const left = x < r.width / 2
          ? Math.min(Math.max(x - SIGNAL_W / 2, 24), zone - SIGNAL_W)
          : Math.max(Math.min(x - SIGNAL_W / 2, r.width - 24 - SIGNAL_W), r.width - zone);
        return { x: left, y: y - 64, ok: zone >= SIGNAL_W + 24 };
      }));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Entrance and the scroll hand-off into the discovery workspace.
  useEffect(() => {
    if (prefersReducedMotion()) return;
    let ctx: { revert: () => void } | null = null;
    let cancelled = false;
    loadGsap().then(({ gsap }) => {
      if (cancelled || !root.current) return;
      ctx = gsap.context(() => {
        const tl = gsap.timeline({ defaults: { ease: 'expo.out' } });
        tl.from('[data-hero-map]', { opacity: 0, scale: 1.08, duration: 2.2 }, 0)
          .from('[data-hero-eyebrow]', { opacity: 0, y: 14, duration: 0.9 }, 0.15)
          .from('[data-word]', { yPercent: 110, opacity: 0, duration: 1.1, stagger: 0.055 }, 0.2)
          .from('[data-hero-fade]', { opacity: 0, y: 22, duration: 1, stagger: 0.1 }, 0.65)
          .from('[data-signal]', { opacity: 0, y: 12, scale: 0.96, duration: 0.9, stagger: 0.18 }, 1.1);

        // Scroll: the network zooms past, the copy lifts away, the workspace rises into place.
        gsap.to('[data-hero-map]', {
          scale: 1.35, opacity: 0.25, ease: 'none',
          scrollTrigger: { trigger: root.current, start: 'top top', end: 'bottom top', scrub: 0.6 },
        });
        gsap.to('[data-hero-copy]', {
          y: -90, opacity: 0, ease: 'none',
          scrollTrigger: { trigger: root.current, start: '20% top', end: '85% top', scrub: 0.6 },
        });
        const ws = document.querySelector('[data-rvx-ws]');
        if (ws) {
          gsap.fromTo(ws, { y: 70, scale: 0.95, opacity: 0.4 }, {
            y: 0, scale: 1, opacity: 1, ease: 'none',
            scrollTrigger: { trigger: ws, start: 'top 98%', end: 'top 55%', scrub: 0.6 },
          });
        }
      }, root.current);
    });
    return () => { cancelled = true; ctx?.revert(); };
  }, []);

  return (
    <section id="rvx-hero" ref={root} className="rvx rvx-night rvx-hero" aria-labelledby="rvx-hero-title">
      <div className="rvx-hero-bg">
        <div data-hero-map style={{ position: 'absolute', inset: 0 }}>
          <HeroNetwork className="rvx-hero-map" />
        </div>
      </div>

      {SIGNALS.map((s, i) => pins[i]?.ok && (
        <div key={s.title} className="rvx-signal-pos" style={{ left: pins[i].x, top: pins[i].y, width: SIGNAL_W }}>
          <div data-signal className="rvx-signal">
            <span className="rvx-signal-ico"><Search className="w-3.5 h-3.5" /></span>
            <span><b>{s.title}</b><small>{s.place} · example search</small></span>
          </div>
        </div>
      ))}

      <div className="rvx-wrap rvx-hero-in" data-hero-copy>
        <span className="rvx-eyebrow" data-hero-eyebrow>Find customers. Win customers. Become visible.</span>
        <h1 className="rvx-display" id="rvx-hero-title">
          <Words text={LINE_1} />
          <Words text={LINE_2} className="rvx-grad" />
        </h1>
        <p className="rvx-lead" data-hero-fade>
          Discover businesses across countries, identify potential customers, uncover decision-makers and turn
          opportunities into clients using AI-powered prospecting and intelligent outreach.
        </p>
        <div className="rvx-hero-ctas" data-hero-fade>
          <a href="#discover" className="rvx-btn rvx-btn-primary rvx-btn-lg" onClick={(e) => { e.preventDefault(); focusDiscovery(); }}>
            Find Your Next Clients <ArrowRight className="w-4 h-4 rvx-arrow" />
          </a>
          <a href="#journey" className="rvx-btn rvx-btn-ghost rvx-btn-lg">Explore RUNVAX</a>
        </div>
        <div className="rvx-hero-try" data-hero-fade>
          <span>Try a search:</span>
          {EXAMPLE_SEARCHES.slice(0, 4).map((x) => (
            <button key={x.label} type="button" className="rvx-try" onClick={() => prefillDiscovery(x)}>
              <i>↗</i> {x.label}
            </button>
          ))}
        </div>
      </div>

      <div className="rvx-scroll-cue" aria-hidden="true"><i /> Scroll</div>
    </section>
  );
}
