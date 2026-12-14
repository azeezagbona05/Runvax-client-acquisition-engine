/** Small synthesised sounds for the search scene (no audio files). */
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
