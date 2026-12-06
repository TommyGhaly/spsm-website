'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { clearanceOf, groupProducts, sizesSoldOut, type BookstoreSection } from '@spsm/shared';
import type { ShopProduct } from './shopData';
import { Cover } from './Cover';
import { PriceTag } from './PriceTag';
import { useLiveCatalog } from './useLiveCatalog';

/** Nothing left to sell: no stock, or for clothing, no size with any. */
function soldOutOf(product: ShopProduct): boolean {
  return product.sizes ? sizesSoldOut(product.sizes) : product.stockCount === 0;
}

/**
 * Everything the bookstore carries, on one page — sold out included.
 *
 * ---------------------------------------------------------------------------
 * The shop is for buying, so it is built around a basket and a dialog. This is
 * for looking: every item the parish stocks, filed under its categories, with
 * nothing to press. A title that has run out stays on the shelf with its flag,
 * because "we carry this, and it is gone for now" is worth knowing.
 *
 * Read live through `useLiveCatalog`, the shop's own read, so a copy sold this
 * afternoon is flagged here as it is in the shop rather than at the next deploy.
 * Within a category the available items come first and the sold-out ones
 * follow, so the shelf leads with what can be bought.
 * ---------------------------------------------------------------------------
 */
export function Showcase({
  products: baked,
  sections: bakedSections,
}: {
  products: ShopProduct[];
  sections: BookstoreSection[];
}) {
  const live = useLiveCatalog(baked);
  /* Products and sections together or not at all — see the note in `Shop`. */
  const products = live.products ?? baked;
  const sections = live.sections ?? bakedSections;

  const groups = useMemo(
    () =>
      groupProducts(products, sections).map((group) => ({
        ...group,
        items: [...group.items].sort((a, b) => Number(soldOutOf(a)) - Number(soldOutOf(b))),
      })),
    [products, sections],
  );
  const soldOut = products.filter(soldOutOf).length;

  return (
    <div className="showcase">
      <p className="showcase__summary">
        {products.length} {products.length === 1 ? 'item' : 'items'}
        {soldOut > 0 && ` · ${soldOut} sold out`}
        {' · '}
        <Link href="/bookstore">
          Shop the bookstore<span aria-hidden="true"> →</span>
        </Link>
      </p>

      {groups.map((group) => (
        <section className="shelf-group" key={group.id ?? 'unsorted'} aria-label={group.label || undefined}>
          {group.label && <h2 className="shelf-group__name">{group.label}</h2>}
          <ul className="shelf">
            {group.items.map((product) => (
              <ShowcaseItem key={product.slug} product={product} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ShowcaseItem({ product }: { product: ShopProduct }) {
  const out = soldOutOf(product);
  const sale = clearanceOf({ wasPriceCents: product.wasPriceCents, amountCents: product.amount });

  return (
    <li className={`book showcase__item${out ? ' is-out' : ''}`}>
      <div className="showcase__body" title={product.name}>
        <span className="book__frame">
          <Cover product={product} className="book__cover" />
          <span className="book__spine" aria-hidden="true" />
          {out && <span className="book__flag book__flag--out">Sold out</span>}
          {sale && !out && <span className="book__sale">{sale.percentOff}% off</span>}
        </span>
        <span className="book__title">{product.name}</span>
        {product.description && <span className="book__blurb">{product.description}</span>}
      </div>

      <div className="book__foot">
        <p className="book__price">
          <PriceTag product={product} />
        </p>
        {product.sizes ? (
          <span className="showcase__sizes" aria-label="Sizes">
            {product.sizes.map((size) => (
              <span
                key={size.label}
                className={`showcase__size${size.count <= 0 ? ' is-out' : ''}`}
                title={size.count <= 0 ? `${size.label} is sold out` : `${size.label} in stock`}
              >
                {size.label}
                {size.count <= 0 && <span className="visually-hidden"> (sold out)</span>}
              </span>
            ))}
          </span>
        ) : (
          out && <span className="book__gone">Sold out</span>
        )}
      </div>
    </li>
  );
}
