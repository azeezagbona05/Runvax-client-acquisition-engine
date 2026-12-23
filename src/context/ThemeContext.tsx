'use client';

import { createContext, useContext, useEffect, useState, ReactNode } from 'react';

type Theme = 'dark' | 'light';

export type ThemeMode = Theme | 'system';

interface ThemeCtx {
  theme: Theme;
  /** What the person chose: a fixed theme, or 'system' to follow the device. `theme` is what is showing now. */
  mode: ThemeMode;
  setMode: (m: ThemeMode) => void;
  toggle: () => void;
}

const ThemeContext = createContext<ThemeCtx>({ theme: 'light', mode: 'system', setMode: () => {}, toggle: () => {} });

function applyTheme(t: Theme) {
  const html = document.documentElement;
  if (t === 'light') {
    html.classList.add('light');
    html.classList.remove('dark');
  } else {
    html.classList.remove('light');
    html.classList.add('dark');
  }
}

function systemTheme(): Theme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>('light');
  const [mode, setModeState] = useState<ThemeMode>('system');

  useEffect(() => {
    // If user manually picked a theme, honour it; otherwise follow OS/time
    const saved = localStorage.getItem('aip_theme') as Theme | null;
    const initial = saved ?? systemTheme();
    setTheme(initial);
    setModeState(saved === 'light' || saved === 'dark' ? saved : 'system');
    applyTheme(initial);

    // Only listen to system changes when the user hasn't manually overridden
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemChange = (e: MediaQueryListEvent) => {
      if (localStorage.getItem('aip_theme')) return; // manual override wins
      const next: Theme = e.matches ? 'dark' : 'light';
      setTheme(next);
      applyTheme(next);
    };

    mq.addEventListener('change', onSystemChange);
    return () => mq.removeEventListener('change', onSystemChange);
  }, []);

  const toggle = () => {
    setTheme((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      localStorage.setItem('aip_theme', next);
      applyTheme(next);
      return next;
    });
    setModeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const setMode = (m: ThemeMode) => {
    setModeState(m);
    if (m === 'system') localStorage.removeItem('aip_theme'); else localStorage.setItem('aip_theme', m);
    const next: Theme = m === 'system' ? systemTheme() : m;
    setTheme(next);
    applyTheme(next);
  };

  return (
    <ThemeContext.Provider value={{ theme, mode, setMode, toggle }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
