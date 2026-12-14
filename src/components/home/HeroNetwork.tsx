'use client';

import { useEffect, useRef } from 'react';
import { WORLD, worldDots, toGrid } from './worldDots';

/** Cities that light up. Places RUNVAX can search, not customer locations. */
const CITIES: Array<[number, number]> = [
  [3.38, 6.52], [-0.19, 5.6], [36.82, -1.29], [28.04, -26.2], [31.24, 30.04], [-17.45, 14.69],
  [-0.13, 51.5], [13.4, 52.52], [2.35, 48.86], [-3.7, 40.42], [55.27, 25.2], [72.88, 19.07],
  [103.8, 1.35], [139.69, 35.69], [151.2, -33.87], [-74.0, 40.71], [-79.38, 43.65], [-118.24, 34.05],
  [-46.63, -23.55], [-99.13, 19.43], [-58.38, -34.6], [114.17, 22.32],
];

interface Arc { a: number; b: number; t0: number; dur: number }

/** How the map sits in a box: full width on wide screens, cropped around Africa on narrow ones. */
export function mapBox(w: number, h: number) {
  const aspect = WORLD.rows / WORLD.cols;
  const mapW = Math.max(w * 1.02, h * 1.55);
  const mapH = mapW * aspect;
  // Keep longitude ~12°E centred when the map is wider than the screen.
  const [cx] = toGrid(12, 0);
  const left = mapW > w * 1.05 ? w / 2 - ((cx + 0.5) / WORLD.cols) * mapW : (w - mapW) / 2;
  const top = (h - mapH) * 0.46;
  return { left, top, mapW, mapH, cell: mapW / WORLD.cols };
}

