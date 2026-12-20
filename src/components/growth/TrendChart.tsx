'use client';

import { useState } from 'react';

export interface TrendSeries { name: string; color: string; values: number[] }

/** Daily line chart with a crosshair and tooltip. The same numbers are available as a table below it. */
export default function TrendChart({ days, series, label }: { days: string[]; series: TrendSeries[]; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = 200, L = 36, R = 10, T = 10, B = 22;
  const max = Math.max(4, ...series.flatMap((s) => s.values));
  const step = Math.ceil(max / 4);
  const top = step * 4;
  const x = (i: number) => L + (days.length > 1 ? (i * (W - L - R)) / (days.length - 1) : 0);
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

  return (
    <div>
      {series.length > 1 && (
        <div style={{ display: 'flex', gap: 16, marginBottom: 8, fontSize: 12.5 }}>
          {series.map((s) => (
            <span key={s.name}><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: s.color, marginRight: 6 }} />{s.name}</span>
          ))}
        </div>
      )}
      <div style={{ position: 'relative' }}>
        <svg
          viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', display: 'block' }} role="img" aria-label={label}
          onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - box.left) / box.width) * W;
            setHover(Math.max(0, Math.min(days.length - 1, Math.round(((px - L) / (W - L - R)) * (days.length - 1)))));
          }}
        >
          {[0, 1, 2, 3, 4].map((k) => (
            <g key={k}>
              <line x1={L} x2={W - R} y1={y(k * step)} y2={y(k * step)} stroke="#eeebf9" />
              <text x={L - 6} y={y(k * step) + 4} textAnchor="end" fontSize="11" fill="#6b6785">{k * step}</text>
            </g>
          ))}
          {[0, Math.floor((days.length - 1) / 2), days.length - 1].map((i, k) => (
            <text key={k} x={x(i)} y={H - 4} textAnchor={k === 0 ? 'start' : k === 2 ? 'end' : 'middle'} fontSize="11" fill="#6b6785">{short(days[i])}</text>
          ))}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="#c4b5fd" />}
          {series.map((s) => (
            <polyline key={s.name} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
          ))}
          {hover !== null && series.map((s) => <circle key={s.name} cx={x(hover)} cy={y(s.values[hover])} r="4" fill={s.color} stroke="#fff" strokeWidth="2" />)}
        </svg>
        {hover !== null && (
          <div className="gc-card" style={{ position: 'absolute', top: 0, pointerEvents: 'none', padding: '6px 10px', fontSize: 12, left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > days.length / 2 ? 'calc(-100% - 10px)' : '10px'})`, boxShadow: '0 4px 14px rgba(30,27,46,.08)' }}>
            <div style={{ fontWeight: 800 }}>{short(days[hover])}</div>
            {series.map((s) => <div key={s.name}>{s.name}: <b>{s.values[hover]}</b></div>)}
          </div>
        )}
      </div>
      <details>
        <summary className="gc-muted" style={{ cursor: 'pointer' }}>Show as table</summary>
        <div className="gc-scroll" style={{ maxHeight: 220, overflowY: 'auto' }}>
          <table className="gc-table">
            <thead><tr><th>Day</th>{series.map((s) => <th key={s.name}>{s.name}</th>)}</tr></thead>
            <tbody>{days.map((d, i) => <tr key={d}><td>{short(d)}</td>{series.map((s) => <td key={s.name}>{s.values[i]}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
