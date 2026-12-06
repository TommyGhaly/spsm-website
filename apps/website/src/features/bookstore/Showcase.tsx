'use client';

import { useEffect, useMemo } from 'react';
import { DragRail } from '@/components/DragRail';
import { clearanceOf, groupProducts, sizesSoldOut, type BookstoreSection } from '@spsm/shared';
import type { ShopProduct } from './shopData';
import { Cover } from './Cover';
import { PriceTag } from './PriceTag';
import { useLiveCatalog } from './useLiveCatalog';

/** How fast the shelf moves, in pixels a second. The site's rails default to 75. */
const SPEED = 110;
/**
 * How often the page reloads itself. The TV is left on for days; reloading
 * picks up new stock counts and any new deploy.
 */
const RELOAD_MS = 30 * 60 * 1000;

/** Nothing left to sell: no stock, or for clothing, no size with any. */
function soldOutOf(product: ShopProduct): boolean {
  return product.sizes ? sizesSoldOut(product.sizes) : product.stockCount === 0;
}

/**
 * Everything the bookstore carries, sold out included, for the TV in the
 * bookstore. One row moving sideways without end (the homepage shelf's
 * `DragRail`), category by category, each item labelled with its category.
 * The site's header and footer are hidden here.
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

  useEffect(() => {
    const timer = setTimeout(() => window.location.reload(), RELOAD_MS);
    return () => clearTimeout(timer);
  }, []);

  const groups = useMemo(
    () =>
      groupProducts(products, sections).map((group) => ({
        ...group,
        items: [...group.items].sort((a, b) => Number(soldOutOf(a)) - Number(soldOutOf(b))),
      })),
    [products, sections],
  );

  return (
    <div className="showcase">
      <DragRail className="rail--showcase" speed={SPEED} loop>
        <ul className="showcase__strip">
          {groups.flatMap((group) =>
            group.items.map((product) => (
              <ShowcaseItem key={`${group.id ?? ''}-${product.slug}`} product={product} category={group.label} />
            )),
          )}
        </ul>
      </DragRail>
    </div>
  );
}

function ShowcaseItem({ product, category }: { product: ShopProduct; category: string }) {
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
        {category && <span className="showcase__category">{category}</span>}
        <span className="book__title">{product.name}</span>
        {product.description && <span className="book__blurb">{product.description}</span>}
      </div>

      <div className="book__foot">
        <p className="book__price">
          <PriceTag product={product} />
        </p>
        {product.sizes && !out && (
          <span className="showcase__sizes">
            {product.sizes
              .filter((size) => size.count > 0)
              .map((size) => size.label)
              .join(', ')}
          </span>
        )}
      </div>
    </li>
  );
}
