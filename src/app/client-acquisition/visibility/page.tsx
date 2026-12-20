import { CategoryOverview } from '@/components/acq/agents/CategoryPages';

export const metadata = { title: 'Visibility Agent' };

export default function Page() {
  return <CategoryOverview kind="visibility" />;
}
