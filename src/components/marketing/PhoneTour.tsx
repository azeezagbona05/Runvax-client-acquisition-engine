'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { CalendarCheck, Check, ChevronDown, Globe, Headset, Mail, MapPin, Megaphone, MessageCircle, Search, Sparkles, Trophy, UserPlus, WandSparkles, type LucideIcon } from 'lucide-react';
import { BUSINESSES, type Business } from './tourBusinesses';
import { Type } from './tourScreens';

/** Shows its content this many seconds after the card is first seen. */
const In = ({ at, className = '', children }: { at: number; className?: string; children: ReactNode }) => <div className={`pt-in ${className}`} style={{ animationDelay: `${at}s` }}>{children}</div>;

interface Card { id: string; tab: string; icon: LucideIcon; from: string; to: string; title: string; screen: (b: Business, seen: boolean) => ReactNode }

/** In the order a customer is won. The tabs above the cards are the shortest description of the platform, so keep them plain. */
const CARDS: Card[] = [
  {
    id: 'find', tab: 'Find', icon: Search, from: '#1d4ed8', to: '#4f46e5', title: 'Find businesses that need you',
    screen: (b) => <>
      <div className="pt-search"><Search size={18} /> {b.find[0]} in Lekki</div>
      {b.find.slice(1).map((name, i) => <In key={name} at={0.5 + i * 0.6} className="pt-step"><MapPin size={18} /><p><b>{name}</b>Phone and website found</p></In>)}
      <In at={2.8} className="pt-ok"><Check size={17} /> 20 saved to your list</In>
    </>,
  },
  {
    id: 'reach', tab: 'Reach', icon: Megaphone, from: '#6d28d9', to: '#9333ea', title: 'One sentence becomes a campaign page',
    screen: (b) => <>
      <In at={0.3} className="pt-me">{b.prompt.split('. ')[0]}.</In>
      <In at={1.9} className="pt-page"><b>{b.offer}</b><span>Your name</span><em>{b.form}</em></In>
      <In at={3.2} className="pt-ok"><Check size={17} /> Your page is live</In>
    </>,
  },
  {
    id: 'answer', tab: 'Answer', icon: MessageCircle, from: '#0f766e', to: '#0891b2', title: 'Customers get an answer, even at night',
    screen: (b) => <>
      <div className="pt-who"><i><Headset size={17} /></i><b>Front Desk</b><small>21:14</small></div>
      <In at={0.4} className="pt-me">{b.ask}</In>
      <In at={1.7} className="pt-it">{b.answer}</In>
      <In at={3.2} className="pt-me">{b.choose}</In>
      <In at={4.3} className="pt-ok"><CalendarCheck size={17} /> {b.booked}</In>
    </>,
  },
  {
    id: 'win', tab: 'Win', icon: Trophy, from: '#c2410c', to: '#b45309', title: 'It follows up, so you win the sale',
    screen: (b) => <>
      <div className="pt-who"><i>B</i><b>Ben Carter</b><small>{b.service}</small></div>
      <In at={0.4} className="pt-step"><UserPlus size={18} /><p><b>New lead</b>From your campaign page</p></In>
      <In at={1.6} className="pt-step"><Mail size={18} /><p><b>Follow-up email sent</b>Automatic, 8 minutes later</p></In>
      <In at={2.8} className="pt-step"><MessageCircle size={18} /><p><b>Ben replied</b>“{b.reply}”</p></In>
      <In at={4} className="pt-ok"><Trophy size={17} /> Sale won: {b.price}</In>
    </>,
  },
  {
    id: 'seen', tab: 'Be seen', icon: Globe, from: '#be185d', to: '#a21caf', title: 'New posts help people find you online',
    screen: (b) => <>
      <div className="pt-post"><i /><b>{b.posts[3]}</b></div>
      <small>Written for you. You approve it.</small>
      <div className="pt-btn pt-press" style={{ '--at': '1.6s' } as CSSProperties}><Check size={17} /> Approve</div>
      <In at={2.6} className="pt-ok"><Check size={17} /> Live on your website</In>
    </>,
  },
  {
    id: 'setup', tab: 'Set up', icon: WandSparkles, from: '#5b21b6', to: '#7e22ce', title: 'Create an AI employee in a few clicks',
    screen: (b, seen) => <>
      <small>Tell it about your business</small>
      <div className="pt-field"><Type text={b.about} on={seen} done={false} speed={28} after={14} /></div>
      <div className="pt-btn pt-press"><Sparkles size={17} /> Build my agent</div>
      <In at={4.2} className="pt-line"><Check size={17} /> Reads your website and learns the job</In>
      <In at={5.4} className="pt-ok"><Headset size={17} /> Front Desk is running</In>
    </>,
  },
];

