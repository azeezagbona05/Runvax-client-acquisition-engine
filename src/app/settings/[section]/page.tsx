import { redirect } from 'next/navigation';

/** The organization settings now live inside the app, next to the rest of Settings. Old links keep working. */
export default async function OldSettingsSection({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  redirect(`/client-acquisition/settings/${encodeURIComponent(section)}`);
}
