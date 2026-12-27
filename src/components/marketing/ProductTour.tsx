'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import { SIGNUP, TOUR } from './content';

/** Desktop: the screen stays put while the steps scroll past it. Phones: swipe or tap through the parts, each with the product's own phone screen. */
export default function ProductTour() {
  const [active, setActive] = useState(0);
  const [near, setNear] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const steps = useRef<Array<HTMLLIElement | null>>([]);
  const list = useRef<HTMLOListElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const wide = () => window.matchMedia('(min-width: 960px)').matches;

  useEffect(() => {
    if (!root.current || !window.matchMedia('(min-width: 960px)').matches) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); io.disconnect(); } }, { rootMargin: '120% 0px' });
    io.observe(root.current);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!wide()) return;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i));
    }, { rootMargin: '-48% 0px -48% 0px' });
    steps.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  // Phones: the swiped-to card is the current one, and its tab stays in view.
  const swiped = () => {
    const l = list.current, first = steps.current[0], second = steps.current[1];
    if (wide() || !l || !first || !second) return;
    setActive(Math.round(l.scrollLeft / (second.offsetLeft - first.offsetLeft)));
  };
  useEffect(() => {
    const row = tabs.current, tab = row?.children[active] as HTMLElement | undefined;
    if (row && tab) row.scrollTo({ left: tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2, behavior: 'smooth' });
  }, [active]);

  const jump = (i: number) => {
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    const step = steps.current[i], first = steps.current[0];
    if (!step || !first) return;
    if (wide()) step.scrollIntoView({ block: 'center', behavior });
    else list.current?.scrollTo({ left: step.offsetLeft - first.offsetLeft, behavior });
  };

  const chapters = TOUR.map((s, i) => <button key={s.id} type="button" aria-current={i === active ? 'step' : undefined} onClick={() => jump(i)}>{s.step}</button>);

  return (
    <div className="mk-tour mk-wrap" ref={root}>
      <div className="mk-tour-chapters mk-tour-tabs" role="group" aria-label="Choose a part of the tour" ref={tabs}>{chapters}</div>
      <ol className="mk-tour-steps" ref={list} onScroll={swiped}>
        {TOUR.map((s, i) => (
          <li key={s.id} data-i={i} data-active={i === active} ref={(el) => { steps.current[i] = el; }}>
            <p className="mk-kicker">{s.step}</p>
            <h3>{s.title}</h3>
            <p>{s.text}</p>
            <p className="mk-tour-instead"><b>Instead of</b> {s.instead}</p>
            <ul>{s.points.map((p) => <li key={p}><Check size={15} aria-hidden /> {p}</li>)}</ul>
            <div className="mk-frame mk-tour-inline">
              <Image src={`/marketing/phone/${s.id}.jpg`} alt={s.shot.alt} width={780} height={1040} sizes="(max-width: 959px) 340px, 1px" />
            </div>
          </li>
        ))}
      </ol>

      <div className="mk-tour-stage">
        <div className="mk-tour-sticky">
          <div className="mk-frame" aria-hidden>
            <div className="mk-frame-bar"><i /><i /><i /><span>{TOUR[active].path}</span></div>
            <div className="mk-tour-screens">
              {TOUR.map((s, i) => (
                <Image key={s.id} src={s.shot.src} alt="" width={s.shot.w} height={s.shot.h} sizes="(max-width: 959px) 1px, 700px" loading={near ? 'eager' : 'lazy'} data-active={i === active} />
              ))}
            </div>
          </div>
          <div className="mk-tour-chapters" role="group" aria-label="Jump to a part of the tour">
            {chapters}
          </div>
        </div>
      </div>
      <p className="mk-note">Screens are from RUNVAX itself, using sample data. Phone numbers are masked.</p>
      <div className="mk-tour-end" data-reveal data-spot>
        <div>
          <h3>Now try it on your own market.</h3>
          <p>Pick an industry and a place, and see real businesses you could approach.</p>
        </div>
        <div className="mk-row">
          <Link href={SIGNUP} className="mk-btn mk-btn-primary mk-btn-lg">Get Started Free <ArrowRight size={18} aria-hidden /></Link>
          <Link href="/find" prefetch={false} className="mk-btn mk-btn-ghost mk-btn-lg">Try a prospect search</Link>
        </div>
      </div>
    </div>
  );
}