/** The product tour on phones: six cards to swipe, one idea on each. Wider screens show the guided tours instead. */
export default function PhoneTour() {
  const [biz, setBiz] = useState('property');
  const [at, setAt] = useState(0);
  const [seen, setSeen] = useState<number[]>([]);
  const rail = useRef<HTMLDivElement>(null);
  const b = BUSINESSES.find((x) => x.id === biz) ?? BUSINESSES[0];

  const show = (i: number, behavior: ScrollBehavior = 'smooth') => {
    const r = rail.current, card = r?.children[i] as HTMLElement | undefined;
    if (r && card) r.scrollTo({ left: card.offsetLeft - (r.children[0] as HTMLElement).offsetLeft, behavior });
  };

  // A card plays the first time most of it is on screen.
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return;
      const i = Number((e.target as HTMLElement).dataset.i);
      setSeen((s) => (s.includes(i) ? s : [...s, i]));
    }), { threshold: 0.4 });
    Array.from(rail.current?.children ?? []).forEach((c) => io.observe(c));
    return () => io.disconnect();
  }, []);

  const swiped = () => {
    const r = rail.current; if (!r) return;
    const edge = r.scrollLeft + r.clientWidth >= r.scrollWidth - 4;
    setAt(edge ? CARDS.length - 1 : Math.round(r.scrollLeft / ((r.children[1] as HTMLElement).offsetLeft - (r.children[0] as HTMLElement).offsetLeft)));
  };

  // Older links point at the two wide-screen tours, which phones do not show.
  useEffect(() => {
    const on = () => {
      if (!rail.current?.offsetParent || !['#tour', '#agents'].includes(window.location.hash)) return;
      document.getElementById('tours')?.scrollIntoView({ behavior: 'instant' });
      show(window.location.hash === '#tour' ? 1 : 2, 'instant');
    };
    on(); window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  return (
    <section className="pt" aria-label="Product tour">
      <div className="pt-top">
        <h2>How it works</h2>
        <label><select aria-label="Show it for" value={biz} onChange={(e) => { setBiz(e.target.value); setSeen([at]); }}>{BUSINESSES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select><ChevronDown size={16} aria-hidden /></label>
      </div>
      <div className="pt-tabs">
        {CARDS.map((c, i) => <button key={c.id} type="button" aria-label={`${i + 1} of ${CARDS.length}: ${c.title}`} aria-current={i === at || undefined} style={{ '--c': c.from, '--d': c.to } as CSSProperties} onClick={() => show(i)}><i><c.icon size={20} aria-hidden /></i>{c.tab}</button>)}
      </div>
      <div className="pt-rail" ref={rail} onScroll={swiped}>
        {CARDS.map((c, i) => (
          <article key={c.id} className="pt-card" style={{ '--c': c.from, '--d': c.to } as CSSProperties} data-i={i} data-seen={seen.includes(i) || undefined}>
            <h3>{c.title}</h3>
            <div className="pt-screen" key={b.id}>{c.screen(b, seen.includes(i))}</div>
          </article>
        ))}
      </div>
      <p className="pt-foot">Sample data. Swipe, or tap a step above.</p>
    </section>
  );
}
