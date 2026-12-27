'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Check, Globe, Mail, Pause, Play, RotateCcw, Search } from 'lucide-react';
import { SIGNUP, TOUR } from './content';

/** When a piece of a scene appears, in seconds. */
const at = (s: number) => ({ '--t': `${s}s` }) as CSSProperties;

const SCENES = [
  {
    id: 'find', shot: 'discover', time: 'Monday, 9:00', line: 'Find a business that needs you.',
    view: (
      <>
        <p className="st-search"><Search size={18} aria-hidden /><span className="st-type">Dental clinics in Lekki</span></p>
        <p className="st-row" style={at(1.3)}><i>S</i><b>Smile Studio</b><em>Has website</em></p>
        <p className="st-row" style={at(1.6)}><i>C</i><b>City Dental</b><em>Has website</em></p>
        <p className="st-row st-hit" style={at(1.9)}><i>B</i><b>Bright Dental</b><em>No website</em></p>
      </>
    ),
  },
  {
    id: 'reach', shot: 'campaign', time: 'Monday, 9:05', line: 'AI writes the email. You approve it.',
    view: (
      <>
        <div className="st-mail" style={at(.3)}>
          <p><Mail size={16} aria-hidden /> To: Bright Dental</p>
          <b>Patients can’t find you online</b>
          <span style={at(.9)}>Hi, I searched for dentists in Lekki and couldn’t find a website for your clinic.</span>
          <span style={at(1.6)}>I build them. Can I show you an idea?</span>
        </div>
        <p className="st-ok" style={at(2.6)}><Check size={18} aria-hidden /> Approved and sent</p>
      </>
    ),
  },
  {
    id: 'answer', shot: 'receptionist', time: 'Tuesday, 9:14 pm', line: 'They reply at night. AI answers.',
    view: (
      <>
        <p className="st-them" style={at(.4)}>Got your email. How much is a website?</p>
        <p className="st-us" style={at(1.5)}>From ₦250,000. Would you like a call tomorrow, 10:00 or 14:30?</p>
        <p className="st-them" style={at(2.7)}>10:00 please</p>
        <p className="st-ok" style={at(3.5)}><Check size={18} aria-hidden /> Lead saved for you</p>
      </>
    ),
  },
  {
    id: 'win', shot: 'crm', time: 'Friday', line: 'You close the deal.',
    view: (
      <div className="st-board">
        <span>New</span><span>Talking</span><span>Won</span>
        <p><b>Bright Dental</b><em>₦250,000</em></p>
      </div>
    ),
  },
  {
    id: 'grow', shot: 'publish', time: 'Every week', line: 'AI publishes, so the next one finds you.',
    view: (
      <>
        <div className="st-post" style={at(.3)}><i /><b>Does your clinic need a website?</b><span>Written by your Visibility Agent</span></div>
        <p className="st-ok" style={at(1.7)}><Globe size={18} aria-hidden /> Published on your website</p>
        <p className="st-them" style={at(2.8)}>Hi, I just read your article…</p>
      </>
    ),
  },
];

/**
 * The product tour: one customer's story in five short scenes that play by themselves.
 * The filling bar is the clock: when its animation ends, the next scene starts, so pausing the bar pauses the story.
 */
export default function TourStory() {
  const [i, setI] = useState(0);
  const [seen, setSeen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [real, setReal] = useState(false); // wide screens: the product's own screen in place of the drawing
  const box = useRef<HTMLDivElement>(null);
  const done = i === SCENES.length;

  // It only plays while it is on screen.
  useEffect(() => {
    if (!box.current) return;
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.6 });
    io.observe(box.current);
    return () => io.disconnect();
  }, []);

  const go = (n: number) => { setPaused(false); setI(Math.max(0, Math.min(SCENES.length, n))); };
  const scene = SCENES[i];
  const shot = TOUR.find((s) => s.id === scene?.shot)?.shot;

  return (
    <div className="mk-story mk-wrap">
      <ol className="st-list">
        {SCENES.map((s, n) => (
          <li key={s.id}><button type="button" aria-current={n === i ? 'step' : undefined} onClick={() => go(n)}><i>{n + 1}</i><span><b>{s.line}</b>{s.time}</span></button></li>
        ))}
      </ol>
      <div className="st-box" ref={box} data-play={seen && !paused && !real}>
        <div className="st-bars" aria-hidden>
          {SCENES.map((s, n) => <i key={s.id} data-state={n < i ? 'past' : n === i ? 'now' : 'next'}><b onAnimationEnd={() => setI(n + 1)} /></i>)}
        </div>

        {done ? (
          <div className="st-end">
            <h3>Your turn.</h3>
            <p>Find your first prospects today. No card needed.</p>
            <Link href={SIGNUP} className="mk-btn mk-btn-primary mk-btn-lg">Get Started Free <ArrowRight size={18} aria-hidden /></Link>
            <button type="button" onClick={() => go(0)}><RotateCcw size={16} aria-hidden /> Watch again</button>
          </div>
        ) : (
          <>
            <div className="st-scene" key={scene.id} data-scene={scene.id}>
              <p className="st-time">{scene.time}</p>
              <h3>{scene.line}</h3>
              {real && shot
                ? <Image className="st-real" src={shot.src} alt={shot.alt} width={shot.w} height={shot.h} sizes="(max-width: 959px) 1px, 680px" />
                : <div className="st-view">{scene.view}</div>}
            </div>
            <button type="button" className="st-tap st-back" aria-label="Previous scene" onClick={() => go(i - 1)} />
            <button type="button" className="st-tap st-next" aria-label="Next scene" onClick={() => go(i + 1)} />
            <button type="button" className="st-see" aria-pressed={real} onClick={() => setReal((v) => !v)}>{real ? 'Back to the story' : 'See the real screen'}</button>
            <button type="button" className="st-pause" hidden={real} aria-label={paused ? 'Play' : 'Pause'} onClick={() => setPaused((v) => !v)}>{paused ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}</button>
          </>
        )}
      </div>
      <p className="st-note">An example story, with sample data.</p>
    </div>
  );
}
