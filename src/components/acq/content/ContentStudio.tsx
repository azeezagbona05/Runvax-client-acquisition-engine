'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import ArticlesTab from './ArticlesTab';
import TopicsTab from './TopicsTab';
import SeoTab from './SeoTab';
import KeywordsTab from './KeywordsTab';
import PublishingTab from './PublishingTab';
import PerformanceTab from './PerformanceTab';

const TABS = [['articles', 'Articles'], ['performance', 'Performance'], ['topics', 'Topics'], ['seo', 'Website check'], ['keywords', 'Keywords'], ['publishing', 'Publishing & connect']] as const;
type Tab = (typeof TABS)[number][0];
const isTab = (v: string | null): v is Tab => TABS.some(([id]) => id === v);

/** The Visibility Agent's content workspace. Everything shown is for the selected workspace and is read from the Content Studio APIs, which enforce roles on the server. */
export default function ContentStudio() {
  const sp = useSearchParams(); const initial = sp.get('tab');
  const [tab, setTab] = useState<Tab>(isTab(initial) ? initial : 'articles');
  useEffect(() => { const t = new URLSearchParams(window.location.search).get('tab'); if (isTab(t)) setTab(t); }, []);
  const go = (t: Tab) => { setTab(t); const u = new URL(window.location.href); u.searchParams.set('tab', t); window.history.replaceState(null, '', u); };
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}><h1 className="acq-page-title">Content Studio</h1><p className="acq-sub" style={{ marginTop: 2, maxWidth: 760 }}>Research, write, review and publish articles for your website. Your site reads them from RUNVAX with an API key, so nothing needs to be uploaded by hand.</p></div>
      <div className="acq-underline-tabs" role="tablist" aria-label="Content Studio">
        {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={`acq-uline ${tab === id ? 'active' : ''}`} onClick={() => go(id)}>{label}</button>)}
      </div>
      <div role="tabpanel">
        {tab === 'articles' && <ArticlesTab />}{tab === 'performance' && <PerformanceTab />}{tab === 'topics' && <TopicsTab />}{tab === 'seo' && <SeoTab />}{tab === 'keywords' && <KeywordsTab />}{tab === 'publishing' && <PublishingTab />}
      </div>
    </div>
  );
}
