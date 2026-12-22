import ProductPageView, { productMetadata } from '@/components/seo/ProductPage';

export const metadata = productMetadata('/ai-crm');

export default function Page() {
  return <ProductPageView path="/ai-crm" />;
}
