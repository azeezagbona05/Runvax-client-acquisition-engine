import type { Metadata } from 'next';
import { getServerSession } from 'next-auth';
import { notFound, redirect } from 'next/navigation';
import ConsentForm from '@/components/mcp/ConsentForm';
import { authOptions } from '@/lib/auth';
import { mcpConnectionsOn } from '@/lib/mcp/config';
import { shareableGroups } from '@/lib/mcp/connections';
import { checkRequest, readParams } from '@/lib/mcp/oauth/request';
import { userMayConnect } from '@/lib/mcp/oauth/tokens';
import { SCOPES } from '@/lib/mcp/scopes';
import { ensurePersonalOrg } from '@/lib/org/personal';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Connect to RUNVAX', robots: { index: false, follow: false } };

/** The sign-in page only accepts a plain set of characters in its return address, so everything else is percent-encoded. */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const Stop = ({ title, text }: { title: string; text: string }) => (
  <main className="min-h-dvh bg-slate-50 flex items-center justify-center p-5"><div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-7 text-slate-700"><h1 className="text-lg font-bold text-slate-900">{title}</h1><p className="mt-2 text-sm leading-relaxed">{text}</p></div></main>
);

/** Where an AI app sends a person to ask for access. Nothing is shared until they press Allow. */
export default async function Authorize({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  if (!mcpConnectionsOn()) notFound();
  const params = readParams((k) => searchParams[k]);
  const session = await getServerSession(authOptions);
  const user = session?.user as { id?: string; email?: string | null } | undefined;
  // Signing in comes first, so a stranger cannot make this page look anything up.
  if (!user?.id) redirect(`/auth/signin?next=${encodeURIComponent(`/oauth/authorize?${Object.entries(params).map(([k, v]) => `${k}=${enc(v!)}`).join('&')}`)}`);
  if (!(await userMayConnect(user.id, new Date()))) return <Stop title="Verify your email first" text="Open the verification link we emailed you, then connect again from your AI assistant." />;
  const c = await checkRequest(params);
  if (!c.ok) {
    // Anyone can register an app, so an unknown one never gets to bounce people to its own address.
    if ('back' in c && c.auto) redirect(c.back);
    return <Stop title="This connection can’t continue" text={'back' in c ? 'The app sent a request RUNVAX does not accept. Nothing was shared. Go back to the app and try again.' : c.message} />;
  }
  let groups = await shareableGroups(user.id);
  if (!groups.length) { await ensurePersonalOrg(user.id); groups = await shareableGroups(user.id); }
  const { name, known, host, scopes } = c.request;
  return <ConsentForm params={params} app={{ name: known ?? name, known: !!known, host }} email={user.email ?? ''} groups={groups} scopes={SCOPES.filter((s) => scopes.includes(s.id))} />;
}
