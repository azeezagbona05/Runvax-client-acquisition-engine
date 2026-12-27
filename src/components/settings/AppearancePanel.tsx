'use client';

import { useTheme, type ThemeMode } from '@/context/ThemeContext';
import { card, note } from './ui';
import { replayUnveil } from '@/lib/unveil/core';

const OPTIONS: Array<{ id: ThemeMode; label: string; hint: string }> = [
  { id: 'light', label: 'Light', hint: 'Light backgrounds.' },
  { id: 'dark', label: 'Dark', hint: 'Dark backgrounds.' },
  { id: 'system', label: 'Match my device', hint: 'Follows your device setting and changes with it.' },
];

/** Colour theme. Stored in this browser only, as before: it is not tied to your account or organization, so each device keeps its own. */
export default function AppearancePanel() {
  const { mode, theme, setMode } = useTheme();
  return (
    <>
    <div style={card}>
      <strong>Theme</strong>
      <p style={note}>Applies to the whole app on this device. Right now it is showing {theme}.</p>
      <div role="radiogroup" aria-label="Theme" style={{ display: 'grid', gap: 8, marginTop: 8 }}>
        {OPTIONS.map((o) => (
          <label key={o.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', border: `1px solid ${mode === o.id ? '#7c3aed' : '#e5e7eb'}`, borderRadius: 10, padding: '10px 12px', cursor: 'pointer', fontSize: 14 }}>
            <input type="radio" name="theme" checked={mode === o.id} onChange={() => setMode(o.id)} style={{ marginTop: 3 }} />
            <span><strong>{o.label}</strong><br /><span style={{ color: '#6b7280', fontSize: 13 }}>{o.hint}</span></span>
          </label>
        ))}
      </div>
      <p style={{ ...note, marginTop: 12, marginBottom: 0 }}>Other display options, such as density or accent colour, are not available.</p>
    </div>
    <div style={{ ...card, marginTop: 12 }}>
      <strong>Welcome experience</strong>
      <p style={note}>The full-screen welcome shown each time you log in.</p>
      <button type="button" className="acq-btn" onClick={replayUnveil}>Replay welcome</button>
    </div>
    </>
  );
}
