'use client';

import { useEffect, useMemo, useRef } from 'react';
import { clearanceOf, groupProducts, sizesSoldOut, type BookstoreSection } from '@spsm/shared';
import type { ShopProduct } from './shopData';
import { Cover } from './Cover';
import { PriceTag } from './PriceTag';
import { useLiveCatalog } from './useLiveCatalog';

/** How fast the page moves, in pixels a second. Slow enough to read a title. */
const SPEED = 45;
/** How long it rests at the top and at the bottom before moving on. */
const PAUSE_MS = 6000;
/** The fade that hides the jump from the bottom back to the top. */
const FADE_MS = 700;
/**
 * How often the page reloads itself, at the top of a cycle. The TV is left on
 * for days; reloading picks up new stock counts and any new deploy.
 */
const RELOAD_MS = 30 * 60 * 1000;

/**
 * Scrolls the window from the top to the bottom of the page, rests, fades back
 * to the top, and goes again, for as long as the page is open. The position is
 * kept as a fraction here rather than read back from `scrollY`, which rounds to
 * whole pixels and would stall at slow speeds.
 */
function useAutoScroll(fade: { current: HTMLElement | null }) {
  useEffect(() => {
    const loadedAt = Date.now();
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let position = 0;
    let last: number | null = null;

    const end = () => document.documentElement.scrollHeight - window.innerHeight;

    const tick = (now: number) => {
      if (last !== null) position += (SPEED * (now - last)) / 1000;
      last = now;
      if (position >= end()) {
        window.scrollTo(0, end());
        timer = setTimeout(backToTop, PAUSE_MS);
        return;
      }
      window.scrollTo(0, position);
      frame = requestAnimationFrame(tick);
    };

    const start = () => {
      position = window.scrollY;
      last = null;
      frame = requestAnimationFrame(tick);
    };

    const backToTop = () => {
      if (Date.now() - loadedAt > RELOAD_MS) {
        window.location.reload();
        return;
      }
      fade.current?.classList.add('is-fading');
      timer = setTimeout(() => {
        window.scrollTo(0, 0);
        fade.current?.classList.remove('is-fading');
        timer = setTimeout(start, PAUSE_MS);
      }, FADE_MS);
    };

    window.scrollTo(0, 0);
    timer = setTimeout(start, PAUSE_MS);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [fade]);
}

/** Nothing left to sell: no stock, or for clothing, no size with any. */
function soldOutOf(product: ShopProduct): boolean {
  return product.sizes ? sizesSoldOut(product.sizes) : product.stockCount === 0;
}

/**
 * Everything the bookstore carries, on one page, sold out included. Made for
 * the TV in the bookstore: the site's header and footer are hidden here, and
 * the page scrolls through the whole catalog on a loop (`useAutoScroll`).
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
  const root = useRef<HTMLDivElement | null>(null);
  useAutoScroll(root);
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
  return (
    <div className="showcase" ref={root}>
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
