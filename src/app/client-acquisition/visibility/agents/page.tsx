import { AgentList } from '@/components/acq/agents/CategoryPages';

export const metadata = { title: 'My Visibility Agents' };

export default function Page() {
  return <AgentList kind="visibility" />;
}
