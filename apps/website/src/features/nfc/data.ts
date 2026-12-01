import { collection, documentId, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import {
  COLLECTIONS,
  PARISH_TIME_ZONE,
  dayKey,
  nfcPeriodDocIds,
  nfcPreviousPeriodDocIds,
  sumNfcRevenue,
  sumNfcStats,
  type NfcSlug,
  type NfcSlugCounts,
  type NfcSlugRevenue,
} from '@spsm/shared';
import { db } from '@/lib/firebase';

/**
 * Reading the NFC tag statistics for a period.
 *
 * ---------------------------------------------------------------------------
 * One query per collection, over a range of document ids — `day-2026-10-23`
 * to `day-2026-11-21`, or `month-…` for a year — rather than a `get` per day.
 * A range on the document id needs no composite index, and the rules on both
 * collections are a plain grant with no condition on the document, so a
 * `list` is allowed without the query having to prove anything.
 *
 * The money is a second query against a second collection, asked only when the
 * reader holds Finance as well, because `firestore.rules` refuses it otherwise
 * and a refused read is a red line in the console for no reason. See
 * packages/shared/src/analytics/nfc.ts for why it is separate at all.
 * ---------------------------------------------------------------------------
 */

export const NFC_RANGES = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
  { days: 365, label: 'Last 12 months' },
] as const;

export interface NfcReading {
  bySlug: Record<NfcSlug, NfcSlugCounts>;
  /** Total taps per document in the period, oldest first — days, or months past ninety days. */
  series: { id: string; scans: number }[];
  /** Null when the reader does not hold Finance. */
  revenue: Record<NfcSlug, NfcSlugRevenue> | null;
  /**
   * The same figures for the period just before, to compare against.
   *
   * `counted` is false when counting began after that period started, so the
   * screen says nothing rather than comparing against a half-empty period.
   */
  previous: {
    counted: boolean;
    bySlug: Record<NfcSlug, NfcSlugCounts>;
    revenue: Record<NfcSlug, NfcSlugRevenue> | null;
  };
}

async function readRange(collectionName: string, ids: string[]): Promise<Map<string, unknown>> {
  const first = ids[0];
  const last = ids[ids.length - 1];
  const found = new Map<string, unknown>();
  if (!first || !last) return found;
  const snapshot = await getDocs(
    query(
      collection(db(), collectionName),
      where(documentId(), '>=', first),
      where(documentId(), '<=', last),
    ),
  );
  snapshot.forEach((doc) => found.set(doc.id, doc.data()));
  return found;
}

/**
 * The first day anything was counted, as `YYYY-MM-DD`, or null.
 *
 * A day's document exists only if somebody tapped that day, so an empty
 * stretch cannot tell "quiet" from "not counting yet"; the earliest document
 * can. Day ids sort before month ids, and by date among themselves.
 */
async function firstCountedDay(): Promise<string | null> {
  const snapshot = await getDocs(
    query(
      collection(db(), COLLECTIONS.nfcStats),
      where(documentId(), '>=', 'day-'),
      where(documentId(), '<', 'day.'),
      orderBy(documentId()),
      limit(1),
    ),
  );
  return snapshot.docs[0]?.id.slice('day-'.length) ?? null;
}

/** The first calendar day a period document covers. */
function startDay(id: string): string {
  const key = id.slice(id.indexOf('-') + 1);
  return key.length === 7 ? `${key}-01` : key;
}

export async function readNfcPeriod(days: number, withRevenue: boolean): Promise<NfcReading> {
  const today = dayKey(new Date(), PARISH_TIME_ZONE);
  const ids = nfcPeriodDocIds(today, days);
  const before = nfcPreviousPeriodDocIds(today, days);
  // The previous period ends where this one begins, so one range covers both.
  const span = [...before, ...ids];
  const [stats, money, firstDay] = await Promise.all([
    readRange(COLLECTIONS.nfcStats, span),
    withRevenue ? readRange(COLLECTIONS.nfcRevenue, span) : Promise.resolve(null),
    firstCountedDay(),
  ]);
  const pick = (found: Map<string, unknown>, wanted: string[]) =>
    wanted.filter((id) => found.has(id)).map((id) => found.get(id));
  const series = ids.map((id) => {
    const one = sumNfcStats(stats.has(id) ? [stats.get(id)] : []);
    return { id, scans: Object.values(one).reduce((total, counts) => total + counts.scans, 0) };
  });
  return {
    bySlug: sumNfcStats(pick(stats, ids)),
    series,
    revenue: money ? sumNfcRevenue(pick(money, ids)) : null,
    previous: {
      counted: Boolean(firstDay && before[0] && firstDay <= startDay(before[0])),
      bySlug: sumNfcStats(pick(stats, before)),
      revenue: money ? sumNfcRevenue(pick(money, before)) : null,
    },
  };
}
