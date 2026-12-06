import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineString } from 'firebase-functions/params';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  bookstoreVariationItems,
  registerSaleFromSquareOrder,
  returnedOrderIds,
  type RegisterSale,
} from '@spsm/shared';
import { readCatalog } from './catalogSync.js';
import { CAPS } from './rateLimit.js';
import {
  SQUARE_ACCESS_TOKEN,
  SQUARE_SANDBOX_ACCESS_TOKEN,
  squareClient,
  type SquareClient,
} from './square.js';
import { rewriteRegisterDays } from './stats.js';

/**
 * Reading bookstore sales rung up in Square back into the site.
 *
 * ---------------------------------------------------------------------------
 * Square is the record; this copies the bookstore's part of it into
 * `squareSales` so the metrics can count it. See payments/registerSales.ts for
 * what counts as a bookstore register sale and why they stay out of `orders`.
 *
 * Each run asks Square for the location's completed orders updated since the
 * last run, newest-updated last, and keeps those that are (a) not one of the
 * website's own orders, which are already counted, and (b) have a Bookstore
 * line. Every write is an overwrite of the same document from Square's current
 * copy, so a run that repeats ground, or is retried, changes nothing.
 *
 * The first run has nowhere to start from and reads the whole history; it saves
 * its place after every page, so if it runs out of time the next run carries
 * on rather than starting over.
 * ---------------------------------------------------------------------------
 */

const PARISH_TIME_ZONE = 'America/New_York';

/** The same category the catalog mirror reads; see catalogSync.ts. */
const SQUARE_CATEGORY = defineString('SQUARE_CATALOG_CATEGORY', { default: 'Bookstore' });

/** Where a run with no saved place starts: before the parish had Square at all. */
const BEGINNING = '2015-01-01T00:00:00.000Z';

/**
 * How far back each run starts behind where the last one finished.
 *
 * Square's search can lag a write by a little, and an order updated in the
 * last moments of one run's window must not fall between it and the next.
 * Re-reading an hour is cheap and every write is idempotent.
 */
const OVERLAP_MS = 60 * 60 * 1000;

function stateRef() {
  return getFirestore().collection(COLLECTIONS.squareSync).doc('registerSales');
}

interface SearchPage {
  orders: unknown[];
  cursor: string | null;
}

