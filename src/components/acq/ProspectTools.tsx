'use client';

import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useSession } from 'next-auth/react';
import BusinessDrawer from '@/components/BusinessDrawer';
import PromptModal from '@/components/PromptModal';
import VerifyEmailModal from '@/components/VerifyEmailModal';
import type { Business } from '@/types';

export type ToolAction = 'outreach' | 'proposal' | 'weakness';

/**
 * The RUNVAX 1.0 tools for one business (AI WhatsApp and email message, proposal, website report, website prompt, audit,
 * pipeline), opened from the new finder. `modals` is rendered outside .acq-root so the 1.0 components keep their own styles.
 */
export function useProspectTools({ needAccount, onDetails }: { needAccount: (why: string) => boolean; onDetails: (b: Business) => void }) {
  const { data: session } = useSession();
  const [selected, setSelected] = useState<Business | null>(null);
  const [action, setAction] = useState<ToolAction | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [verify, setVerify] = useState(false);

  const open = async (business: Business, next?: ToolAction) => {
    if (needAccount('Messaging a business needs an account.')) return;
    if (!(session?.user as { emailVerified?: unknown } | undefined)?.emailVerified) { setVerify(true); return; }
    setSelected(business); setAction(next ?? null); setPrompt(null); setGenerateError(null);
    if (business.id.startsWith('osm_')) return;
    setLoadingDetails(true);
    try {
      const res = await fetch(`/api/details?id=${business.id}`);
      const json = await res.json();
      if (res.ok && json.details) {
        // Keep what the finder already knows (such as an email found for this business).
        const full = { ...business, ...json.details } as Business;
        onDetails(full);
        setSelected((s) => (s?.id === business.id ? full : s));
      }
    } catch { /* keep basic data */ }
    finally { setLoadingDetails(false); }
  };

  const generate = async () => {
    if (!selected) return;
    setGenerating(true); setGenerateError(null);
    try {
      const res = await fetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ business: selected }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Generation failed');
      setPrompt(json.prompt);
    } catch (e) { setGenerateError(e instanceof Error ? e.message : 'Failed to generate prompt'); }
    finally { setGenerating(false); }
  };

  const close = () => { setSelected(null); setAction(null); setPrompt(null); setGenerateError(null); };

  const modals: ReactNode = (selected || verify) && typeof document !== 'undefined' ? createPortal(
    <>
      {selected && <BusinessDrawer business={selected} onClose={close} onGenerate={() => void generate()} generating={generating || loadingDetails} generateError={generateError} initialAction={action} />}
      {selected && prompt && <PromptModal prompt={prompt} businessName={selected.name} onClose={() => setPrompt(null)} onRegenerate={() => void generate()} generating={generating} />}
      {verify && <VerifyEmailModal mode="verify" onClose={() => setVerify(false)} />}
    </>,
    document.body,
  ) : null;

  return { open, modals };
}
