'use client';

import { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import HeroNetwork from '@/components/home/HeroNetwork';
import { audioReady, playIntro, setSoundOff, soundOff } from './sound';
import './scenes.css';

// Runs while the HTML is parsed, so the page never flashes before the intro. Plays on every visit
// to the home page, never for reduced-motion visitors. The timer is a safety net in case the app
// script never loads.
const BOOT = `try{var d=document.documentElement;if(!matchMedia('(prefers-reduced-motion: reduce)').matches){d.setAttribute('data-intro','play');addEventListener('animationend',function(e){if(e.animationName==='intro-close'){d.removeAttribute('data-intro')}},true);window.__rvxIntroT=setTimeout(function(){d.removeAttribute('data-intro')},15000)}}catch(e){}`;

/** Opening title sequence for the home page. The page's own entrance waits until this ends. */
export default function IntroScene() {
  const [done, setDone] = useState(false);
  const [sound, setSound] = useState(false);
  const scene = useRef<HTMLDivElement>(null);
  const stop = useRef<() => void>(() => {});

  useEffect(() => {
    const root = document.documentElement;
    let over = false;
    const finish = () => {
      over = true;
      root.removeAttribute('data-intro');
      setDone(true);
    };
    const skipNow = () => { stop.current(); finish(); };
    if (!root.hasAttribute('data-intro')) { setDone(true); return; }
    // The app has loaded, so the safety net isn't needed (and it would cut off a replay with sound).
    clearTimeout((window as { __rvxIntroT?: number }).__rvxIntroT);
    // Sound from the start where the browser already allows it; otherwise the button offers it.
    if (!soundOff()) {
      void audioReady().then((ok) => {
        if (!ok || over) return;
        stop.current = playIntro(elapsed());
        setSound(true);
      });
    }
    const ended = (e: AnimationEvent) => { if (e.animationName === 'intro-close') finish(); };
    document.addEventListener('animationend', ended);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') skipNow(); };
    const skip = (e: Event) => { if ((e.target as HTMLElement).closest('[data-intro-skip]')) skipNow(); };
    window.addEventListener('keydown', key);
    document.addEventListener('click', skip);
    return () => { document.removeEventListener('animationend', ended); window.removeEventListener('keydown', key); document.removeEventListener('click', skip); };
  }, []);

  /** Seconds since the intro began, read from its closing animation. */
  function elapsed() {
    const close = scene.current?.getAnimations().find((a) => (a as CSSAnimation).animationName === 'intro-close');
    return Number(close?.currentTime ?? 0) / 1000;
  }

  async function toggleSound() {
    if (sound) {
      stop.current();
      setSoundOff(true);
      setSound(false);
      return;
    }
    setSoundOff(false);
    if (!(await audioReady()) || !scene.current) return;
    // Start the titles again so the whole score is heard in step with them.
    scene.current.getAnimations({ subtree: true }).forEach((a) => { a.currentTime = 0; });
    stop.current();
    stop.current = playIntro(0);
    setSound(true);
  }

  if (done) return null;
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: BOOT }} />
      <div ref={scene} className="scene intro">
        <HeroNetwork className="scene-map" />
        <p className="intro-line intro-one">Your next customers are out there.</p>
        <p className="intro-line intro-two">Let&rsquo;s go and find them.</p>
        <p className="intro-line intro-brand">RUNVAX</p>
        <button type="button" onClick={toggleSound} className="scene-hide intro-sound">
          {sound ? <Volume2 size={16} aria-hidden /> : <VolumeX size={16} aria-hidden />}
          {sound ? 'Sound on' : 'Play with sound'}
        </button>
        <button type="button" data-intro-skip className="scene-hide intro-skip">Skip intro</button>
      </div>
    </>
  );
}