async function searchOrders(square: SquareClient, startAt: string, cursor: string | null): Promise<SearchPage> {
  const response = await fetch(`${square.host}/v2/orders/search`, {
    method: 'POST',
    headers: square.headers,
    body: JSON.stringify({
      location_ids: [square.locationId],
      limit: 500,
      ...(cursor ? { cursor } : {}),
      query: {
        filter: {
          state_filter: { states: ['COMPLETED'] },
          date_time_filter: { updated_at: { start_at: startAt } },
        },
        // Square requires the sort to be on the field the date filter uses.
        sort: { sort_field: 'UPDATED_AT', sort_order: 'ASC' },
      },
    }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    orders?: unknown[];
    cursor?: string;
    errors?: { code?: string; detail?: string }[];
  };
  if (!response.ok) {
    const detail = body.errors?.[0];
    throw new Error(`Square order search: HTTP ${response.status} ${detail?.code ?? ''} ${detail?.detail ?? ''}`);
  }
  return { orders: body.orders ?? [], cursor: body.cursor ?? null };
}

async function retrieveOrders(square: SquareClient, ids: readonly string[]): Promise<unknown[]> {
  const found: unknown[] = [];
  for (let index = 0; index < ids.length; index += 100) {
    const response = await fetch(`${square.host}/v2/orders/batch-retrieve`, {
      method: 'POST',
      headers: square.headers,
      body: JSON.stringify({ location_id: square.locationId, order_ids: ids.slice(index, index + 100) }),
    });
    const body = (await response.json().catch(() => ({}))) as { orders?: unknown[]; errors?: unknown[] };
    if (!response.ok) throw new Error(`Square order retrieve: HTTP ${response.status}`);
    found.push(...(body.orders ?? []));
  }
  return found;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Store the bookstore register sales among `orders`, and return the days whose
 * figures they touch.
 */
async function storeSales(orders: readonly unknown[], variations: ReadonlyMap<string, string>): Promise<Set<string>> {
  const db = getFirestore();
  const days = new Set<string>();
  const sales = orders
    .map((order) => registerSaleFromSquareOrder(order, variations, PARISH_TIME_ZONE))
    .filter((sale): sale is RegisterSale => sale !== null);
  if (sales.length === 0) return days;

  // The website's own orders are named by their Square order id; those are
  // counted from `orders` already, and counting them here would double them.
  const siteOrders = await db.getAll(...sales.map((sale) => db.collection(COLLECTIONS.orders).doc(sale.squareOrderId)));
  const online = new Set(siteOrders.filter((snap) => snap.exists).map((snap) => snap.id));

  for (let index = 0; index < sales.length; index += 400) {
    const batch = db.batch();
    for (const sale of sales.slice(index, index + 400)) {
      if (online.has(sale.squareOrderId)) continue;
      batch.set(db.collection(COLLECTIONS.squareSales).doc(sale.squareOrderId), {
        ...sale,
        closedAtTime: Timestamp.fromDate(new Date(sale.closedAt)),
        syncedAt: FieldValue.serverTimestamp(),
      });
      days.add(sale.day);
      for (const day of sale.refundDays) days.add(day);
    }
    await batch.commit();
  }
  return days;
}

/**
 * One read-back from Square. Exported for the stats refresh button, which runs
 * it before rebuilding so a sale rung up a minute ago shows.
 */
export async function syncRegisterSales(): Promise<{ read: number; days: number }> {
  const square = squareClient();
  if (!square) throw new Error('Square is not configured.');

  const catalog = await readCatalog(square);
  if (!catalog) throw new Error('Could not read the Square catalog.');
  const variations = bookstoreVariationItems(catalog, SQUARE_CATEGORY.value());
  if (variations.size === 0) {
    // No Bookstore category found means every order would be dropped as "not
    // the bookstore's" — and the saved place would move past them for good.
    throw new Error(`No items found in the Square category "${SQUARE_CATEGORY.value()}".`);
  }

  const state = await stateRef().get();
  const through = str(state.get('updatedThrough'));
  const startAt = through ? new Date(Date.parse(through) - OVERLAP_MS).toISOString() : BEGINNING;

  let cursor: string | null = null;
  let latest = through ?? BEGINNING;
  let read = 0;
  const touched = new Set<string>();

  do {
    const page: SearchPage = await searchOrders(square, startAt, cursor);
    cursor = page.cursor;
    read += page.orders.length;

    const returned = [...new Set(page.orders.flatMap(returnedOrderIds))];
    const originals = returned.length > 0 ? await retrieveOrders(square, returned) : [];
    for (const day of await storeSales([...page.orders, ...originals], variations)) touched.add(day);

    for (const order of page.orders) {
      const updated = str((order as Record<string, unknown>)['updated_at']);
      if (updated && updated > latest) latest = updated;
    }
    // Saved per page: a first run through years of orders that times out picks
    // up from here next hour instead of starting again.
    await stateRef().set({ updatedThrough: latest, lastRunAt: FieldValue.serverTimestamp() }, { merge: true });
  } while (cursor);

  if (touched.size > 0) await rewriteRegisterDays([...touched].sort());
  return { read, days: touched.size };
}

/**
 * Hourly, like the rollup, so the register and the website go stale together.
 */
export const syncSquareRegisterSales = onSchedule(
  {
    schedule: 'every 60 minutes',
    timeZone: PARISH_TIME_ZONE,
    secrets: [SQUARE_ACCESS_TOKEN, SQUARE_SANDBOX_ACCESS_TOKEN],
    timeoutSeconds: 540,
    maxInstances: CAPS.scheduled,
  },
  async () => {
    const result = await syncRegisterSales();
    console.info(`[register] read ${result.read} Square orders, rewrote ${result.days} days`);
  },
);
