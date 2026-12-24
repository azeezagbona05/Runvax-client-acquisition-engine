/** Small synthesised sounds for the cinematic scenes (no audio files). */
import { scoreIntro } from './introScore';

const KEY = 'rvx_sound_off';
let ctx: AudioContext | null = null;

/** Browsers only allow audio after a click or key press, so the context is created or resumed then. */
function unlock() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch { /* no audio support: the scene is simply silent */ }
}
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
}

export const soundOff = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export const setSoundOff = (off: boolean) => { try { localStorage.setItem(KEY, off ? '1' : '0'); } catch { /* private mode */ } };

function tone(freq: number, seconds: number, volume: number, type: OscillatorType = 'sine', delay = 0, slideTo?: number) {
  if (!ctx || ctx.state !== 'running' || soundOff()) return;
  const at = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, at + seconds);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + seconds + 0.05);
}

export const ping = () => tone(880, 1.1, 0.09, 'sine', 0, 520);
export const tick = () => tone(1400, 0.05, 0.04, 'triangle');
export const chime = () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.7, 0.07, 'triangle', i * 0.09));

/** True once the browser lets this page make sound. Waits briefly, as a blocked resume never settles. */
export async function audioReady() {
  unlock();
  if (!ctx) return false;
  if (ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
  return ctx.state === 'running';
}

/** Starts the intro score `from` seconds in. Returns a function that fades it out. */
export function playIntro(from: number) {
  if (!ctx || ctx.state !== 'running') return () => {};
  const master = ctx.createGain();
  const limit = ctx.createDynamicsCompressor();
  master.connect(limit).connect(ctx.destination);
  scoreIntro(ctx, master, from);
  return () => {
    if (!ctx) return;
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
    setTimeout(() => master.disconnect(), 600);
  };
}
