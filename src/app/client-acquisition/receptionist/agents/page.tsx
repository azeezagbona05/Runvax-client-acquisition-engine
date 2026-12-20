import { AgentList } from '@/components/acq/agents/CategoryPages';

export const metadata = { title: 'My Receptionists' };

export default function Page() {
  return <AgentList kind="assistant" />;
}
