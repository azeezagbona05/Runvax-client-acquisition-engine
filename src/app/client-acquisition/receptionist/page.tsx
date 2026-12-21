import { CategoryOverview } from '@/components/acq/agents/CategoryPages';

export const metadata = { title: 'AI Receptionist' };

export default function Page() {
  return <CategoryOverview kind="assistant" />;
}
