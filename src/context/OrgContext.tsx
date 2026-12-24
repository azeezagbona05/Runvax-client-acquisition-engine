'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';

export type OrgRole = 'owner' | 'admin' | 'manager' | 'agent' | 'viewer';
export interface OrgSummary { id: string; name: string; slug: string; kind: 'personal' | 'business' | string; role: OrgRole; logoUrl: string | null }

interface OrgState {
  /** False until the first answer, and false for good if the organization service is unavailable (the app then simply hides the selector). */
  ready: boolean;
  available: boolean;
  orgs: OrgSummary[];
  active: OrgSummary | null;
  switching: boolean;
  /** Goes up on every switch. Keying a subtree on it discards what it loaded for the previous organization. */
  version: number;
  error: string;
  switchTo: (orgId: string) => Promise<boolean>;
  create: (name: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}

const Ctx = createContext<OrgState | null>(null);
export const ORG_CHANGED_EVENT = 'rvx:org-changed';
export const ROLE_LABEL: Record<OrgRole, string> = { owner: 'Owner', admin: 'Admin', manager: 'Manager', agent: 'Agent', viewer: 'Viewer' };

/**
 * The organization the person is acting in. The server decides it (membership-checked); this only displays it and asks the server to change it.
 * Nothing here is trusted by the backend: every API call re-resolves the organization from the session and cookie.
 */
export function OrgProvider({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const router = useRouter();
  const [orgs, setOrgs] = useState<OrgSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [available, setAvailable] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/orgs', { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as { activeOrgId: string; organizations: OrgSummary[] };
      setOrgs(j.organizations); setActiveId(j.activeOrgId); setAvailable(j.organizations.length > 0);
    } catch { setAvailable(false); }
    finally { setReady(true); }
  }, []);

  // Not held back for the session check; a visitor who is signed out just gets a refusal, handled like an unavailable service.
  const signedOut = status === 'unauthenticated';
  useEffect(() => { if (signedOut) { setReady(true); setAvailable(false); } else void load(); }, [signedOut, load]);

  const afterChange = useCallback(() => {
    // Everything organization-scoped refetches: server components via refresh(), pages by remounting on `version`, the rest via the event.
    setVersion((n) => n + 1);
    window.dispatchEvent(new Event(ORG_CHANGED_EVENT));
    router.refresh();
  }, [router]);

  const switchTo = useCallback(async (orgId: string) => {
    if (orgId === activeId) return true;
    setSwitching(true); setError('');
    try {
      const r = await fetch('/api/orgs/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orgId }) });
      if (!r.ok) { setError((await r.json().catch(() => ({})) as { error?: string }).error ?? 'Could not switch organization.'); return false; }
      setActiveId(orgId); afterChange(); return true;
    } catch { setError('Could not switch organization.'); return false; }
    finally { setSwitching(false); }
  }, [activeId, afterChange]);

  const create = useCallback(async (name: string) => {
    try {
      const r = await fetch('/api/orgs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      const j = (await r.json().catch(() => ({}))) as { organization?: { id: string }; error?: string };
      if (!r.ok || !j.organization) return { ok: false as const, error: j.error ?? 'Could not create the organization.' };
      await load();
      await switchTo(j.organization.id);
      return { ok: true as const };
    } catch { return { ok: false as const, error: 'Could not create the organization.' }; }
  }, [load, switchTo]);

  const value = useMemo<OrgState>(() => ({ ready, available, orgs, active: orgs.find((o) => o.id === activeId) ?? null, switching, version, error, switchTo, create }), [ready, available, orgs, activeId, switching, version, error, switchTo, create]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useOrg(): OrgState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useOrg must be used inside <OrgProvider>');
  return v;
}
