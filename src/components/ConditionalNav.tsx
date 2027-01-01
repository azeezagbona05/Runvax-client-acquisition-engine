'use client';

import { useAppPathname } from '@/lib/useAppPathname';

import { useSession } from 'next-auth/react';
import { privatePage } from '@/lib/privatePage';
import Nav from './Nav';
import Sidebar from './Sidebar';
import TopBar from './TopBar';
import OnboardingGate from './OnboardingGate';
import QuestTracker from './QuestTracker';
import CoachHint from './CoachHint';
import AssistantWidget from './AssistantWidget';
import V2Landing from './V2Landing';
import MarketingShell from './marketing/MarketingShell';
import { SiteBanner } from './SiteNotice';
import { SidebarProvider, useSidebar } from '@/context/SidebarContext';

function AppShell({ children }: { children: React.ReactNode }) {
  const { collapsed } = useSidebar();
  const pathname = useAppPathname();
  const isAuth = pathname.startsWith('/auth');
  // Signed-out visitors get no sidebar (nothing to navigate yet); it appears once they sign in.
  const { status } = useSession();
  const showSidebar = !isAuth && status !== 'unauthenticated';

  return (
    <>
      {/* Sidebar — desktop only (rendered inside provider so it can read collapsed state) */}
      {showSidebar && <Sidebar />}

      {/* Main content — shifts right on desktop to clear the sidebar */}
      <div
        className={[
          !isAuth ? 'app-content' : '',
          showSidebar ? (collapsed ? 'lg:pl-16' : 'lg:pl-60') : '',
          'transition-[padding-left] duration-300 ease-in-out',
        ].join(' ')}
      >
        {!isAuth && <TopBar />}
        {!isAuth && <SiteBanner />}
        {!isAuth && <V2Landing />}
        {!isAuth && <CoachHint />}
        {children}
      </div>
      {!isAuth && <QuestTracker />}
      {!isAuth && <AssistantWidget />}
    </>
  );
}

/** Public pages that wear the home page's header and footer for visitors who are not signed in. */
const PUBLIC_PAGES = new Set(['/ai-agents', '/ai-receptionist', '/visibility-agent', '/ai-lead-generation', '/ai-crm', '/campaign-studio', '/ai-lead-follow-up', '/for-web-developers', '/for-ai-agent-builders', '/ai-for-client-acquisition', '/web-design-clients-lagos', '/blog', '/vs-apollo', '/vs-clay', '/vs-fiverr', '/contact-sales', '/faq', '/privacy', '/terms', '/data-deletion']);

export default function ConditionalNav({ children }: { children: React.ReactNode }) {
  const pathname = useAppPathname();
  const { status } = useSession();

  // Admin routes, public demo sites, campaign landing pages and booking pages (/c/, /book/, a business's own page: no RUNVAX chrome), Client Acquisition and the Growth Command Centre have their own standalone layout
  // `/` is the public home page (signed-in people are drawn the app from another folder), with its own header and footer.
  if (pathname === '/' || pathname.startsWith('/admin') || pathname.startsWith('/demo') || pathname.startsWith('/chat') || pathname.startsWith('/c/') || pathname.startsWith('/book/') || privatePage(pathname) || pathname.startsWith('/oauth/') || pathname.startsWith('/client-acquisition') || pathname === '/crm' || pathname.startsWith('/crm/') || pathname === '/growth' || pathname.startsWith('/growth/')) return <>{children}</>;

  if (status !== 'authenticated' && (PUBLIC_PAGES.has(pathname) || pathname.startsWith('/blog/'))) {
    return <MarketingShell>{children}<AssistantWidget /></MarketingShell>;
  }

  return (
    <SidebarProvider>
      <Nav />
      <OnboardingGate />
      <AppShell>{children}</AppShell>
    </SidebarProvider>
  );
}
