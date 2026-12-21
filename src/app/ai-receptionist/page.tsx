import ProductPageView, { productMetadata } from '@/components/seo/ProductPage';

export const metadata = productMetadata('/ai-receptionist');

export default function Page() {
  return <ProductPageView path="/ai-receptionist" />;
}
