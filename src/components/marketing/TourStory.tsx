'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, CalendarCheck, Check, ListTodo, Mail, Pause, Play, RotateCcw, Search, Sparkles } from 'lucide-react';
import { SIGNUP, TOUR } from './content';

/** When a piece of a scene appears, in seconds after the answer starts (each scene opens on the worry alone: --lead in the stylesheet). */
const at = (s: number) => ({ '--t': `${s}s` }) as CSSProperties;

interface Scene { id: string; shot?: string; tab?: string; worry: string; line: string; view: React.ReactNode }

/** Setting up an agent, as the product does it: one sentence, it builds, you review it. */
const setup = (ask: string, steps: string[], result: React.ReactNode, ready: string) => (
  <>
    <p className="st-search"><Sparkles size={18} aria-hidden /><span className="st-type">{ask}</span></p>
    <ul className="st-steps">{steps.map((x, n) => <li key={x} style={at(1.5 + n * .6)}><Check size={14} aria-hidden />{x}</li>)}</ul>
    {result}
    <p className="st-ok" style={at(5.4)}><Check size={18} aria-hidden /> {ready}</p>
  </>
);

const AGENTS: Scene[] = [
  {
    id: 'campaign', tab: 'Campaign agent', worry: 'I have no page to send customers to.', line: 'Say what you offer. Get the page and form.',
    view: setup('Promote teeth whitening', ['Page written', 'Form added'], (
      <div className="st-page" style={at(3)}>
        <div><b>A brighter smile in one visit</b><span>Teeth whitening in Lagos</span></div>
        <div className="st-form" style={at(3.8)}><i>Name</i><i>Phone</i><b>Book my visit</b></div>
      </div>
    ), 'Ready to review'),
  },
  {
    id: 'visibility', tab: 'Visibility Agent', shot: 'publish', worry: 'Nobody finds my business online.', line: 'Name your topic. Get articles every week.',
    view: setup('Weekly dental care tips', ['Website read', 'Schedule set'], (
      <>
        <p className="st-row" style={at(3)}><i>1</i><b>How often should you book a check-up?</b></p>
        <p className="st-row" style={at(3.5)}><i>2</i><b>Is teeth whitening safe?</b></p>
      </>
    ), 'Waiting for your approval'),
  },
  {
    id: 'receptionist', tab: 'AI Receptionist', shot: 'receptionist', worry: 'Customers message at night and I miss them.', line: 'Share your website. It answers customers.',
    view: setup('Answer and book patients', ['Website read', 'Skills chosen'], (
      <>
        <p className="st-them" style={at(3)}>Are you open on Saturday?</p>
        <p className="st-us" style={at(4)}>Yes, 9:00 to 14:00. Shall I book you in?</p>
      </>
    ), 'Ready for your website'),
  },
];

const CRM: Scene[] = [
  {
    id: 'find', shot: 'discover', worry: 'I don’t know who to sell to.', line: 'Find businesses that need you.',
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
    id: 'reach', shot: 'campaign', worry: 'I never know what to write.', line: 'AI writes the email. You approve it.',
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
    id: 'lead', shot: 'leads', worry: 'Leads get lost in my chats.', line: 'Every reply lands in one place.',
    view: (
      <>
        <p className="st-them" style={at(.3)}>Yes, show me. Can we talk tomorrow?</p>
        <p className="st-row st-hit" style={at(1.5)}><i>B</i><b>Bright Dental</b><em>New lead</em></p>
        <p className="st-row" style={at(2.1)}><i>A</i><b>Ada O.</b><em>From website chat</em></p>
        <p className="st-row" style={at(2.5)}><i>T</i><b>Tunde B.</b><em>From your form</em></p>
      </>
    ),
  },
  {
    id: 'book', worry: 'I forget to follow up.', line: 'Every call and task has a day.',
    view: (
      <>
        <div className="st-cal"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span>{[8, 9, 10, 11, 12].map((d) => <i key={d} data-on={d === 10 || undefined}>{d}</i>)}</div>
        <p className="st-row st-hit" style={at(1.4)}><i><CalendarCheck size={17} aria-hidden /></i><b>Call with Bright Dental</b><em>10:00</em></p>
        <p className="st-row" style={at(2.2)}><i><ListTodo size={17} aria-hidden /></i><b>Send the quote</b><em>Task for today</em></p>
      </>
    ),
  },
  {
    id: 'win', shot: 'crm', worry: 'I can’t tell which deals are moving.', line: 'Watch each deal move to Won.',
    view: (
      <div className="st-board">
        <span>New</span><span>Talking</span><span>Won</span>
        <p><b>Bright Dental</b><em>₦250,000</em></p>
      </div>
    ),
  },
];

