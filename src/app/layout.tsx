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
import InstallBanner from '@/components/InstallBanner';
import WaDailyCounter from '@/components/WaDailyCounter';
import { ToastProvider } from '@/components/Toast';
import { SiteStatusProvider } from '@/context/SiteStatusContext';
import { MaintenanceScreen } from '@/components/SiteNotice';
import Analytics from '@/components/Analytics';
import GrowthTracker from '@/components/growth/GrowthTracker';
import { SITE_URL, SITE_NAME, SITE_DESCRIPTION } from '@/lib/seo';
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

const TITLE = 'Find Businesses That Need Your Service';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: TITLE, template: `%s — ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  keywords: [
    // Core product
    'Runvax', 'AI prospect finder', 'AI lead generation tool', 'business lead finder',
    // Primary intent — finding clients
    'find web design clients', 'how to find web design clients', 'get web design leads',
    'find freelance web design clients', 'web design lead generation', 'web design client finder',
    'web design client acquisition', 'find clients as a web designer',    // Local business discovery
    'find local businesses to contact', 'local business lead finder',
    'find customers in any city', 'local business leads by city',
// Lead generation
    'lead generation for web designers', 'lead generation for digital agencies',
    'agency lead generation tool', 'local business lead generation',
    'b2b lead generation platform', 'freelancer client finder',
    'sales prospecting tool', 'prospect finder app', 'business prospecting software',
    // Cold outreach & AI
    'AI cold email generator', 'AI outreach message generator', 'cold email tool for agencies',
    'AI WhatsApp message generator', 'AI proposal generator', 'cold outreach small businesses',
    'personalized cold email web design', 'automated cold outreach',
    // Industries
    'restaurant leads', 'salon leads', 'law firm leads', 'clinic leads',
    'real estate leads', 'gym leads', 'hotel leads', 'school leads',
    // Locations — Africa
    'business leads Nigeria', 'web design leads Lagos', 'business leads Ghana',
    'business leads Accra', 'business leads Kenya', 'business leads Nairobi',
    'business leads South Africa', 'business leads Johannesburg',
    // Locations — International
    'business leads UK', 'business leads USA', 'business leads Canada',
    // Long-tail & questions
    'how to find customers in any city', 'best lead generation tool for web designers',
    'how to get web design clients fast', 'find clients for web development agency',
    'tools for finding web design prospects', 'where to find small business leads',
    // AI client acquisition — category & builder/developer audiences
    'AI for client acquisition', 'find your next customers', 'AI workforce for sales outreach', 'find clients for AI automation agency',
    'how web developers find clients', 'businesses that need AI automation',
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
    images: [{ url: '/og', width: 1200, height: 630, alt: 'Runvax — AI for client acquisition: find your next customers' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: SITE_DESCRIPTION,
    images: ['/og'],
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
        </AuthProvider>
      </body>
    </html>
  );
}
