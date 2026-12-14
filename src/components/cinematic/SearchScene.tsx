'use client';

import { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import HeroNetwork from '@/components/home/HeroNetwork';
import { chime, ping, setSoundOff, soundOff, tick } from './sound';
import './scenes.css';

// Decorative radar points (percent positions). They are not results; the number below is.
const BLIPS: Array<[number, number]> = [[68, 28], [30, 36], [74, 66], [42, 76], [56, 18], [22, 62]];
const NOTES = ['Searching the area', 'Collecting business details', 'Still working, larger areas take longer'];

interface Props {
  /** True while the search is running. Keep this component mounted so it can show the final count. */
  active: boolean;
  /** How many results have actually arrived so far. */
  count: number;
  noun?: string;
  target?: number;
  /** Result names, in the order they arrived; they roll past as the number climbs. */
  names?: string[];
  /** For signed-out visitors: show only the start of each word, as their results stay behind sign-up. */
  hideNames?: boolean;
  industry: string;
  location: string;
  onStop?: () => void;
}

export default function SearchScene({ active, count, noun = 'businesses', target, names = [], hideNames = false, industry, location, onStop }: Props) {
  const [phase, setPhase] = useState<'off' | 'searching' | 'done'>('off');
  const [hidden, setHidden] = useState(false);
  const [shown, setShown] = useState(0);
  const [note, setNote] = useState(0);
  const [muted, setMuted] = useState(false);
  const latest = useRef(count);
  latest.current = count;
  const wasActive = useRef(false);

  useEffect(() => {
    if (active) {
      wasActive.current = true;
      window.dispatchEvent(new Event('rvx:searching')); // the sidebars collapse to make room
      setHidden(false); setShown(0); setNote(0); setMuted(soundOff());
      // A short wait so instant failures don't flash a full-screen scene.
      const open = setTimeout(() => setPhase('searching'), 250);
      return () => clearTimeout(open);
    }
    if (!wasActive.current) return;
    wasActive.current = false;
    // Nothing found (or the search failed): get out of the way at once.
    setPhase(latest.current > 0 ? 'done' : 'off');
  }, [active]);

  const open = phase !== 'off' && !hidden;

  // Radar ping and rotating status line while searching.
  useEffect(() => {
    if (!open || phase !== 'searching') return;
    ping();
    const beat = setInterval(ping, 2400);
    const step = setInterval(() => setNote((n) => Math.min(n + 1, NOTES.length - 1)), 3500);
    return () => { clearInterval(beat); clearInterval(step); };
  }, [open, phase]);

  // Count up to the real number, one tick per step.
  useEffect(() => {
    if (!open || shown >= count) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = setTimeout(() => {
      setShown((n) => (still ? count : Math.min(count, n + Math.max(1, Math.ceil(count / 60)))));
      tick();
    }, Math.max(80, Math.min(350, 5000 / count))); // slow enough to read the names, about 5s at most
    return () => clearTimeout(t);
  }, [open, shown, count]);

  // Once the count lands, sound the finish and leave.
  const landed = phase === 'done' && shown >= count;
  useEffect(() => {
    if (!open || !landed) return;
    chime();
    const t = setTimeout(() => setPhase('off'), 1800);
    return () => clearTimeout(t);
  }, [open, landed]);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setHidden(true); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  if (!open) return null;

  const where = !location ? '' : location === 'My current location' ? ' near you' : ` in ${location}`;
  const what = `${industry || noun}${where}`;
  // The last few names counted, newest at the bottom.
  const rolling = names.slice(0, shown).map((n, i) => ({ i, name: hideNames ? n.replace(/(\S{2})\S+/g, '$1•••') : n })).slice(-4);
  return (
    <div className="scene">
      <HeroNetwork className="scene-map" />
      <button type="button" className="scene-hide scene-sound" aria-pressed={muted} aria-label={muted ? 'Turn sound on' : 'Turn sound off'} onClick={() => { setSoundOff(!muted); setMuted(!muted); }}>
        {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
      </button>
      <div className="radar" aria-hidden="true">
        {BLIPS.map(([x, y], i) => <i key={i} style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${i * 0.4}s` }} />)}
        <b />
      </div>
      <p className="scene-title" role="status">{landed ? `Found ${what}` : `Finding ${what}`}</p>
      {(count > 0 || phase === 'done') && (
        <p className="scene-count"><b>{shown.toLocaleString('en-US')}</b><span>{noun}{target && phase === 'searching' ? ` of ${target.toLocaleString('en-US')}` : ''}</span></p>
      )}
      {rolling.length > 0 && (
        <ul className="scene-names" aria-hidden="true">{rolling.map((r) => <li key={r.i}>{r.name}</li>)}</ul>
      )}
      {phase === 'searching' && <p key={note} className="scene-note">{NOTES[note]}…</p>}
      <div className="scene-actions">
        {phase === 'searching' && onStop && <button type="button" className="scene-hide" onClick={onStop}>Stop searching</button>}
        <button type="button" className="scene-hide" onClick={() => setHidden(true)}>{phase === 'done' ? 'Show results' : 'Hide'}</button>
      </div>
    </div>
  );
}
