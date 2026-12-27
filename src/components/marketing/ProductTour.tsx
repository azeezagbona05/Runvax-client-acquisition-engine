'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { Check } from 'lucide-react';
import { TOUR } from './content';

/** Desktop: the screen stays put while the steps scroll past it. Phones: each step carries its own screen. */
export default function ProductTour() {
  const [active, setActive] = useState(0);
  const [near, setNear] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const steps = useRef<Array<HTMLLIElement | null>>([]);

  useEffect(() => {
    if (!root.current || !window.matchMedia('(min-width: 960px)').matches) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); io.disconnect(); } }, { rootMargin: '120% 0px' });
    io.observe(root.current);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i));
    }, { rootMargin: '-48% 0px -48% 0px' });
    steps.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <div className="mk-tour mk-wrap" ref={root}>
      <ol className="mk-tour-steps">
        {TOUR.map((s, i) => (
          <li key={s.id} data-i={i} data-active={i === active} ref={(el) => { steps.current[i] = el; }}>
            <p className="mk-kicker">{s.step}</p>
            <h3>{s.title}</h3>
            <p>{s.text}</p>
            <ul>{s.points.map((p) => <li key={p}><Check size={15} aria-hidden /> {p}</li>)}</ul>
            <div className="mk-frame mk-tour-inline">
              <Image src={s.shot.src} alt={s.shot.alt} width={s.shot.w} height={s.shot.h} sizes="(max-width: 959px) 92vw, 1px" />
            </div>
          </li>
        ))}
      </ol>

      <div className="mk-tour-stage" aria-hidden>
        <div className="mk-tour-sticky">
          <div className="mk-frame">
            <div className="mk-frame-bar"><i /><i /><i /><span>{TOUR[active].path}</span></div>
            <div className="mk-tour-screens">
              {TOUR.map((s, i) => (
                <Image key={s.id} src={s.shot.src} alt="" width={s.shot.w} height={s.shot.h} sizes="(max-width: 959px) 1px, 700px" loading={near ? 'eager' : 'lazy'} data-active={i === active} />
              ))}
            </div>
          </div>
          <div className="mk-tour-dots">{TOUR.map((s, i) => <span key={s.id} data-active={i === active} />)}</div>
        </div>
      </div>
      <p className="mk-note">Screens are from RUNVAX itself, using sample data. Phone numbers are masked.</p>
    </div>
  );
}
