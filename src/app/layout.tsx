import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import { ProspectsProvider } from '@/context/ProspectsContext';
import { SaturationProvider } from '@/context/SaturationContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { UpgradeProvider } from '@/context/UpgradeContext';
import { PlanFeaturesProvider } from '@/context/PlanFeaturesContext';
import ConditionalNav from '@/components/ConditionalNav';
import AuthProvider from '@/components/AuthProvider';
import { AppPathProvider } from '@/lib/useAppPathname';
import InstallBanner from '@/components/InstallBanner';
import WaDailyCounter from '@/components/WaDailyCounter';
import { ToastProvider } from '@/components/Toast';
import { SiteStatusProvider } from '@/context/SiteStatusContext';
import { MaintenanceScreen } from '@/components/SiteNotice';
import Analytics from '@/components/Analytics';
import GrowthTracker from '@/components/growth/GrowthTracker';
import { SITE_URL, SITE_NAME, SITE_DESCRIPTION, HOME_TITLE } from '@/lib/seo';
import SiteJsonLd from '@/components/SiteJsonLd';

const inter = Inter({ subsets: ['latin'] });

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)',  color: '#030712' },
  ],
};

const TITLE = HOME_TITLE;

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: TITLE, template: `%s — ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  keywords: [
    'RUNVAX', 'RUNVAX AI', 'RUNVAX AI agents', 'AI customer acquisition platform', 'AI agents for business',
    'AI business automation platform', 'AI marketing automation software', 'customer acquisition software',
    'AI-powered CRM', 'AI lead generation software', 'business prospecting software', 'AI marketing campaign generator',
    'AI receptionist for business', 'AI lead follow-up', 'AI appointment booking', 'AI visibility agent', 'AI SEO software',
    'generative engine optimisation',
  ],
  alternates: { canonical: SITE_URL },
  manifest: '/manifest.json',
  // No explicit `icons` field: src/app/icon.png and src/app/apple-icon.png
  // (file-convention icons) cover favicon + apple touch icon automatically —
  // there was previously no real favicon at all, only this apple override.
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: SITE_NAME,
  },
  authors:   [{ name: 'Runvax', url: SITE_URL }],
  creator:   'Runvax',
  publisher: 'Runvax',
  openGraph: {
    type: 'website',
    url: SITE_URL,
    siteName: SITE_NAME,
    title: TITLE,
    description: SITE_DESCRIPTION,
    locale: 'en_US',
    images: [{ url: '/og-platform.png', width: 1200, height: 630, alt: 'RUNVAX: One platform. Everything your business needs to grow.' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: SITE_DESCRIPTION,
    images: ['/og-platform.png'],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, 'max-image-preview': 'large' },
  },
};

// Inline scripts run before React hydration
const themeScript = `
(function(){
  try {
    var t = localStorage.getItem('aip_theme') || 'light';
    document.documentElement.classList.add(t);
    // The public pages keep the visitor's own choice; until they make one: light by day, dark from 7pm to 7am, by their clock.
    var saved = localStorage.getItem('aip_theme'), h = new Date().getHours();
    if (saved ? saved === 'light' : h >= 7 && h < 19) document.documentElement.setAttribute('data-mk-light', '');
  } catch(e) {
    document.documentElement.classList.add('light');
  }
})();
`;

const swScript = `
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function() {
    navigator.serviceWorker.register('/sw.js');
  });
}
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* eslint-disable-next-line @next/next/no-sync-scripts */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: swScript }} />
        <SiteJsonLd />
        <Analytics />
      </head>
      <body className={`${inter.className} bg-gray-950 text-white antialiased`}>
        <AuthProvider>
          <AppPathProvider>
          <SiteStatusProvider>
          <ThemeProvider>
            <ProspectsProvider>
              <SaturationProvider>
              <PlanFeaturesProvider>
                <UpgradeProvider>
                  <ToastProvider>
                  <MaintenanceScreen />
                  <GrowthTracker />
                  <ConditionalNav>
                    {children}
                  </ConditionalNav>
                  <InstallBanner />
                  <WaDailyCounter />
                  </ToastProvider>
                </UpgradeProvider>
              </PlanFeaturesProvider>
              </SaturationProvider>
            </ProspectsProvider>
          </ThemeProvider>
          </SiteStatusProvider>
          </AppPathProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
