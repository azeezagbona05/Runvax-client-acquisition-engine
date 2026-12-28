'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, Bell, Check, ChevronLeft, ChevronRight, Clock, Copy, GitBranch, Globe, Lock, Mail, MousePointerClick, Pause, Play, RotateCcw, Sparkles, UserPlus } from 'lucide-react';
import { SIGNUP } from './content';
import { Running, Type } from './tourScreens';

/*
 * The product tour on phones: one campaign, from a sentence to the follow-up workflow, as one story that plays by itself.
 * It mirrors the app: Landing pages ("Create page", "Only a form for my own website"), Website form ("Copy frame code"),
 * CRM leads, and the campaign workflow diagram (src/lib/workflowGraph.ts). Change them together.
 */

/** Delay before a part appears, in seconds. */
const at = (s: number) => ({ '--at': `${s}s` }) as CSSProperties;

const Field = ({ label, value, s }: { label: string; value?: string; s: number }) => <div className="ct-field" style={at(s)}><small>{label}</small>{value ? <b style={at(s + 0.9)}>{value}</b> : <b className="ct-empty" />}</div>;

function Node({ icon, tone, title, text, s, go }: { icon: ReactNode; tone: string; title: string; text?: string; s: number; go?: number }) {
  return <div className={`ct-node ct-${tone}`} style={{ ...at(s), '--go': `${go ?? 99}s` } as CSSProperties} data-go={go !== undefined || undefined}><i>{icon}</i><p><b>{title}</b>{text}</p></div>;
}

const STEPS: Array<{ tab: string; title: string; ms: number; screen: ReactNode }> = [
  {
    tab: 'Ask', title: 'Tell the agent what you want', ms: 6500,
    screen: (
      <div className="ct-card">
        <p className="ct-label">Campaign Agent: what is your goal?</p>
        <div className="ct-box"><Type text="Get viewing requests for our new 2-bedroom flats in Lekki." on done={false} speed={50} after={8} /></div>
        <div className="ct-btn" style={at(4.2)} data-press><Sparkles size={17} aria-hidden /> Create page</div>
        <div className="ct-btn ct-quiet">Only a form for my own website</div>
      </div>
    ),
  },
  {
    tab: 'Build', title: 'It builds the page and the form', ms: 6500,
    screen: (
      <div className="ct-page">
        <div className="ct-in" style={at(0.3)}><small>Havenstone Properties</small><h4>New 2-bedroom flats</h4></div>
        <div className="ct-card">
          <Field label="Your name" s={1.2} /><Field label="Email" s={1.8} /><Field label="When would you like to visit?" s={2.4} />
          <div className="ct-btn ct-in" style={at(3)}>Book a viewing</div>
        </div>
        <p className="ct-ok ct-in" style={at(4)}><Check size={17} aria-hidden /> Published</p>
      </div>
    ),
  },
  {
    tab: 'Embed', title: 'Paste the form on your website', ms: 8000,
    screen: (
      <>
        <div className="ct-code"><code>&lt;iframe src=&quot;runvax.com/embed/frame/…&quot;&gt;&lt;/iframe&gt;</code>
          <div className="ct-copy" data-press style={at(1.4)}><span><Copy size={15} aria-hidden /> Copy frame code</span><span className="ct-in" style={at(1.8)}><Check size={15} aria-hidden /> Copied</span></div></div>
        <div className="ct-site ct-in" style={at(2.6)}>
          <p><Lock size={11} aria-hidden /> havenstoneproperties.com</p>
          <div><h4>Homes across the city</h4>
            <div className="ct-drop"><div className="ct-in" style={at(4.2)}><Field label="Your name" s={4.4} /><Field label="Email" s={4.6} /><div className="ct-btn">Book a viewing</div></div></div></div>
        </div>
      </>
    ),
  },
  {
    tab: 'Lead', title: 'A visitor fills it in. You get the lead', ms: 8000,
    screen: (
      <>
        <div className="ct-site">
          <p><Lock size={11} aria-hidden /> havenstoneproperties.com</p>
          <div><Field label="Your name" value="Ada Okafor" s={0} /><Field label="Email" value="ada@example.test" s={0.9} />
            <div className="ct-btn" data-press style={at(2.8)}>Book a viewing <MousePointerClick size={16} aria-hidden /></div></div>
        </div>
        <span className="ct-arrow ct-in" style={at(3.4)} aria-hidden />
        <div className="ct-card ct-in" style={at(3.9)}>
          <p className="ct-label">Your leads</p>
          <div className="ct-lead"><i>A</i><p><b>Ada Okafor</b>From your website form</p><em>New</em></div>
        </div>
      </>
    ),
  },
  {
    tab: 'Follow up', title: 'Your workflow follows up for you', ms: 12000,
    screen: (
      <div className="ct-flow">
        <Node icon={<UserPlus size={17} />} tone="start" title="New lead" text="Ada, from your form" s={0.2} go={3.6} />
        <span className="ct-link" style={at(0.6)} />
        <Node icon={<Mail size={17} />} tone="mail" title="Email 1: Introduction" text="Day 1" s={0.7} go={4.6} />
        <span className="ct-link" style={at(1.1)} />
        <Node icon={<Clock size={17} />} tone="wait" title="Wait 3 days" s={1.2} go={5.6} />
        <span className="ct-link" style={at(1.6)} />
        <Node icon={<GitBranch size={17} />} tone="ask" title="Did they reply?" s={1.7} go={6.6} />
        <div className="ct-split" style={at(2.1)}><i>Yes</i><i>No</i></div>
        <div className="ct-two">
          <Node icon={<Bell size={17} />} tone="yes" title="You are told" text="Emails stop" s={2.3} go={7.8} />
          <Node icon={<Mail size={17} />} tone="mail" title="Email 2" text="Follow-up" s={2.6} />
        </div>
        <p className="ct-ok ct-in" style={at(8.8)}><Check size={17} aria-hidden /> Ada replied: “Yes, Friday works.”</p>
      </div>
    ),
  },
];

