'use client';

import { useEffect, useState } from 'react';
import HeroNetwork from '@/components/home/HeroNetwork';
import './scenes.css';

// Runs while the HTML is parsed, so the page never flashes before the intro. Once per browser
// session (add ?intro to the address to replay it), never for reduced-motion visitors. The timer is
// a safety net in case the app script never loads.
const BOOT = `try{var d=document.documentElement;if(!matchMedia('(prefers-reduced-motion: reduce)').matches&&(/[?&]intro\\b/.test(location.search)||!sessionStorage.getItem('rvx_intro'))){d.setAttribute('data-intro','play');addEventListener('animationend',function(e){if(e.animationName==='intro-close'){d.removeAttribute('data-intro');try{sessionStorage.setItem('rvx_intro','1')}catch(x){}}},true);setTimeout(function(){d.removeAttribute('data-intro')},15000)}}catch(e){}`;

/** Opening title sequence for the home page. The page's own entrance waits until this ends. */
export default function IntroScene() {
  const [done, setDone] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    const finish = () => {
      root.removeAttribute('data-intro');
      setDone(true);
      try { sessionStorage.setItem('rvx_intro', '1'); } catch { /* private mode: it may replay */ }
    };
    if (!root.hasAttribute('data-intro')) { setDone(true); return; }
    const ended = (e: AnimationEvent) => { if (e.animationName === 'intro-close') finish(); };
    document.addEventListener('animationend', ended);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') finish(); };
    const skip = (e: Event) => { if ((e.target as HTMLElement).closest('[data-intro-skip]')) finish(); };
    window.addEventListener('keydown', key);
    document.addEventListener('click', skip);
    return () => { document.removeEventListener('animationend', ended); window.removeEventListener('keydown', key); document.removeEventListener('click', skip); };
  }, []);

  if (done) return null;
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: BOOT }} />
      <div className="scene intro">
        <HeroNetwork className="scene-map" />
        <p className="intro-line intro-one">Your next customers are out there.</p>
        <p className="intro-line intro-two">Let&rsquo;s go and find them.</p>
        <p className="intro-line intro-brand">RUNVAX</p>
        <button type="button" data-intro-skip className="scene-hide intro-skip">Skip intro</button>
      </div>
    </>
  );
}
