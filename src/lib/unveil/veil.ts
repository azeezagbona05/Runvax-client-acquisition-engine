/**
 * The veil: a still cloud in RUNVAX lavender on one canvas. Nothing moves until the pointer touches it. Plain Canvas 2D, outside React:
 * pointer events only queue a point, and everything else happens once per frame.
 */
import { ClearGrid, distToSegment, particleCount } from './core';

export interface Veil {
  /** Pointer position in canvas CSS pixels. */
  move(x: number, y: number): void;
  /** The finger lifted or the pointer left: the next point starts a new stroke. */
  lift(): void;
  clearAll(): void;
  destroy(): void;
}

interface Options { coarse: boolean; cores: number; onCleared: () => void; onFirstMove?: () => void }

interface Mote { x: number; y: number; vx: number; vy: number; size: number; depth: number; tint: number; life: number; leaving: boolean }

const TINTS = ['196,181,253', '168,85,247', '139,92,246', '237,233,254'];
const AUTO_FINISH = 0.68;   // past this share, the rest dissolves by itself
const TRAIL_MS = 520;
const WAVE_MS = 1100;

function sprite(rgb: string): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const fill = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  fill.addColorStop(0, `rgba(${rgb},1)`); fill.addColorStop(0.28, `rgba(${rgb},.75)`); fill.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = fill; g.fillRect(0, 0, 32, 32);
  return c;
}

/** A soft round stamp used with destination-out to eat the mist. */
function stamp(g: CanvasRenderingContext2D, x: number, y: number, r: number, strength: number) {
  const fill = g.createRadialGradient(x, y, r * 0.35, x, y, r);
  fill.addColorStop(0, `rgba(0,0,0,${strength})`); fill.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = fill; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
}