/** Wider screens show the two guided tours instead. */
export default function PhoneTour() {
  const [n, setN] = useState(0);
  const [run, setRun] = useState(0); // a new number restarts the step's own animation
  const [seen, setSeen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [done, setDone] = useState(false);
  const left = useRef({ run: 0, ms: STEPS[0].ms }); // what is left of the step, and which run of it that belongs to
  const stage = useRef<HTMLDivElement>(null);
  const step = STEPS[n], playing = seen && !paused && !done;

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setPaused(true); // stepped through by hand
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.5 });
    if (stage.current) io.observe(stage.current);
    return () => io.disconnect();
  }, []);

  const go = (i: number) => { setDone(false); setN(i); setRun((r) => r + 1); };
  const goRef = useRef(go); goRef.current = go;

  // The clock. Pausing, or scrolling away, keeps what is left of the step.
  useEffect(() => {
    if (!playing) return;
    if (left.current.run !== run) left.current = { run, ms: STEPS[n].ms };
    const from = Date.now(), clock = left.current;
    const t = setTimeout(() => (n + 1 < STEPS.length ? goRef.current(n + 1) : setDone(true)), clock.ms);
    return () => { clearTimeout(t); clock.ms = Math.max(300, clock.ms - (Date.now() - from)); };
  }, [playing, n, run]);

  // Older links point at the two wide-screen tours, which phones do not show.
  useEffect(() => {
    const on = () => { if (stage.current?.offsetParent && ['#tour', '#agents'].includes(window.location.hash)) document.getElementById('tours')?.scrollIntoView({ behavior: 'instant' }); };
    on(); window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  return (
    <section className="ct" aria-label="Product tour" data-play={playing}>
      <h2>See one campaign work</h2>
      <ol className="ct-steps">
        {STEPS.map((s, i) => (
          <li key={s.tab} data-past={i < n || done || undefined}>
            <button type="button" aria-current={i === n ? 'step' : undefined} aria-label={`Step ${i + 1}: ${s.title}`} onClick={() => go(i)}><i>{i < n || done ? <Check size={16} strokeWidth={3} aria-hidden /> : i + 1}</i>{s.tab}</button>
          </li>
        ))}
      </ol>
      <div className="ct-stage" ref={stage}>
        <h3 aria-live="polite">{step.title}</h3>
        {/* A picture of the app, not controls: the title above says what is happening. */}
        <Running.Provider value={playing}><div className="ct-screen" key={`${n}-${run}`} aria-hidden>{step.screen}</div></Running.Provider>
      </div>
      <div className="ct-foot">
        <button type="button" aria-label="Previous step" disabled={n === 0} onClick={() => go(n - 1)}><ChevronLeft size={22} aria-hidden /></button>
        <button type="button" aria-label={paused ? 'Play' : 'Pause'} hidden={done} onClick={() => setPaused((v) => !v)}>{paused ? <Play size={19} aria-hidden /> : <Pause size={19} aria-hidden />}</button>
        <button type="button" aria-label="Watch again" hidden={!done} onClick={() => { setPaused(false); go(0); }}><RotateCcw size={19} aria-hidden /></button>
        {n < STEPS.length - 1
          ? <button type="button" className="ct-next" onClick={() => go(n + 1)}>Next <ChevronRight size={19} aria-hidden /></button>
          : <Link href={SIGNUP} className="ct-next">Start my campaign <ArrowRight size={18} aria-hidden /></Link>}
      </div>
      <p className="ct-note"><Globe size={13} aria-hidden /> Sample business and data</p>
    </section>
  );
}
