import type { Metadata } from 'next';
import { getBookstoreConfig, getProducts, toShopProducts } from '@/features/bookstore';
import { Showcase } from '@/features/bookstore/Showcase';
import { EmptyState } from '@/components/Notice';
import { PageHeader } from '@/components/PageHeader';
import { PageBody } from '@/components/PageBody';

export const metadata: Metadata = {
  title: 'Bookstore showcase',
  description: 'Everything our bookstore carries, including what is sold out for now.',
};

/**
 * The whole catalog for browsing — `Showcase` — baked at build time like the
 * shop and refreshed live in the browser.
 */
export default async function BookstoreShowcasePage() {
  const [products, settings] = await Promise.all([getProducts(), getBookstoreConfig()]);

  return (
    <PageBody wide flush>
      <PageHeader title="Bookstore showcase" />

      {products.length === 0 ? (
        <EmptyState what="products" collection="products" />
      ) : (
        <Showcase products={toShopProducts(products)} sections={settings.sections} />
      )}
    </PageBody>
  );
}
