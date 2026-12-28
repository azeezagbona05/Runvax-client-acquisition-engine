'use client';

import { useEffect, useRef, useState } from 'react';
import { CalendarCheck, Globe, Mail, MapPin, MessageCircle, Trophy } from 'lucide-react';

/** One sample day, in order. Each line is something the product does: keep them true. */
const DAY = [
  { at: '09:00', icon: MapPin, hue: '#2563eb', title: '20 hotels found in Lekki', text: 'Saved to your list' },
  { at: '09:30', icon: Mail, hue: '#7c3aed', title: 'Your campaign is sent', text: 'From your own mailbox' },
  { at: '14:05', icon: Globe, hue: '#db2777', title: 'New website post', text: 'Approved by you' },
  { at: '21:14', icon: MessageCircle, hue: '#0d9488', title: 'Ada asks your prices', text: 'Answered straight away' },
  { at: '21:16', icon: CalendarCheck, hue: '#0d9488', title: 'Ada books for Friday', text: 'Added to your calendar' },
  { at: 'Friday', icon: Trophy, hue: '#d97706', title: 'Ada is a customer', text: 'You closed the sale' },
];
const SHOWN = 3;

/** Phones only: the opening screen's picture of what RUNVAX does, as a day of work arriving line by line. Plays once. */
export default function PhoneLive() {
  const [n, setN] = useState(SHOWN); // how many lines have arrived
  const [seen, setSeen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setN(DAY.length); return; }
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.5 });
    if (ref.current) io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!seen || n >= DAY.length) return;
    const t = setTimeout(() => setN(n + 1), 2300);
    return () => clearTimeout(t);
  }, [seen, n]);

  return (
    <div className="pl" ref={ref}>
      <p><i aria-hidden /> Your AI team at work <small>Sample day</small></p>
      <ol>
        {DAY.map(({ at, icon: Icon, hue, title, text }, i) => {
          const place = n - 1 - i; // 0 is the newest, on top
          return (
            <li key={title} data-new={place === 0 || undefined} style={{ transform: `translateY(${Math.min(Math.max(place, -1), SHOWN) * 66}px)`, opacity: place < 0 || place >= SHOWN ? 0 : 1 }}>
              <span style={{ background: hue }}><Icon size={20} aria-hidden /></span><div><b>{title}</b>{text}</div><time>{at}</time>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
