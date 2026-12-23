import type { Metadata } from 'next';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { OrgProvider } from '@/context/OrgContext';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect('/auth/signin');
  // The settings screens read the selected organization and its role, so they sit inside the same provider the rest of the app uses.
  return <OrgProvider>{children}</OrgProvider>;
}