/** Returns null when the browser cannot give a 2D canvas: the caller then shows the still version. */
export function createVeil(canvas: HTMLCanvasElement, opts: Options): Veil | null {
  const ctx = canvas.getContext('2d');
  const fog = document.createElement('canvas');
  const fctx = fog.getContext('2d');
  if (!ctx || !fctx) return null;

  const sprites = TINTS.map(sprite);
  const FOG_SCALE = 0.25;   // a smaller canvas stretched up: cheap, and the edges of a wipe come out soft
  let w = 0, h = 0, dpr = 1, radius = 90;
  let grid = new ClearGrid(1, 1);
  let motes: Mote[] = [];
  let queue: Array<{ x: number; y: number } | null> = [];
  let last: { x: number; y: number } | null = null;
  let trail: Array<{ x: number; y: number; t: number; start: boolean }> = [];
  let waveAt = 0, origin = { x: 0, y: 0 };
  let raf = 0, prev = 0, frames = 0, spent = 0, thinned = 0;
  let finished = false, moved = false, dead = false, dirty = true;

  /** One soft, slightly flattened puff of cloud. */
  function puff(x: number, y: number, r: number, rgb: string, alpha: number) {
    fctx!.save();
    fctx!.translate(x, y); fctx!.scale(1.35, 1);
    const fill = fctx!.createRadialGradient(0, 0, 0, 0, 0, r);
    fill.addColorStop(0, `rgba(${rgb},${alpha})`); fill.addColorStop(0.55, `rgba(${rgb},${alpha * 0.55})`); fill.addColorStop(1, `rgba(${rgb},0)`);
    fctx!.fillStyle = fill; fctx!.beginPath(); fctx!.arc(0, 0, r, 0, Math.PI * 2); fctx!.fill();
    fctx!.restore();
  }

  function paintFog() {
    const fw = fog.width, fh = fog.height;
    fctx!.globalCompositeOperation = 'source-over';
    fctx!.clearRect(0, 0, fw, fh);
    // Thin enough that the welcome underneath can still be made out.
    fctx!.fillStyle = 'rgba(52,30,102,.34)'; fctx!.fillRect(0, 0, fw, fh);
    const unit = Math.max(40, Math.min(fw, fh) * 0.16);
    const puffs = Math.round((fw * fh) / (unit * unit) * 2.6);
    for (let i = 0; i < puffs; i++) puff(Math.random() * fw, Math.random() * fh, unit * (0.45 + Math.random() * 0.75), TINTS[i % 3 === 0 ? 3 : i % 3 === 1 ? 0 : 2], 0.07 + Math.random() * 0.1);
    // A thicker bank along the bottom, like settled cloud.
    for (let x = 0; x <= fw; x += unit * 0.55) puff(x, fh - Math.random() * unit * 0.5, unit * (0.8 + Math.random() * 0.5), TINTS[0], 0.2);
  }

  function mote(): Mote {
    const depth = Math.random() < 0.6 ? 0 : Math.random() < 0.8 ? 1 : 2;
    return { x: Math.random() * w, y: Math.random() * h, vx: 0, vy: 0, size: [1.8, 3, 5.5][depth] * (0.7 + Math.random() * 0.7), depth, tint: Math.floor(Math.random() * TINTS.length), life: 1, leaving: false };
  }

  function resize() {
    const box = canvas.getBoundingClientRect();
    const nw = Math.max(1, Math.round(box.width)), nh = Math.max(1, Math.round(box.height));
    if (nw === w && nh === h) return;
    const old = grid, first = w === 0;
    const sx = first ? 1 : nw / w, sy = first ? 1 : nh / h;
    w = nw; h = nh;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    fog.width = Math.max(1, Math.round(w * FOG_SCALE)); fog.height = Math.max(1, Math.round(h * FOG_SCALE));
    radius = Math.max(80, Math.min(160, Math.min(w, h) * 0.17));
    grid = new ClearGrid(w, h);
    paintFog();
    if (first) { motes = Array.from({ length: Math.round(particleCount(w, h, opts.cores, opts.coarse) * 0.3) }, mote); return; }
    for (const m of motes) { m.x *= sx; m.y *= sy; }
    dirty = true;
    // What was already wiped stays wiped after a rotation or window resize.
    fctx!.globalCompositeOperation = 'destination-out';
    for (let y = grid.cell / 2; y < h; y += grid.cell) for (let x = grid.cell / 2; x < w; x += grid.cell) {
      if (!old.isClear(x / sx, y / sy)) continue;
      grid.clear(x, y, x, y, 1);
      stamp(fctx!, x * FOG_SCALE, y * FOG_SCALE, grid.cell * 1.4 * FOG_SCALE, 1);
    }
  }

  function scatter(m: Mote, fromX: number, fromY: number, force: number) {
    if (m.leaving) return;
    const dx = m.x - fromX, dy = m.y - fromY, d = Math.hypot(dx, dy) || 1;
    const push = force * (0.6 + Math.random() * 0.8);
    m.leaving = true;
    // Outward with a sideways twist, so the dust curls away.
    m.vx = (dx / d) * push - (dy / d) * push * 0.55;
    m.vy = (dy / d) * push + (dx / d) * push * 0.55;
  }

  function wipe(ax: number, ay: number, bx: number, by: number) {
    grid.clear(ax, ay, bx, by, radius * 0.85);
    fctx!.globalCompositeOperation = 'destination-out';
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (radius * 0.35)));
    for (let i = 1; i <= steps; i++) {
      const x = ax + ((bx - ax) * i) / steps, y = ay + ((by - ay) * i) / steps;
      // A little jitter keeps the edge organic.
      stamp(fctx!, (x + (Math.random() - 0.5) * radius * 0.3) * FOG_SCALE, (y + (Math.random() - 0.5) * radius * 0.3) * FOG_SCALE, radius * (1 + Math.random() * 0.3) * FOG_SCALE, 0.85);
    }
    for (const m of motes) if (!m.leaving && distToSegment(m.x, m.y, ax, ay, bx, by) < radius * (0.85 + m.depth * 0.1)) scatter(m, bx, by, 150);
  }

  function startWave() {
    if (waveAt || finished) return;
    waveAt = performance.now();
    origin = last ?? { x: w / 2, y: h / 2 };
  }

  function frame(now: number) {
    if (dead) return;
    const dt = prev ? Math.min(0.05, (now - prev) / 1000) : 1 / 60;
    const raw = prev ? now - prev : 16;
    prev = now;

    // Nothing has been touched: the cloud stays exactly as it is, and nothing is redrawn.
    const busy = dirty || queue.length > 0 || trail.length > 0 || waveAt > 0 || motes.some((m) => m.leaving && m.life > 0);
    if (!busy) { prev = 0; raf = requestAnimationFrame(frame); return; }
    dirty = false;

    // Too slow for this machine: halve the dust once; still slow, finish the reveal for them.
    if (raw < 250 && !document.hidden) { spent += raw; frames++; }
    if (frames >= 90) {
      if (spent / frames > 30) { if (thinned++ === 0) motes = motes.filter((_, i) => i % 2 === 0); else startWave(); }
      frames = 0; spent = 0;
    }

    for (const p of queue) {
      if (!p) { last = null; continue; }
      const from = last ?? p;
      wipe(from.x, from.y, p.x, p.y);
      trail.push({ x: p.x, y: p.y, t: now, start: !last });
      last = p;
    }
    queue = [];
    if (grid.fraction > AUTO_FINISH) startWave();

    let waveR = 0, k = 0;
    if (waveAt) {
      k = Math.min(1, (now - waveAt) / WAVE_MS);
      waveR = (1 - (1 - k) ** 2) * Math.hypot(Math.max(origin.x, w - origin.x), Math.max(origin.y, h - origin.y)) * 1.15;
      fctx!.globalCompositeOperation = 'destination-out';
      stamp(fctx!, origin.x * FOG_SCALE, origin.y * FOG_SCALE, Math.max(1, waveR * FOG_SCALE), 0.35 + k * 0.65);
    }

    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx!.clearRect(0, 0, w, h);
    ctx!.globalCompositeOperation = 'source-over';
    ctx!.globalAlpha = waveAt ? 1 - k * k : 1;
    ctx!.drawImage(fog, 0, 0, w, h);
    ctx!.globalCompositeOperation = 'lighter';

    let alive = 0;
    for (const m of motes) {
      if (m.life <= 0) continue;
      if (waveR && !m.leaving && Math.hypot(m.x - origin.x, m.y - origin.y) < waveR) scatter(m, origin.x, origin.y, 220);
      if (m.leaving) {
        m.life -= dt * 1.5; m.vx *= 0.94; m.vy *= 0.94;
        m.x += m.vx * dt; m.y += m.vy * dt;
        if (m.life <= 0) continue;
      }
      alive++;
      ctx!.globalAlpha = m.life * [0.4, 0.55, 0.3][m.depth];
      if (m.leaving && m.depth) {   // a short streak behind dust that was brushed away
        ctx!.strokeStyle = `rgb(${TINTS[m.tint]})`; ctx!.lineWidth = m.depth;
        ctx!.beginPath(); ctx!.moveTo(m.x, m.y); ctx!.lineTo(m.x - m.vx * 0.07, m.y - m.vy * 0.07); ctx!.stroke();
      }
      const size = m.size * (m.leaving ? 0.6 + m.life * 0.6 : 1);
      ctx!.drawImage(sprites[m.tint], m.x - size, m.y - size, size * 2, size * 2);
    }

    // The glowing trail behind the cursor.
    const had = trail.length;
    trail = trail.filter((p) => now - p.t < TRAIL_MS);
    if (had && !trail.length) dirty = true;   // one more frame to wipe the last of the trail
    ctx!.lineCap = 'butt';
    for (let i = 1; i < trail.length; i++) {
      const a = trail[i - 1], b = trail[i];
      if (b.start) continue;
      const fresh = 1 - (now - b.t) / TRAIL_MS;
      ctx!.globalAlpha = fresh * 0.55; ctx!.strokeStyle = 'rgb(192,132,252)'; ctx!.lineWidth = 1 + fresh * 7;
      ctx!.beginPath(); ctx!.moveTo(a.x, a.y); ctx!.lineTo(b.x, b.y); ctx!.stroke();
    }
    const head = trail[trail.length - 1];
    if (head) { ctx!.globalAlpha = 0.5 * (1 - (now - head.t) / TRAIL_MS); ctx!.drawImage(sprites[0], head.x - 46, head.y - 46, 92, 92); }
    ctx!.globalAlpha = 1;

    if (waveAt && k >= 1 && (alive === 0 || now - waveAt > WAVE_MS + 700)) {
      finished = true;
      ctx!.clearRect(0, 0, w, h);
      opts.onCleared();
      return;   // nothing left to animate
    }
    raf = requestAnimationFrame(frame);
  }

  resize();
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (!finished) resize(); });
  observer?.observe(canvas);
  raf = requestAnimationFrame(frame);

  return {
    move(x, y) { if (finished) return; if (!moved) { moved = true; opts.onFirstMove?.(); } queue.push({ x, y }); },
    lift() { queue.push(null); },
    clearAll: startWave,
    destroy() { dead = true; cancelAnimationFrame(raf); observer?.disconnect(); motes = []; trail = []; queue = []; },
  };
}
