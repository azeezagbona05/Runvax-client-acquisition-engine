'use client';
import { createContext, useContext } from 'react';
import { usePathname, useSelectedLayoutSegments } from 'next/navigation';

const Ctx = createContext<string | null>(null);

/**
 * With short URLs the address bar shows `/leads` while the page really is `/client-acquisition/leads`, so `usePathname()` no longer
 * matches the menus. The layout segments are the real route, but only when read from the root layout, so this provider sits there once.
 */
export function AppPathProvider({ children }: { children: React.ReactNode }) {
  const segments = useSelectedLayoutSegments();
  return <Ctx.Provider value={'/' + segments.filter((s) => !s.startsWith('(') && !s.startsWith('@')).join('/')}>{children}</Ctx.Provider>;
}

/** The path of the page that is really drawn (the address bar's path when no provider is above, as in unit tests). */
export function useAppPathname(): string {
  const real = useContext(Ctx);
  const shown = usePathname();
  return real ?? shown;
}