export default function HeroNetwork({ className, density = 1 }: { className?: string; density?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dots = worldDots();
    // Deterministic pseudo-random so every visitor sees the same calm field.
    const rand = (i: number) => { const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
    const twinkle = dots.map((_, i) => i).filter((i) => rand(i) > 0.965);

    let w = 0, h = 0, dpr = 1, box = mapBox(1, 1);
    let layer: HTMLCanvasElement | null = null;
    let raf = 0, visible = true, running = false;
    const arcs: Arc[] = [];
    let lastSpawn = 0, seq = 0;

    const pt = (lng: number, lat: number) => {
      const [c, r] = toGrid(lng, lat);
      return [box.left + (c + 0.5) * box.cell, box.top + (r + 0.5) * box.cell] as const;
    };

    const drawLayer = () => {
      layer = document.createElement('canvas');
      layer.width = Math.round(w * dpr); layer.height = Math.round(h * dpr);
      const l = layer.getContext('2d')!;
      l.scale(dpr, dpr);
      const r = Math.max(0.7, box.cell * 0.17);
      for (let i = 0; i < dots.length; i++) {
        const [c, row] = dots[i];
        const x = box.left + (c + 0.5) * box.cell, y = box.top + (row + 0.5) * box.cell;
        if (x < -4 || x > w + 4) continue;
        const a = (0.16 + rand(i) * 0.22) * density;
        l.fillStyle = `rgba(167,139,250,${a.toFixed(3)})`;
        l.beginPath(); l.arc(x, y, r, 0, Math.PI * 2); l.fill();
      }
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      w = Math.max(1, rect.width); h = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      box = mapBox(w, h);
      drawLayer();
      if (!running) frame(performance.now());
    };

    const spawn = (now: number) => {
      const a = Math.floor(rand(seq * 3.1 + 1) * CITIES.length);
      let b = Math.floor(rand(seq * 7.7 + 2) * CITIES.length);
      if (b === a) b = (b + 5) % CITIES.length;
      arcs.push({ a, b, t0: now, dur: 2600 + rand(seq) * 1400 });
      seq++;
    };

    const drawArc = (arc: Arc, now: number) => {
      const p = Math.min(1, (now - arc.t0) / arc.dur);
      const [x1, y1] = pt(...CITIES[arc.a]);
      const [x2, y2] = pt(...CITIES[arc.b]);
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      const dist = Math.hypot(x2 - x1, y2 - y1);
      const cx = mx, cy = my - dist * 0.32;
      const ease = (t: number) => 1 - Math.pow(1 - t, 3);
      const head = ease(Math.min(1, p / 0.7));
      const tail = p < 0.45 ? 0 : ease((p - 0.45) / 0.55);
      const steps = 40;
      const at = (t: number) => [
        (1 - t) * (1 - t) * x1 + 2 * (1 - t) * t * cx + t * t * x2,
        (1 - t) * (1 - t) * y1 + 2 * (1 - t) * t * cy + t * t * y2,
      ];
      ctx.lineWidth = 1.4; ctx.lineCap = 'round';
      for (let i = 0; i < steps; i++) {
        const t0 = tail + ((head - tail) * i) / steps, t1 = tail + ((head - tail) * (i + 1)) / steps;
        const k = (i + 1) / steps;
        const [ax, ay] = at(t0), [bx, by] = at(t1);
        ctx.strokeStyle = `rgba(${Math.round(124 + (96 - 124) * k)},${Math.round(58 + (165 - 58) * k)},${Math.round(237 + (250 - 237) * k)},${(0.08 + 0.7 * k).toFixed(3)})`;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      }
      if (p < 0.72) {
        const [hx, hy] = at(head);
        const g = ctx.createRadialGradient(hx, hy, 0, hx, hy, 10);
        g.addColorStop(0, 'rgba(226,232,255,0.95)'); g.addColorStop(1, 'rgba(167,139,250,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(hx, hy, 10, 0, Math.PI * 2); ctx.fill();
      }
      if (p > 0.6) {
        // Arrival: a ring at the destination.
        const q = (p - 0.6) / 0.4;
        ctx.strokeStyle = `rgba(196,181,253,${(0.6 * (1 - q)).toFixed(3)})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(x2, y2, 4 + q * 16, 0, Math.PI * 2); ctx.stroke();
      }
      return p >= 1;
    };

    const frame = (now: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (layer) ctx.drawImage(layer, 0, 0, w, h);

      // Twinkling land dots
      const r = Math.max(0.8, box.cell * 0.2);
      for (const i of twinkle) {
        const [c, row] = dots[i];
        const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(now / 900 + i));
        ctx.fillStyle = `rgba(196,181,253,${(a * density).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(box.left + (c + 0.5) * box.cell, box.top + (row + 0.5) * box.cell, r, 0, Math.PI * 2); ctx.fill();
      }

      // City nodes with a soft pulse
      CITIES.forEach(([lng, lat], i) => {
        const [x, y] = pt(lng, lat);
        if (x < -10 || x > w + 10) return;
        const s = 0.5 + 0.5 * Math.sin(now / 1200 + i * 1.7);
        const g = ctx.createRadialGradient(x, y, 0, x, y, 9 + s * 5);
        g.addColorStop(0, 'rgba(167,139,250,0.55)'); g.addColorStop(1, 'rgba(124,58,237,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 9 + s * 5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(237,233,254,0.95)';
        ctx.beginPath(); ctx.arc(x, y, 1.9, 0, Math.PI * 2); ctx.fill();
      });

      if (reduced) {
        // One still frame with a few finished paths.
        [[0, 6], [6, 15], [0, 10], [12, 13]].forEach(([a, b]) => drawArc({ a, b, t0: now - 1600, dur: 2600 }, now));
        return;
      }

      if (now - lastSpawn > 750 && arcs.length < 6) { spawn(now); lastSpawn = now; }
      for (let i = arcs.length - 1; i >= 0; i--) if (drawArc(arcs[i], now)) arcs.splice(i, 1);

      if (visible && !document.hidden) { running = true; raf = requestAnimationFrame(frame); } else running = false;
    };

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible && !running && !reduced) { running = true; raf = requestAnimationFrame(frame); }
    });
    io.observe(canvas);
    const onVis = () => { if (!document.hidden && visible && !running && !reduced) { running = true; raf = requestAnimationFrame(frame); } };
    document.addEventListener('visibilitychange', onVis);
    resize();

    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', onVis); };
  }, [density]);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