const TOURS = {
  agents: { scenes: AGENTS, seconds: 9.5, end: 'Which one do you need first?', text: 'Create your account and describe the job. No card needed.' },
  crm: { scenes: CRM, seconds: 8, end: 'Your turn.', text: 'Find your first prospects today. No card needed.' },
};

/**
 * A product tour as a short story: scenes that play by themselves.
 * The filling bar is the clock: when its animation ends, the next scene starts, so pausing the bar pauses the story.
 */
export default function TourStory({ tour }: { tour: keyof typeof TOURS }) {
  const { scenes, seconds, end, text } = TOURS[tour];
  const [i, setI] = useState(0);
  const [seen, setSeen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [real, setReal] = useState(false); // wide screens: the product's own screen in place of the drawing
  const box = useRef<HTMLDivElement>(null);
  const done = i === scenes.length;

  // It only plays while it is on screen.
  useEffect(() => {
    if (!box.current) return;
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.6 });
    io.observe(box.current);
    return () => io.disconnect();
  }, []);

  const go = (n: number) => { setPaused(false); setI(Math.max(0, Math.min(scenes.length, n))); };
  const scene = scenes[i];
  const shot = TOUR.find((s) => s.id === scene?.shot)?.shot;

  return (
    <div className="mk-story mk-wrap">
      <ol className="st-list">
        {scenes.map((s, n) => (
          <li key={s.id}><button type="button" aria-current={n === i ? 'step' : undefined} onClick={() => go(n)}><i>{n + 1}</i><span><b>{s.tab ?? s.worry}</b>{s.tab ? s.worry : s.line}</span></button></li>
        ))}
      </ol>
      <div className="st-box" ref={box} data-play={seen && !paused && !(real && shot)} style={{ '--d': `${seconds}s` } as CSSProperties}>
        <div className="st-bars" aria-hidden>
          {scenes.map((s, n) => <i key={s.id} data-state={n < i ? 'past' : n === i ? 'now' : 'next'}><b onAnimationEnd={() => setI(n + 1)} /></i>)}
        </div>

        {done ? (
          <div className="st-end">
            <h3>{end}</h3>
            <p>{text}</p>
            <Link href={SIGNUP} className="mk-btn mk-btn-primary mk-btn-lg">Get Started Free <ArrowRight size={18} aria-hidden /></Link>
            <button type="button" onClick={() => go(0)}><RotateCcw size={16} aria-hidden /> Watch again</button>
          </div>
        ) : (
          <>
            <div className="st-scene" key={scene.id} data-scene={scene.id}>
              <p className="st-worry">“{scene.worry}”</p>
              <h3>{scene.line}</h3>
              {real && shot
                ? <Image className="st-real" src={shot.src} alt={shot.alt} width={shot.w} height={shot.h} sizes="(max-width: 959px) 1px, 680px" />
                : <div className="st-view">{scene.view}</div>}
            </div>
            <button type="button" className="st-tap st-back" aria-label="Previous scene" onClick={() => go(i - 1)} />
            <button type="button" className="st-tap st-next" aria-label="Next scene" onClick={() => go(i + 1)} />
            {shot && <button type="button" className="st-see" aria-pressed={real} onClick={() => setReal((v) => !v)}>{real ? 'Back to the story' : 'See the real screen'}</button>}
            <button type="button" className="st-pause" hidden={real && !!shot} aria-label={paused ? 'Play' : 'Pause'} onClick={() => setPaused((v) => !v)}>{paused ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}</button>
          </>
        )}
      </div>
      <p className="st-note">An example story, with sample data.</p>
    </div>
  );
}
