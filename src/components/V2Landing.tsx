'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { CLASSIC_ENTRY_PATHS } from '@/lib/v2Preference';
import { useAppPathname } from '@/lib/useAppPathname';

/** RUNVAX 2.0 is the default for everyone. The server draws it at `/` for a signed-in visitor; this covers signing in while the public page is already open. */
export default function V2Landing() {
  const { status } = useSession();
  const shown = usePathname();
  const real = useAppPathname();
  const router = useRouter();
  useEffect(() => { if (status === 'authenticated' && CLASSIC_ENTRY_PATHS.includes(shown) && !real.startsWith('/client-acquisition')) router.refresh(); }, [status, shown, real, router]);
  return null;
}
