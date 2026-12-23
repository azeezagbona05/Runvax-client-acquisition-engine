'use client';

import { useState } from 'react';
import IntroVideo, { WatchDemo } from '@/components/acq/IntroVideo';
import Link from 'next/link';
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
      {!guest && <ProspectingAgent onSaved={(m) => setNotice(m)} />}
      {!guest && <ProspectAiSearch onApply={(f) => { setPeopleSeed({ nonce: Date.now(), filters: f }); setTargets({ jobTitles: f.jobTitles, levels: f.levels }); setSeed({ nonce: Date.now(), industry: f.industry, locality: f.location?.locality }); }} />}
      {!guest && <PeopleSearchPanel seed={peopleSeed} onSaved={(m) => setNotice(m)} />}
      <ProspectFinder onAdded={(m) => setNotice(m)} seed={seed} targets={targets} />
    </div>
  );
}
