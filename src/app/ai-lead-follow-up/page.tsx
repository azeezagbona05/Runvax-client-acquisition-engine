import ProductPageView, { productMetadata } from '@/components/seo/ProductPage';

export const metadata = productMetadata('/ai-lead-follow-up');

export default function Page() {
  return <ProductPageView path="/ai-lead-follow-up" />;
}
