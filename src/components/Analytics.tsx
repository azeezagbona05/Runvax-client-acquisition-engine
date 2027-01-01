'use client';

import Script from 'next/script';
import { usePathname } from 'next/navigation';
import { privatePage } from '@/lib/privatePage';

/**
 * GA4 — no-ops until NEXT_PUBLIC_GA_MEASUREMENT_ID is set (Vercel env var).
 * Add a real "G-XXXXXXX" measurement ID from analytics.google.com to activate.
 * Not loaded on /c/: those are customers' campaign pages, and their visitors are not RUNVAX's to measure.
 * Nor on a business's customer portal and the invitation pages, whose addresses can carry a one-time code.
 */
export default function Analytics() {
  const gaId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
  const pathname = usePathname();
  if (!gaId || pathname?.startsWith('/c/') || pathname?.startsWith('/book/') || privatePage(pathname)) return null;

  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} strategy="afterInteractive" />
      <Script id="ga4-init" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${gaId}', { anonymize_ip: true });
        `}
      </Script>
    </>
  );
}
