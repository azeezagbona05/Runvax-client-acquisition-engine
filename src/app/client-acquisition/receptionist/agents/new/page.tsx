import AgentBuilder from '@/components/acq/agents/AgentBuilder';

export const metadata = { title: 'Create AI Receptionist' };

export default function Page() {
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}><h1 className="acq-page-title">Create AI Receptionist</h1></div>
      <AgentBuilder start="receptionist" />
    </div>
  );
}
