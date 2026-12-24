import { redirect } from 'next/navigation';
import AgentBuilder from '@/components/acq/agents/AgentBuilder';

export const metadata = { title: 'Create AI Employee' };

/** A chosen template still opens in the workspace of its category; without one, the job is described here. */
export default async function Page({ searchParams }: { searchParams: Promise<{ template?: string }> }) {
  const t = (await searchParams).template;
  if (t) redirect(t === 'visibility' ? '/client-acquisition/visibility/agents/new' : `/client-acquisition/receptionist/agents/new?template=${encodeURIComponent(t)}`);
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}>
        <h1 className="acq-page-title">Create AI Employee</h1>
        <p className="acq-sub" style={{ marginTop: 2 }}>Describe the responsibility. You review the proposed setup, and nothing runs until you switch it on.</p>
      </div>
      <AgentBuilder />
    </div>
  );
}
