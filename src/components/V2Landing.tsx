'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { LANDING_HOME } from '@/lib/home';
import { CLASSIC_ENTRY_PATHS } from '@/lib/v2Preference';

/** RUNVAX 2.0 is the default for everyone. The server already redirects signed-in visitors; this covers signing in on the classic page itself. */
export default function V2Landing() {
  const { status } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => { if (status === 'authenticated' && CLASSIC_ENTRY_PATHS.includes(pathname)) router.replace(LANDING_HOME); }, [status, pathname, router]);
  return null;
}
