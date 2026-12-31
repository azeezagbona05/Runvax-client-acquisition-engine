'use client';

import { useRef, type MouseEvent } from 'react';
import { PlayCircle, X } from 'lucide-react';

/** Held upright, a phone or tablet gets the tall video; everything else gets the wide one. */
const TALL = '(orientation: portrait) and (max-width: 1024px)';

/** The "Watch Demo" button: plays the demo video over the page. Without JavaScript it is a link to the tours. */
export default function WatchDemo() {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);

  const open = (e: MouseEvent) => {
    const d = dialog.current, v = video.current;
    if (!d?.showModal || !v) return; // old browser: follow the link
    e.preventDefault();
    const shape = window.matchMedia(TALL).matches ? 'phone' : 'desktop';
    d.dataset.shape = shape;
    v.poster = `/marketing/watch-demo-${shape}.jpg`;
    const src = `/marketing/watch-demo-${shape}.mp4`;
    if (v.getAttribute('src') !== src) v.src = src;
    d.showModal();
    v.currentTime = 0;
    v.play().catch(() => {}); // if the browser refuses, the play button is there
  };
  const close = () => dialog.current?.close();

  return (
    <>
      <a href="#tours" className="mk-btn mk-btn-ghost mk-btn-lg" onClick={open} aria-haspopup="dialog"><PlayCircle size={20} aria-hidden /> Watch Demo</a>
      <dialog ref={dialog} className="mk-demo" aria-label="RUNVAX demo video" onClose={() => video.current?.pause()} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
        <button type="button" className="mk-demo-x" onClick={close} aria-label="Close video"><X size={22} aria-hidden /></button>
        <video ref={video} controls playsInline preload="none" />
      </dialog>
    </>
  );
}
