import { describe, expect, it } from 'vitest';
import {
  bookstoreVariationItems,
  mergeStats,
  registerSaleFromSquareOrder,
  returnedOrderIds,
  rollupBookstore,
  rollupRegister,
} from '@spsm/shared';

/**
 * Bookstore sales rung up in Square itself, read back so the metrics agree
 * with Square's report. The parish's one location also sells festival food and
 * takes camp payments, so most of what matters here is what is *not* counted.
 */

const ZONE = 'America/New_York';

const catalog = [
  { type: 'CATEGORY', id: 'cat-books', category_data: { name: 'Bookstore' } },
  { type: 'CATEGORY', id: 'cat-icons', category_data: { name: 'Icons', parent_category: { id: 'cat-books' } } },
  { type: 'CATEGORY', id: 'cat-food', category_data: { name: 'Festival Food' } },
  {
    type: 'ITEM',
    id: 'item-psalter',
    item_data: { name: 'Psalter', categories: [{ id: 'cat-books' }], variations: [{ id: 'var-psalter' }] },
  },
  {
    type: 'ITEM',
    id: 'item-icon',
    item_data: {
      name: 'Icon',
      categories: [{ id: 'cat-icons' }],
      is_archived: true,
      variations: [{ id: 'var-icon-s' }, { id: 'var-icon-l' }],
    },
  },
  {
    type: 'ITEM',
    id: 'item-koshari',
    item_data: { name: 'Koshari', categories: [{ id: 'cat-food' }], variations: [{ id: 'var-koshari' }] },
  },
];

const variations = bookstoreVariationItems(catalog, 'Bookstore');

function squareOrder(over: Record<string, unknown> = {}) {
  return {
    id: 'sq-1',
    state: 'COMPLETED',
    closed_at: '2026-11-02T03:30:00Z', // 22:30 on 1 Nov in New York
    total_money: { amount: 2120 },
    line_items: [
      {
        catalog_object_id: 'var-psalter',
        name: 'Psalter',
        variation_name: 'Regular',
        quantity: '2',
        total_money: { amount: 2120 },
        total_tax_money: { amount: 120 },
      },
    ],
    source: { name: 'Square Point of Sale' },
    ...over,
  };
}

describe('bookstoreVariationItems', () => {
  it('maps every variation under the Bookstore tree, archived items included', () => {
    expect([...variations.entries()].sort()).toEqual([
      ['var-icon-l', 'item-icon'],
      ['var-icon-s', 'item-icon'],
      ['var-psalter', 'item-psalter'],
    ]);
  });

  it('finds nothing when the category is missing, rather than everything', () => {
    expect(bookstoreVariationItems(catalog, 'Gift Shop').size).toBe(0);
  });
});

describe('registerSaleFromSquareOrder', () => {
  it('reads a bookstore sale, dated in the parish zone', () => {
    const sale = registerSaleFromSquareOrder(squareOrder(), variations, ZONE);
    expect(sale).toMatchObject({
      squareOrderId: 'sq-1',
      day: '2026-11-01',
      totalCents: 2120,
      taxCents: 120,
      lines: [{ variationId: 'var-psalter', itemId: 'item-psalter', name: 'Psalter', quantity: 2, totalCents: 2120 }],
      refunds: [],
      source: 'Square Point of Sale',
    });
  });

  it('ignores festival food, camp payments and anything not completed', () => {
    const food = squareOrder({
      line_items: [{ catalog_object_id: 'var-koshari', quantity: '1', total_money: { amount: 900 } }],
    });
    const custom = squareOrder({ line_items: [{ name: 'Custom Amount', quantity: '1', total_money: { amount: 5000 } }] });
    expect(registerSaleFromSquareOrder(food, variations, ZONE)).toBeNull();
    expect(registerSaleFromSquareOrder(custom, variations, ZONE)).toBeNull();
    expect(registerSaleFromSquareOrder(squareOrder({ state: 'OPEN' }), variations, ZONE)).toBeNull();
  });

  it('counts only the bookstore lines of a mixed ticket, and its share of a refund', () => {
    const sale = registerSaleFromSquareOrder(
      squareOrder({
        total_money: { amount: 3000 },
        line_items: [
          { catalog_object_id: 'var-psalter', name: 'Psalter', quantity: '1', total_money: { amount: 2000 }, total_tax_money: { amount: 100 } },
          { catalog_object_id: 'var-koshari', name: 'Koshari', quantity: '1', total_money: { amount: 1000 } },
        ],
        refunds: [
          { id: 'rf-1', status: 'APPROVED', amount_money: { amount: 3000 }, created_at: '2026-11-05T15:00:00Z' },
          { id: 'rf-2', status: 'PENDING', amount_money: { amount: 3000 }, created_at: '2026-11-05T15:00:00Z' },
        ],
      }),
      variations,
      ZONE,
    );
    expect(sale?.totalCents).toBe(2000);
    expect(sale?.refunds).toEqual([
      { id: 'rf-1', cents: 2000, taxCents: 100, at: '2026-11-05T15:00:00.000Z', day: '2026-11-05' },
    ]);
    expect(sale?.refundDays).toEqual(['2026-11-05']);
  });

  it('leaves a return order to the order it returns', () => {
    const ret = squareOrder({ id: 'sq-ret', returns: [{ source_order_id: 'sq-1' }] });
    expect(registerSaleFromSquareOrder(ret, variations, ZONE)).toBeNull();
    expect(returnedOrderIds(ret)).toEqual(['sq-1']);
  });
});

describe('rollupRegister', () => {
  it('sums the day’s sales and the refunds made on it, crediting shop products', () => {
    const sale = registerSaleFromSquareOrder(squareOrder(), variations, ZONE)!;
    const register = rollupRegister([sale], [{ cents: 500, taxCents: 28 }], (item) =>
      item === 'item-psalter' ? 'psalter' : null,
    );
    expect(register).toEqual({
      orders: 1,
      revenue: 2120,
      taxCents: 120,
      unitsSold: 2,
      refunds: 1,
      refunded: 500,
      refundedTaxCents: 28,
      products: { psalter: { unitsSold: 2, revenue: 2120 } },
    });
  });

  it('adds up into a month, including days with nothing but register sales', () => {
    const sale = registerSaleFromSquareOrder(squareOrder(), variations, ZONE)!;
    const register = rollupRegister([sale], [], () => 'psalter');
    const websiteDay = rollupBookstore({ period: 'day', key: '2026-11-01', events: [], orders: [] });
    const registerOnlyDay = { period: 'day', key: '2026-11-02', register } as unknown as typeof websiteDay;
    const month = mergeStats('month', '2026-11', [{ ...websiteDay, register }, registerOnlyDay]);
    expect(month.register).toMatchObject({ orders: 2, revenue: 4240, products: { psalter: { unitsSold: 4 } } });
    expect(month.totals.orders).toBe(0);
  });

  it('leaves a month with no register sales without a register block', () => {
    const day = rollupBookstore({ period: 'day', key: '2026-11-01', events: [], orders: [] });
    expect(mergeStats('month', '2026-11', [day]).register).toBeUndefined();
  });
});
