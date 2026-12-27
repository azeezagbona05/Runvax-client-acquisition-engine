'use client';

import Header from './Header';
import Footer from './Footer';
import ScrollFx from './ScrollFx';
import { SiteBanner } from '@/components/SiteNotice';
import './marketing.css';
import './pages.css';

/** The home page's header, footer and look around the other public pages. Their words and structure stay their own. */
export default function MarketingShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mk" id="top">
      <ScrollFx />
      <Header />
      <div className="mk-doc">
        <div className="mk-wrap"><SiteBanner /></div>
        {children}
      </div>
      <Footer />
    </div>
  );
}
