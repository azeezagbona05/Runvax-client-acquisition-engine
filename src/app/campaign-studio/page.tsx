import ProductPageView, { productMetadata } from '@/components/seo/ProductPage';

export const metadata = productMetadata('/campaign-studio');

export default function Page() {
  return <ProductPageView path="/campaign-studio" />;
}
