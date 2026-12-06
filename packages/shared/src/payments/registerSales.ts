/**
 * Bookstore sales rung up in Square itself — at the register, on the Square
 * app, from the Dashboard — rather than through the website.
 *
 * ---------------------------------------------------------------------------
 * The website's own orders are only part of what the bookstore sells. A book
 * handed over at the table after Liturgy and rung up on the Square app never
 * touches the site: there is no checkout, no `orders` document, and the
 * webhook that sees its payment finds nothing to attach it to. So until these
 * were read back from Square, the metrics counted only online and cash-recorded
 * sales while Square's own report counted everything, and the two never
 * agreed.
 *
 * They are kept apart from `orders` on purpose. An order is something staff
 * have to set aside, hand over or post; a register sale was finished the
 * moment it was rung up, and putting it in that queue would fill it with
 * rows nobody can act on. They meet only in the metrics.
 *
 * Only bookstore lines count. The parish has one Square location, and it also
 * takes the Coptic Festival food sales and the camp and form payments — so a
 * Square order is a bookstore sale only for its lines whose variation is in
 * the Bookstore category (`bookstoreVariationItems`), and an order with none is
 * not one at all.
 * ---------------------------------------------------------------------------
 *
 * Pure, like the rest of the money arithmetic: no Firestore, no clock, no
 * network, so a figure a treasurer will reconcile can be checked in a test.
 */
import { dayKey } from '../timezones.js';

/** One bookstore line of a register sale. */
export interface RegisterSaleLine {
  variationId: string;
  /** The Square item the variation belongs to — what a product's `squareCatalogObjectId` holds. */
  itemId: string;
  name: string;
  quantity: number;
  /** What the line came to, discounts taken off and tax on. */
  totalCents: number;
}

/** A refund against a register sale, the bookstore's part of it. */
export interface RegisterRefund {
  id: string;
  cents: number;
  taxCents: number;
  /** ISO. When Square took the money back. */
  at: string;
  /** `YYYY-MM-DD` in the parish's zone — the day it counts on, as in Square's reports. */
  day: string;
}

/** A register sale as stored in `squareSales/{squareOrderId}`. */
export interface RegisterSale {
  squareOrderId: string;
  /** ISO. When the sale was completed — the time Square's reports date it by. */
  closedAt: string;
  /** `YYYY-MM-DD` in the parish's zone, from `closedAt`. */
  day: string;
  /** The bookstore lines' total, tax included. */
  totalCents: number;
  /** The tax part of `totalCents`. */
  taxCents: number;
  lines: RegisterSaleLine[];
  refunds: RegisterRefund[];
  /** The days in `refunds`, for an `array-contains` query. */
  refundDays: string[];
  /** Square's name for where it was rung up — "Point of Sale", and so on. */
  source: string | null;
}

/**
 * A completed Square order as a bookstore register sale, or null when it is
 * not one.
 *
 * Null for an order that is not completed, for a return order (its refund is
 * read off the order it returns), and for an order with no bookstore line.
 *
 * Mixed orders — a book and a plate of festival food on one ticket — count only
 * the book. A refund on one is shared out in proportion: Square refunds an
 * amount, not lines, so the bookstore's part of it is the bookstore's part of
 * the order. On an order that is all books, which is nearly all of them, that
 * is exactly the refund.
 */
export function registerSaleFromSquareOrder(
  order: unknown,
  variations: ReadonlyMap<string, string>,
  timeZone: string,
): RegisterSale | null {
  const record = asRecord(order);
  const id = str(record?.['id']);
  if (!record || !id) return null;
  if (record['state'] !== 'COMPLETED') return null;
  if (Array.isArray(record['returns']) && record['returns'].length > 0) return null;

  const closedAt = isoTime(record['closed_at']) ?? isoTime(record['created_at']);
  if (!closedAt) return null;

  const lines: RegisterSaleLine[] = [];
  let totalCents = 0;
  let taxCents = 0;
  for (const raw of arrayOf(record['line_items'])) {
    const line = asRecord(raw);
    const variationId = str(line?.['catalog_object_id']);
    const itemId = variationId ? variations.get(variationId) : undefined;
    if (!line || !variationId || !itemId) continue;
    const lineTotal = cents(line['total_money']);
    lines.push({
      variationId,
      itemId,
      name: [str(line['name']), str(line['variation_name'])]
        .filter((part) => part && part !== 'Regular')
        .join(' — '),
      quantity: Number(str(line['quantity']) ?? 0) || 0,
      totalCents: lineTotal,
    });
    totalCents += lineTotal;
    taxCents += cents(line['total_tax_money']);
  }
  if (lines.length === 0) return null;

  const orderTotal = cents(record['total_money']);
  const share = orderTotal > 0 ? Math.min(1, totalCents / orderTotal) : 1;

  const refunds: RegisterRefund[] = [];
  for (const raw of arrayOf(record['refunds'])) {
    const refund = asRecord(raw);
    const refundId = str(refund?.['id']);
    // APPROVED is how an order's refund says the money went back; COMPLETED
    // is the Refunds API's word for it. Pending, rejected and failed refunds
    // returned nothing.
    const status = str(refund?.['status']);
    if (!refund || !refundId || (status !== 'APPROVED' && status !== 'COMPLETED')) continue;
    const at = isoTime(refund['updated_at']) ?? isoTime(refund['created_at']);
    if (!at) continue;
    const refundCents = Math.min(totalCents, Math.round(cents(refund['amount_money']) * share));
    if (refundCents <= 0) continue;
    refunds.push({
      id: refundId,
      cents: refundCents,
      taxCents: totalCents > 0 ? Math.round((refundCents * taxCents) / totalCents) : 0,
      at,
      day: dayKey(new Date(at), timeZone),
    });
  }

  return {
    squareOrderId: id,
    closedAt,
    day: dayKey(new Date(closedAt), timeZone),
    totalCents,
    taxCents,
    lines,
    refunds,
    refundDays: [...new Set(refunds.map((refund) => refund.day))],
    source: str(asRecord(record['source'])?.['name']),
  };
}

/**
 * The orders a return order gives money back on.
 *
 * Square books a refund as a separate *return* order, and whether the original
 * order's own `updated_at` moves when that happens is not something to bet a
 * refund on. So the sync reads the originals again whenever it meets one of
 * these, and picks the refund up from them.
 */
export function returnedOrderIds(order: unknown): string[] {
  const ids = new Set<string>();
  for (const raw of arrayOf(asRecord(order)?.['returns'])) {
    const source = str(asRecord(raw)?.['source_order_id']);
    if (source) ids.add(source);
  }
  return [...ids];
}

function cents(money: unknown): number {
  const amount = asRecord(money)?.['amount'];
  const value = typeof amount === 'string' ? Number(amount) : amount;
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0;
}

function isoTime(value: unknown): string | null {
  const text = str(value);
  if (!text || Number.isNaN(Date.parse(text))) return null;
  return new Date(text).toISOString();
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
