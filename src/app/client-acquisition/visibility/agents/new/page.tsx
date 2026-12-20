import AgentBuilder from '@/components/acq/agents/AgentBuilder';

export const metadata = { title: 'Create Visibility Agent' };

export default function Page() {
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}><h1 className="acq-page-title">Create Visibility Agent</h1></div>
      <AgentBuilder start="visibility" />
    </div>
  );
}
