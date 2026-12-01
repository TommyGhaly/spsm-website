'use client';

import { useCallback, useEffect, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import {
  NFC_ACTION_LABELS,
  NFC_FUNNELS,
  NFC_PATHS,
  NFC_PATH_LABELS,
  NFC_PLATFORMS,
  NFC_PLATFORM_LABELS,
  NFC_SLUGS,
  NFC_SLUG_LABELS,
  nfcPercent,
  summarizeNfcStats,
  type NfcAction,
  type NfcSlug,
  type NfcSlugCounts,
  type NfcSlugRevenue,
} from '@spsm/shared';
import { PageBody } from '@/components/PageBody';
import { PageHeader } from '@/components/PageHeader';
import { getServerSnapshot, getSnapshot, signIn, subscribe } from '@/lib/authStore';
import { useScreenGrants } from '@/lib/screenGrants';
import { money } from '@/features/bookstore/money';
import { NFC_RANGES, comparisonId, figuresFor, scansIn, wasCounting, type NfcReading } from './data';

/**
 * /admin/nfc — how the church's NFC tags are used.
 *
 * ---------------------------------------------------------------------------
 * The website's copy of the NFC page in the app, and the two read the same
 * documents through the same shared arithmetic (`sumNfcStats`,
 * `summarizeNfcStats`), so they cannot disagree about a number.
 *
 * ## Who sees what
 *
 * The `nfc` grant opens the counts. The money those taps led to is drawn only
 * for somebody who also holds Finance, because that is what `firestore.rules`
 * serves — and, as on the finance screen, the page does not mention a section
 * the reader was not given. A volunteer looking after the tags sees taps and
 * steps and nothing that says there is a revenue band they are missing.
 *
 * ## What the numbers are
 *
 * Taps, not people: a visit is minted per tap and kept nowhere (see
 * packages/shared/src/analytics/nfc.ts). The steps under each tag are visits
 * that reached them, so a percentage is "of the people who tapped, how many
 * went on to…". Money is what Square charged, before any refund.
 * ---------------------------------------------------------------------------
 */
export function NfcScreen() {
  const auth = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const { ready, canAdmin } = useScreenGrants();

  if (auth.kind === 'restoring' || auth.kind === 'signing-in' || !ready) {
    return (
      <Shell>
        <p className="note">Loading…</p>
      </Shell>
    );
  }

  if (auth.kind !== 'signed-in') {
    return (
      <Shell>
        <div className="notice">
          <h2>Sign in first</h2>
          <p>These are the church&rsquo;s figures about its NFC tags.</p>
          <p>
            <button type="button" className="button" onClick={() => void signIn()}>
              Sign in with Microsoft
            </button>
          </p>
        </div>
      </Shell>
    );
  }

  if (!canAdmin('nfc')) {
    return (
      <Shell>
        <div className="notice">
          <h2>This one is not yours</h2>
          <p>
            The NFC tag statistics are shown to whoever looks after the tags. If that should be
            you, ask an administrator to give you the NFC tag statistics area.
          </p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <NfcBody withRevenue={canAdmin('finance')} />
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      <PageHeader title="NFC tags" />
      <PageBody>
        <section className="band">
          <div className="wrap">
            <h1 className="fin__title">NFC tags</h1>
            {children}
          </div>
        </section>
      </PageBody>
    </>
  );
}

type Load = { kind: 'loading' } | { kind: 'ready'; reading: NfcReading } | { kind: 'failed'; message: string };

function NfcBody({ withRevenue }: { withRevenue: boolean }) {
  const [days, setDays] = useState<number>(30);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });

  const read = useCallback(async () => {
    setLoad({ kind: 'loading' });
    try {
      const { readNfcPeriod } = await import('./data');
      setLoad({ kind: 'ready', reading: await readNfcPeriod(days, withRevenue) });
    } catch (error) {
      console.error('[nfc] could not read the statistics', error);
      setLoad({ kind: 'failed', message: 'The figures could not be read. Check your connection and try again.' });
    }
  }, [days, withRevenue]);

  useEffect(() => {
    void read();
  }, [read]);

  const range = NFC_RANGES.find((option) => option.days === days) ?? NFC_RANGES[1];

  return (
    <div className="fin nfc">
      <div className="nfc__top">
        <div className="nfc__tabs" role="radiogroup" aria-label="Period">
          {NFC_RANGES.map((option) => (
            <button
              key={option.days}
              type="button"
              role="radio"
              aria-checked={option.days === days}
              className="nfc__tab"
              onClick={() => setDays(option.days)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <button type="button" className="nfc__link" onClick={() => void read()} disabled={load.kind === 'loading'}>
          {load.kind === 'loading' ? 'Reading…' : 'Refresh'}
        </button>
      </div>

      {load.kind === 'loading' && <p className="fin__empty">Reading the figures…</p>}
      {load.kind === 'failed' && (
        <p className="fin__error" role="alert">
          {load.message}
        </p>
      )}
      {load.kind === 'ready' && (
        // Keyed on the period, so a picked day does not survive a change of period.
        <Report key={load.reading.ids[0]} reading={load.reading} rangeLabel={range.label} />
      )}
    </div>
  );
}

/**
 * The report. The chart is the way in: it always shows the whole period, and
 * picking a bar narrows everything under it to that one day (or month), with
 * that day compared against the same weekday a week before.
 */
function Report({ reading, rangeLabel }: { reading: NfcReading; rangeLabel: string }) {
  const [picked, setPicked] = useState<string | null>(null);
  const byMonth = reading.ids[0]?.startsWith('month-') ?? false;
  const unit = byMonth ? 'month' : 'day';

  const scope = picked ? [picked] : reading.ids;
  const against = picked ? [comparisonId(picked)] : reading.before;
  const compared = wasCounting(reading, against);
  const now = figuresFor(reading, scope);
  const was = figuresFor(reading, against);
  const summary = summarizeNfcStats(now.bySlug);
  const before = summarizeNfcStats(was.bySlug);

  const period = rangeLabel.toLowerCase();
  const againstLabel = picked
    ? byMonth
      ? 'the month before'
      : `the ${weekday(picked)} before`
    : period.replace(/^last /, 'the previous ');

  const series = reading.ids.map((id) => ({ id, scans: scansIn(reading, id) }));
  const at = picked ? reading.ids.indexOf(picked) : -1;

  const engaged = engagedOf(now.bySlug);
  const engagedBefore = engagedOf(was.bySlug);
  const cents = now.revenue ? centsOf(now.revenue) : null;
  const centsBefore = was.revenue ? centsOf(was.revenue) : 0;
  const untapped = NFC_SLUGS.filter((slug) => now.bySlug[slug].scans === 0);

  return (
    <>
      <section className="nfc__section">
        <Chart series={series} picked={picked} onPick={setPicked} unit={unit} />
      </section>

      <section className="nfc__section">
        <div className="nfc__scope">
          <h2 className="nfc__h2">{picked ? longLabel(picked) : rangeLabel}</h2>
          {picked && (
            <div className="nfc__scopeNav">
              <button
                type="button"
                className="nfc__link"
                onClick={() => setPicked(reading.ids[at - 1] ?? picked)}
                disabled={at <= 0}
              >
                ← Earlier
              </button>
              <button
                type="button"
                className="nfc__link"
                onClick={() => setPicked(reading.ids[at + 1] ?? picked)}
                disabled={at >= reading.ids.length - 1}
              >
                Later →
              </button>
              <button type="button" className="nfc__link" onClick={() => setPicked(null)}>
                Back to {period}
              </button>
            </div>
          )}
        </div>

        {summary.scans === 0 ? (
          <p className="fin__empty">
            No tags were tapped {picked ? `on ${longLabel(picked)}` : `in the ${period}`}.
            {compared && before.scans > 0 && ` There were ${count(before.scans)} in ${againstLabel}.`}
          </p>
        ) : (
          <>
            <dl className="nfc__figures">
              <Figure
                label="Taps"
                value={count(summary.scans)}
                was={compared ? wasCount(summary.scans, before.scans, count) : null}
              />
              <Figure
                label="Went on to do something"
                value={share(engaged, summary.scans) ?? '0%'}
                detail={`${count(engaged)} of ${count(summary.scans)}`}
                was={compared ? wasRate(engaged, summary.scans, engagedBefore, before.scans) : null}
              />
              {cents !== null && (
                <Figure
                  label="Paid after a tap"
                  value={money(cents)}
                  was={compared ? wasCount(cents, centsBefore, money) : null}
                />
              )}
            </dl>
            <p className="nfc__note">
              {compared
                ? `“Was” is ${againstLabel}.`
                : `Nothing to compare with: counting started on ${longLabel(`day-${reading.firstDay ?? ''}`)}.`}
            </p>

            <div className="nfc__pair">
              <Breakdown
                title="Opened in"
                rows={NFC_PATHS.map((path) => [NFC_PATH_LABELS[path], summary.path[path]])}
                total={summary.scans}
              />
              <Breakdown
                title="Phone"
                rows={NFC_PLATFORMS.map((platform) => [NFC_PLATFORM_LABELS[platform], summary.platform[platform]])}
                total={summary.scans}
              />
            </div>
          </>
        )}
      </section>

      {summary.scans > 0 && (
        <section className="nfc__section">
          <h2 className="nfc__h2">By tag</h2>
          <ul className="nfc__tags">
            {summary.ranked.map(({ slug, counts }) => (
              <TagRow
                key={slug}
                slug={slug}
                counts={counts}
                wasScans={compared ? was.bySlug[slug].scans : null}
                revenue={now.revenue ? now.revenue[slug] : null}
              />
            ))}
          </ul>
          {untapped.length > 0 && (
            <p className="nfc__note">Not tapped: {untapped.map((slug) => NFC_SLUG_LABELS[slug]).join(', ')}.</p>
          )}
        </section>
      )}

      {now.revenue && cents !== null && cents > 0 && <Money revenue={now.revenue} />}

      <section className="nfc__section nfc__fine">
        <p>
          A tap is one phone tapping one tag. Each step after it counts once per tap, however many
          times it happened. Sending a form and paying are recorded by the church’s server, not the
          phone. Gifts go through Tithe.ly, so the Give tag can only show that Tithe.ly was opened.
        </p>
        {now.revenue && (
          <p>
            Money is what Square charged, tax and postage included, before refunds. Refunds are on the
            Finance page.
          </p>
        )}
      </section>
    </>
  );
}

/**
 * Taps over the period, one bar per day or month. Pointing at a bar shows its
 * count; clicking it picks it. One tab stop for the whole chart, with the
 * arrow keys moving the pick, because ninety bars would be ninety tabs.
 */
function Chart({
  series,
  picked,
  onPick,
  unit,
}: {
  series: { id: string; scans: number }[];
  picked: string | null;
  onPick: (id: string | null) => void;
  unit: 'day' | 'month';
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const peak = Math.max(0, ...series.map((point) => point.scans));
  const scale = Math.max(1, peak);
  const total = series.reduce((sum, point) => sum + point.scans, 0);
  const shownId = hovered ?? picked;
  const shown = shownId ? series.find((point) => point.id === shownId) : null;
  const middle = series[Math.floor((series.length - 1) / 2)];
  const last = series[series.length - 1];

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const end = series.length - 1;
    const index = picked ? series.findIndex((point) => point.id === picked) : end + 1;
    const next =
      event.key === 'ArrowLeft' ? Math.max(0, index - 1)
      : event.key === 'ArrowRight' ? Math.min(end, index + 1)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? end
      : null;
    if (event.key === 'Escape') {
      onPick(null);
      return;
    }
    if (next === null) return;
    event.preventDefault();
    onPick(series[next]?.id ?? null);
  }

  return (
    <div className="nfc__chart">
      <p className="nfc__readout" aria-live="polite">
        {shown ? (
          <>
            <b>{longLabel(shown.id)}</b>: {count(shown.scans)} {plural(shown.scans, 'tap')}
          </>
        ) : (
          <>
            {count(total)} {plural(total, 'tap')}. Click a {unit} to look at it on its own.
          </>
        )}
      </p>
      <div className="nfc__plot">
        <span className="nfc__max" aria-hidden="true">
          {count(peak)}
        </span>
        <div
          className="nfc__bars"
          role="group"
          aria-label={`Taps by ${unit}. Arrow keys pick a ${unit}, Escape goes back to the whole period.`}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onMouseLeave={() => setHovered(null)}
        >
          {series.map((point) => (
            <span
              key={point.id}
              className="nfc__bar"
              data-picked={point.id === picked || undefined}
              data-dimmed={(picked !== null && point.id !== picked) || undefined}
              onPointerEnter={() => setHovered(point.id)}
              onClick={() => onPick(point.id === picked ? null : point.id)}
            >
              <span style={{ height: `${point.scans > 0 ? Math.max(3, (point.scans / scale) * 100) : 0}%` }} />
            </span>
          ))}
        </div>
      </div>
      <div className="nfc__axis" aria-hidden="true">
        <span>{series[0] ? shortLabel(series[0].id) : ''}</span>
        {series.length > 2 && middle && <span>{shortLabel(middle.id)}</span>}
        <span>{series.length > 1 && last ? shortLabel(last.id) : ''}</span>
      </div>
    </div>
  );
}

function Figure({ label, value, detail, was }: { label: string; value: string; detail?: string; was: string | null }) {
  return (
    <div className="nfc__figure">
      <dt>{label}</dt>
      <dd>
        <span className="nfc__value">{value}</span>
        {detail && <span className="nfc__detail">{detail}</span>}
        {was && <span className="nfc__detail">{was}</span>}
      </dd>
    </div>
  );
}

/** A small two-column table: what, how many, and the share. */
function Breakdown({ title, rows, total }: { title: string; rows: [string, number][]; total: number }) {
  return (
    <table className="nfc__table">
      <caption>{title}</caption>
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{count(value)}</td>
            <td className="nfc__share">{share(value, total) ?? '0%'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The share of taps that reached a step. "Went to get the app" is out of the
 * taps that did not open in the app, since somebody already in the app has
 * nothing to get; counting them in made every app-heavy tag look like a flop.
 */
function stepBase(action: NfcAction, counts: NfcSlugCounts): number {
  return action === 'getApp' ? counts.scans - counts.path.app : counts.scans;
}

function TagRow({
  slug,
  counts,
  wasScans,
  revenue,
}: {
  slug: NfcSlug;
  counts: NfcSlugCounts;
  wasScans: number | null;
  revenue: NfcSlugRevenue | null;
}) {
  const opened = NFC_PATHS.filter((path) => counts.path[path] > 0)
    .map((path) => `${NFC_PATH_LABELS[path]} ${count(counts.path[path])}`)
    .join(', ');
  const phones = NFC_PLATFORMS.filter((platform) => counts.platform[platform] > 0)
    .map((platform) => `${NFC_PLATFORM_LABELS[platform]} ${count(counts.platform[platform])}`)
    .join(', ');

  return (
    <li className="nfc__tag">
      <div className="nfc__tagHead">
        <h3>{NFC_SLUG_LABELS[slug]}</h3>
        <p>
          <b>{count(counts.scans)}</b> {plural(counts.scans, 'tap')}
          {wasScans !== null && <span className="nfc__detail"> {wasCount(counts.scans, wasScans, count)}</span>}
        </p>
      </div>
      <table className="nfc__steps">
        <tbody>
          {NFC_FUNNELS[slug].map((action) => {
            const base = stepBase(action, counts);
            return (
              <tr key={action}>
                <th scope="row">{NFC_ACTION_LABELS[action]}</th>
                <td>{count(counts.actions[action])}</td>
                <td className="nfc__share">
                  {base > 0 ? `${nfcPercent(counts.actions[action], base)}%` : '–'}
                  {action === 'getApp' && counts.path.app > 0 && (
                    <span className="nfc__detail"> of {count(base)} without it</span>
                  )}
                </td>
              </tr>
            );
          })}
          {revenue && revenue.cents > 0 && (
            <tr>
              <th scope="row">
                {count(revenue.count)} {plural(revenue.count, 'payment')}
              </th>
              <td colSpan={2}>{money(revenue.cents)}</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="nfc__detail">
        {opened}. {phones}.
      </p>
    </li>
  );
}

function Money({ revenue }: { revenue: Record<NfcSlug, NfcSlugRevenue> }) {
  const slices = NFC_SLUGS.map((slug) => revenue[slug]);
  const sum = (pick: (row: NfcSlugRevenue) => number) => slices.reduce((total, row) => total + pick(row), 0);
  return (
    <section className="nfc__section">
      <h2 className="nfc__h2">Money</h2>
      <p className="nfc__lede">
        Bookstore orders and paid forms that started with a tap, credited to the tag that was tapped.
      </p>
      <div className="nfc__pair">
        <table className="nfc__table">
          <caption>Paid for</caption>
          <tbody>
            <tr>
              <th scope="row">Bookstore</th>
              <td>{money(sum((row) => row.source.bookstore.cents))}</td>
              <td className="nfc__share">{count(sum((row) => row.source.bookstore.count))}</td>
            </tr>
            <tr>
              <th scope="row">Forms</th>
              <td>{money(sum((row) => row.source.forms.cents))}</td>
              <td className="nfc__share">{count(sum((row) => row.source.forms.count))}</td>
            </tr>
          </tbody>
        </table>
        <table className="nfc__table">
          <caption>After a tap that opened in</caption>
          <tbody>
            {NFC_PATHS.map((path) => (
              <tr key={path}>
                <th scope="row">{NFC_PATH_LABELS[path]}</th>
                <td>{money(sum((row) => row.path[path]))}</td>
                <td />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** "was 308 (+18%)". */
function wasCount(now: number, before: number, format: (value: number) => string): string {
  if (before === 0) return 'was none';
  const percent = Math.round(((now - before) / before) * 100);
  if (percent === 0) return `was ${format(before)}, no change`;
  return `was ${format(before)} (${percent > 0 ? '+' : '−'}${Math.abs(percent)}%)`;
}

/** A rate, compared in points: "was 32% (+5 pts)". */
function wasRate(part: number, whole: number, partBefore: number, wholeBefore: number): string | null {
  const now = nfcPercent(part, whole);
  const then = nfcPercent(partBefore, wholeBefore);
  if (now === null || then === null) return null;
  const points = now - then;
  if (points === 0) return `was ${then}%, no change`;
  return `was ${then}% (${points > 0 ? '+' : '−'}${Math.abs(points)} ${Math.abs(points) === 1 ? 'pt' : 'pts'})`;
}

/** Visits that reached the first step drawn under their own tag. */
function engagedOf(bySlug: Record<NfcSlug, NfcSlugCounts>): number {
  return NFC_SLUGS.reduce((sum, slug) => {
    const first = NFC_FUNNELS[slug][0];
    return sum + (first ? bySlug[slug].actions[first] : 0);
  }, 0);
}

function centsOf(revenue: Record<NfcSlug, NfcSlugRevenue>): number {
  return NFC_SLUGS.reduce((sum, slug) => sum + revenue[slug].cents, 0);
}

function count(value: number): string {
  return value.toLocaleString('en-US');
}

function plural(value: number, word: string): string {
  return value === 1 ? word : `${word}s`;
}

function share(part: number, whole: number): string | null {
  const percent = nfcPercent(part, whole);
  return percent === null ? null : `${percent}%`;
}

function dateOf(id: string): { date: Date; isDay: boolean } {
  const key = id.slice(id.indexOf('-') + 1);
  const [y, m, d] = key.split('-').map(Number) as [number, number, number?];
  return { date: new Date(Date.UTC(y, m - 1, d ?? 1)), isDay: id.startsWith('day-') };
}

/** "Nov 29" or "Nov 2026", for the axis. */
function shortLabel(id: string): string {
  const { date, isDay } = dateOf(id);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    ...(isDay ? { day: 'numeric' } : { year: 'numeric' }),
  }).format(date);
}

/** "Sunday, November 29" or "November 2026". */
function longLabel(id: string): string {
  const { date, isDay } = dateOf(id);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    ...(isDay ? { weekday: 'long', month: 'long', day: 'numeric' } : { month: 'long', year: 'numeric' }),
  }).format(date);
}

function weekday(id: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' }).format(dateOf(id).date);
}
