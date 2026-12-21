import ProductPageView, { productMetadata } from '@/components/seo/ProductPage';

export const metadata = productMetadata('/ai-agents');

export default function Page() {
  return <ProductPageView path="/ai-agents" />;
}
