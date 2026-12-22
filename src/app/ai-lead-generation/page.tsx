import ProductPageView, { productMetadata } from '@/components/seo/ProductPage';

export const metadata = productMetadata('/ai-lead-generation');

export default function Page() {
  return <ProductPageView path="/ai-lead-generation" />;
}
