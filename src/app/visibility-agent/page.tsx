import ProductPageView, { productMetadata } from '@/components/seo/ProductPage';

export const metadata = productMetadata('/visibility-agent');

export default function Page() {
  return <ProductPageView path="/visibility-agent" />;
}
