'use client';

import { useEffect, useState } from 'react';
import IntroVideo, { WatchDemo } from '@/components/acq/IntroVideo';
import Link from 'next/link';
import { Building2, Users } from 'lucide-react';
import { Card } from '@/components/acq/ui';
import { useAcq } from '@/components/acq/AcqProvider';
import ProspectFinder from '@/components/acq/ProspectFinder';
import ProspectAiSearch from '@/components/acq/ProspectAiSearch';
import PeopleSearchPanel from '@/components/acq/PeopleSearchPanel';
import ProspectingAgent from '@/components/acq/ProspectingAgent';
import type { ProspectFilters } from '@/lib/prospecting/capabilities';

/** The default page: find businesses, find their decision-makers, and add the verified ones to a campaign. */
export default function FindProspectsPage() {
  const { gate, guest } = useAcq();
  const [notice, setNotice] = useState('');
  const [targets, setTargets] = useState<{ jobTitles?: string[]; levels?: string[] }>({});
  const [peopleSeed, setPeopleSeed] = useState<{ nonce: number; filters?: ProspectFilters }>({ nonce: 0 });
  const [seed, setSeed] = useState<{ nonce: number; industry?: string; locality?: string }>({ nonce: 0 });
  // Everything that needs the user's own Apollo key lives on its own tab, so finding businesses never depends on it.
  const [tab, setTab] = useState<'businesses' | 'apollo'>('businesses');
  const [apollo, setApollo] = useState<'checking' | 'connected' | 'not_connected'>('checking');
  useEffect(() => {
    if (guest || tab !== 'apollo') return;
    let live = true;
    fetch('/api/client-acquisition/integrations', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((j: { integrations?: { id: string; state: string }[] }) => { if (live) setApollo(j.integrations?.some((i) => i.id === 'apollo' && i.state === 'connected') ? 'connected' : 'not_connected'); })
      // If the status cannot be read, show the panels: they explain their own problems when used.
      .catch(() => { if (live) setApollo('connected'); });
    return () => { live = false; };
  }, [guest, tab]);

  const gateNote = gate === 'locked'
    ? 'Searching is available on your plan. Adding prospects to a campaign is part of Email Blast (Pro and Agency).'
    : gate === 'unverified'
      ? 'Verify your email to add prospects to campaigns. Searching works now.'
      : gate === 'setup'
        ? 'Campaigns are not set up yet, so you can search but not add prospects to a campaign.'
        : '';

  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}>
        <h1 className="acq-page-title">Find Prospects</h1>
        <p className="acq-sub" style={{ marginTop: 2 }}>Find businesses, identify who runs them, find their email, then add them to a campaign. {guest ? 'Try a free search below, no account needed.' : <><Link href="/client-acquisition/leads" style={{ textDecoration: 'underline' }}>See your lead lists</Link>.</>}</p>
        <div style={{ marginTop: 6 }}><WatchDemo id="prospecting" /></div>
      </div>
      <IntroVideo autoOpen={false} id="prospecting" title="Find prospects and run campaigns" blurb="A short tour: find businesses, reach the decision-maker, and launch a campaign." src="/welcome/runvax-demo.mp4" poster="/welcome/demo-poster.jpg" />
      {gateNote && <div className="acq-notice" role="status">{gateNote}</div>}
      {notice && <div className="acq-notice" role="status">{notice}</div>}
      {!guest && (
        <div className="acq-tabs" role="group" aria-label="Ways to find prospects">
          <button type="button" className="acq-tab" aria-pressed={tab === 'businesses'} onClick={() => setTab('businesses')}><Building2 size={16} aria-hidden="true" /> Find businesses</button>
          <button type="button" className="acq-tab" aria-pressed={tab === 'apollo'} onClick={() => setTab('apollo')}><Users size={16} aria-hidden="true" /> Apollo people search</button>
        </div>
      )}
      {/* Both tabs stay mounted, so switching never loses results or stops a running search. */}
      <div className="acq-stack" hidden={tab !== 'businesses'}>
        {!guest && <ProspectAiSearch onApply={(f) => { setPeopleSeed({ nonce: Date.now(), filters: f }); setTargets({ jobTitles: f.jobTitles, levels: f.levels }); setSeed({ nonce: Date.now(), industry: f.industry, locality: f.location?.locality }); }} />}
        <ProspectFinder onAdded={(m) => setNotice(m)} seed={seed} targets={targets} />
      </div>
      {!guest && (
        <div className="acq-stack" hidden={tab !== 'apollo'}>
          {apollo === 'checking' && <p className="acq-sub">Checking your Apollo connection…</p>}
          {apollo === 'not_connected' && (
            <Card title="Connect Apollo to search for people">
              <p className="acq-sub" style={{ marginTop: 0 }}>Apollo is optional. It searches for people by job title and seniority using your own Apollo account. You can find businesses without it.</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Link className="acq-btn acq-btn-primary" href="/client-acquisition/integrations">Connect Apollo</Link>
                <button type="button" className="acq-btn" onClick={() => setTab('businesses')}>Find businesses instead</button>
              </div>
            </Card>
          )}
          {apollo === 'connected' && <>
            <ProspectingAgent onSaved={(m) => setNotice(m)} />
            <PeopleSearchPanel seed={peopleSeed} onSaved={(m) => setNotice(m)} />
          </>}
        </div>
      )}
    </div>
  );
}
