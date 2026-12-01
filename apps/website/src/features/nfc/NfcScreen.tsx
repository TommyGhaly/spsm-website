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
  type NfcSlug,
  type NfcSlugCounts,
  type NfcSlugRevenue,
} from '@spsm/shared';
import { PageBody } from '@/components/PageBody';
import { PageHeader } from '@/components/PageHeader';
import { getServerSnapshot, getSnapshot, signIn, subscribe } from '@/lib/authStore';
import { useScreenGrants } from '@/lib/screenGrants';
import { money } from '@/features/bookstore/money';
import { NFC_RANGES, type NfcReading } from './data';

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

  const rangeLabel = NFC_RANGES.find((range) => range.days === days)?.label ?? '';

  return (
    <div className="fin">
      <div className="fin__bar">
        {/* Four periods, so all four are on show: one tap to switch, and the
            current one is visible without opening anything. */}
        <div className="nfc__periods" role="radiogroup" aria-label="Period">
          {NFC_RANGES.map((range) => (
            <button
              key={range.days}
              type="button"
              role="radio"
              aria-checked={range.days === days}
              className="nfc__period"
              onClick={() => setDays(range.days)}
            >
              {range.label}
            </button>
          ))}
        </div>
        <button type="button" className="fin__refresh" onClick={() => void read()} disabled={load.kind === 'loading'}>
          {load.kind === 'loading' ? 'Reading…' : 'Refresh'}
        </button>
      </div>

      {load.kind === 'loading' && <p className="fin__empty">Reading the figures…</p>}
      {load.kind === 'failed' && (
        <p className="fin__error" role="alert">
          {load.message}
        </p>
      )}
      {load.kind === 'ready' && <Report reading={load.reading} rangeLabel={rangeLabel} />}
    </div>
  );
}

/**
 * The report, top to bottom in the order the questions get asked: how many
 * taps and is it working (headline), when (the chart), how phones opened them,
 * then each tag on its own card with everything about it in one place — its
 * taps, what people did next and, for Finance, what it brought in — so nobody
 * has to read a row in one table against a row in another.
 */
function Report({ reading, rangeLabel }: { reading: NfcReading; rangeLabel: string }) {
  const summary = summarizeNfcStats(reading.bySlug);
  const period = rangeLabel.toLowerCase();
  // "Last 30 days" → "previous 30 days".
  const before = period.replace(/^last /, 'previous ');
  const compared = reading.previous.counted;
  const was = summarizeNfcStats(reading.previous.bySlug);

  if (summary.scans === 0) {
    return (
      <p className="fin__empty">
        No tags were tapped in the {period}
        {compared && was.scans > 0 && ` (${count(was.scans)} in the ${before})`}. Taps are counted
        from the App Clip, the SPSM Connect app and the website alike, so a tap from any phone would
        show here.
      </p>
    );
  }

  const top = summary.ranked[0];
  const peak = reading.series.reduce((best, point) => (point.scans > best.scans ? point : best), reading.series[0]!);
  const byMonth = reading.series[0]?.id.startsWith('month-') ?? false;
  // Visits that reached the first step drawn under their own tag — the one
  // number that says whether a tap leads anywhere.
  const engaged = engagedOf(reading.bySlug);
  const engagedBefore = engagedOf(reading.previous.bySlug);
  const revenueTotal = reading.revenue ? centsOf(reading.revenue) : null;
  const revenueBefore = reading.previous.revenue ? centsOf(reading.previous.revenue) : 0;
  const untapped = NFC_SLUGS.filter((slug) => reading.bySlug[slug].scans === 0);

  return (
    <>
      <section className="fin__section nfc__first">
        <div className="fin__tiles">
          <Tile
            label={`Taps, ${period}`}
            value={count(summary.scans)}
            change={compared ? compare(summary.scans, was.scans, count) : null}
            strong
          />
          {top && (
            <Tile
              label="Most tapped tag"
              value={NFC_SLUG_LABELS[top.slug]}
              note={`${count(top.counts.scans)} ${plural(top.counts.scans, 'tap')} · ${share(top.counts.scans, summary.scans)}`}
            />
          )}
          <Tile
            label={byMonth ? 'Busiest month' : 'Busiest day'}
            value={seriesLabel(peak.id)}
            note={`${count(peak.scans)} ${plural(peak.scans, 'tap')}`}
          />
          <Tile
            label="Went on to a next step"
            value={share(engaged, summary.scans) ?? '—'}
            note={`${count(engaged)} of ${count(summary.scans)} taps`}
            change={compared ? comparePoints(engaged, summary.scans, engagedBefore, was.scans) : null}
          />
          {revenueTotal !== null && (
            <Tile
              label="Money from taps"
              value={money(revenueTotal)}
              change={compared ? compare(revenueTotal, revenueBefore, money) : null}
            />
          )}
        </div>
        <p className="fin__foot">
          {compared
            ? `Arrows compare with the ${before}.`
            : `No comparison with the ${before}: the tags were not being counted for all of it yet.`}
        </p>
      </section>

      <section className="fin__section">
        <h2 className="fin__h2">Taps over time</h2>
        <p className="fin__lede">
          {byMonth ? 'One bar a month.' : 'One bar a day.'} Point at or tap a bar to see its count.
        </p>
        <Series series={reading.series} peak={peak.scans} rangeLabel={period} />
      </section>

      <section className="fin__section">
        <h2 className="fin__h2">How the taps opened</h2>
        <p className="fin__lede">
          Whether the phone showed the App Clip, opened the SPSM Connect app or went to the website,
          and what kind of phone it was.
        </p>
        <Split
          title="Opened in"
          parts={NFC_PATHS.map((path) => ({ key: path, label: NFC_PATH_LABELS[path], value: summary.path[path] }))}
          total={summary.scans}
        />
        <Split
          title="Phone"
          parts={NFC_PLATFORMS.map((platform) => ({
            key: platform,
            label: NFC_PLATFORM_LABELS[platform],
            value: summary.platform[platform],
          }))}
          total={summary.scans}
        />
      </section>

      <section className="fin__section">
        <h2 className="fin__h2">Each tag</h2>
        <p className="fin__lede">
          Busiest first. Under each tag, how many of the people who tapped it went on to each step —
          counted once per tap, however many times they did it.
        </p>
        <ul className="nfc__tags">
          {summary.ranked.map(({ slug, counts }) => (
            <TagCard
              key={slug}
              slug={slug}
              counts={counts}
              total={summary.scans}
              revenue={reading.revenue ? reading.revenue[slug] : null}
              change={compared ? compare(counts.scans, reading.previous.bySlug[slug].scans, count) : null}
            />
          ))}
        </ul>
        {untapped.length > 0 && (
          <p className="fin__foot">
            Not tapped in the {period}: {untapped.map((slug) => NFC_SLUG_LABELS[slug]).join(', ')}.
          </p>
        )}
        <p className="fin__foot">
          Sending a form and paying are recorded by the church’s server when they happen, not
          reported by the phone. Gifts are made on Tithe.ly, so the giving tag can only show that
          Tithe.ly was opened.
        </p>
      </section>

      {reading.revenue && (
        <Revenue revenue={reading.revenue} period={period} change={compared ? compare(revenueTotal ?? 0, revenueBefore, money) : null} />
      )}
    </>
  );
}

/**
 * Taps over the period. One tab stop for the whole chart, not one per bar —
 * ninety bars would be ninety tabs — with the arrow keys moving along it and
 * the readout above saying which bar is picked.
 */
function Series({ series, peak, rangeLabel }: { series: NfcReading['series']; peak: number; rangeLabel: string }) {
  const [picked, setPicked] = useState<number | null>(null);
  const busiest = Math.max(1, peak);
  const shown = picked === null ? null : series[picked];
  const total = series.reduce((sum, point) => sum + point.scans, 0);
  const middle = series[Math.floor((series.length - 1) / 2)];

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = series.length - 1;
    const at = picked ?? last;
    const next =
      event.key === 'ArrowLeft' ? Math.max(0, at - 1)
      : event.key === 'ArrowRight' ? Math.min(last, at + 1)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? last
      : null;
    if (next === null) return;
    event.preventDefault();
    setPicked(next);
  }

  return (
    <div className="nfc__chart">
      <p className="nfc__readout" aria-live="polite">
        {shown ? (
          <>
            <strong>{seriesLabel(shown.id)}</strong> · {count(shown.scans)} {plural(shown.scans, 'tap')}
          </>
        ) : (
          <>
            <strong>{count(total)}</strong> {plural(total, 'tap')} in the {rangeLabel} · busiest{' '}
            {count(peak)}
          </>
        )}
      </p>
      <div className="nfc__plot">
        <span className="nfc__axisMax" aria-hidden="true">
          {count(peak)}
        </span>
        <div
          className="nfc__series"
          role="group"
          aria-label={`Taps over the ${rangeLabel}. Use the arrow keys to move between bars.`}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onMouseLeave={() => setPicked(null)}
          onBlur={() => setPicked(null)}
        >
          {series.map((point, index) => (
            <span
              key={point.id}
              className="nfc__seriesSlot"
              data-picked={index === picked || undefined}
              onPointerEnter={() => setPicked(index)}
              onClick={() => setPicked(index)}
            >
              <span
                className="nfc__seriesBar"
                style={{ height: `${point.scans > 0 ? Math.max(4, (point.scans / busiest) * 100) : 0}%` }}
              />
            </span>
          ))}
        </div>
      </div>
      <div className="nfc__axis" aria-hidden="true">
        <span>{series[0] ? seriesLabel(series[0].id) : ''}</span>
        {series.length > 2 && middle && <span>{seriesLabel(middle.id)}</span>}
        <span>{series.length > 1 ? seriesLabel(series[series.length - 1]!.id) : ''}</span>
      </div>
    </div>
  );
}

/** One whole split into its parts, as a single stacked bar with a key under it. */
function Split({
  title,
  parts,
  total,
}: {
  title: string;
  parts: { key: string; label: string; value: number }[];
  total: number;
}) {
  return (
    <div className="nfc__split">
      <h3 className="nfc__splitTitle">{title}</h3>
      <div className="nfc__stack" aria-hidden="true">
        {parts.map((part, index) =>
          part.value > 0 ? (
            <span key={part.key} data-tone={index} style={{ width: `${(part.value / total) * 100}%` }} />
          ) : null,
        )}
      </div>
      <ul className="nfc__key">
        {parts.map((part, index) => (
          <li key={part.key}>
            <span className="nfc__swatch" data-tone={index} aria-hidden="true" />
            <span className="nfc__keyLabel">{part.label}</span>
            <span className="fin__num">
              {count(part.value)} <span className="nfc__pct">{share(part.value, total) ?? '0%'}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TagCard({
  slug,
  counts,
  total,
  revenue,
  change,
}: {
  slug: NfcSlug;
  counts: NfcSlugCounts;
  total: number;
  revenue: NfcSlugRevenue | null;
  change: Change | null;
}) {
  return (
    <li className="nfc__tag">
      <div className="nfc__tagHead">
        <h3>{NFC_SLUG_LABELS[slug]}</h3>
        <p className="fin__num">
          <strong>{count(counts.scans)}</strong> {plural(counts.scans, 'tap')}
          <span className="nfc__pct"> · {share(counts.scans, total)} of all</span>
        </p>
        {change && <ChangeNote change={change} />}
      </div>

      <ol className="nfc__steps">
        {NFC_FUNNELS[slug].map((action) => {
          const reached = counts.actions[action];
          const percent = nfcPercent(reached, counts.scans) ?? 0;
          return (
            <li key={action} className="nfc__step">
              <div className="nfc__stepLine">
                <span>{NFC_ACTION_LABELS[action]}</span>
                <span className="fin__num">
                  {count(reached)} <span className="nfc__pct">{percent}%</span>
                </span>
              </div>
              <span className="nfc__meter" aria-hidden="true">
                <span style={{ width: `${Math.min(100, percent)}%` }} />
              </span>
            </li>
          );
        })}
      </ol>

      {revenue && revenue.cents > 0 && (
        <p className="nfc__tagMoney">
          <span>
            {count(revenue.count)} {plural(revenue.count, 'purchase')}
          </span>
          <strong className="fin__num">{money(revenue.cents)}</strong>
        </p>
      )}

      <details className="nfc__more">
        <summary>How these taps opened</summary>
        <dl>
          {NFC_PATHS.map((path) => (
            <div key={path}>
              <dt>{NFC_PATH_LABELS[path]}</dt>
              <dd className="fin__num">{count(counts.path[path])}</dd>
            </div>
          ))}
          {NFC_PLATFORMS.map((platform) => (
            <div key={platform}>
              <dt>{NFC_PLATFORM_LABELS[platform]}</dt>
              <dd className="fin__num">{count(counts.platform[platform])}</dd>
            </div>
          ))}
        </dl>
      </details>
    </li>
  );
}

/** Totals only: the per-tag figures are already on each tag's card. */
function Revenue({
  revenue,
  period,
  change,
}: {
  revenue: Record<NfcSlug, NfcSlugRevenue>;
  period: string;
  change: Change | null;
}) {
  const slices = NFC_SLUGS.map((slug) => revenue[slug]);
  const total = slices.reduce((sum, row) => sum + row.cents, 0);
  const purchases = slices.reduce((sum, row) => sum + row.count, 0);
  const bookstore = slices.reduce((sum, row) => sum + row.source.bookstore.cents, 0);
  const forms = slices.reduce((sum, row) => sum + row.source.forms.cents, 0);
  const byPath = NFC_PATHS.map((path) => ({
    key: path,
    label: NFC_PATH_LABELS[path],
    value: slices.reduce((sum, row) => sum + row.path[path], 0),
  }));

  return (
    <section className="fin__section">
      <h2 className="fin__h2">Money from taps</h2>
      <p className="fin__lede">
        Bookstore orders and paid forms that began with a tap, credited to the tag that was tapped —
        including a purchase made later in the same visit under a different tag.
      </p>
      {total === 0 ? (
        <p className="fin__empty">Nothing was bought after a tap in the {period}.</p>
      ) : (
        <div className="fin__tiles">
          <Tile
            label="From taps"
            value={money(total)}
            note={`${count(purchases)} ${plural(purchases, 'purchase')}`}
            change={change}
            strong
          />
          <Tile label="Bookstore" value={money(bookstore)} />
          <Tile label="Forms" value={money(forms)} />
          {byPath.map((part) => (
            <Tile key={part.key} label={`Via ${part.label}`} value={money(part.value)} />
          ))}
        </div>
      )}
      <p className="fin__foot">
        What Square charged, sales tax and postage included, before any refund — refunds are netted
        on the Finance page. Tithe.ly gifts are not visible to this site.
      </p>
    </section>
  );
}

function Tile({
  label,
  value,
  note,
  change,
  strong,
}: {
  label: string;
  value: string;
  note?: string | null | undefined;
  change?: Change | null | undefined;
  strong?: boolean;
}) {
  return (
    <div className={strong ? 'fin__tile fin__tile--strong' : 'fin__tile'}>
      <span className="fin__tileLabel">{label}</span>
      <span className="fin__tileValue">{value}</span>
      {note && <span className="fin__sub">{note}</span>}
      {change && <ChangeNote change={change} />}
    </div>
  );
}

/**
 * How a figure moved against the previous period.
 *
 * `up` and `down` are directions, not verdicts, so they share one colour: more
 * taps is good news, but the screen does not presume to say so about every
 * figure on it.
 */
interface Change {
  direction: 'up' | 'down' | 'same';
  text: string;
}

function ChangeNote({ change }: { change: Change }) {
  const arrow = change.direction === 'up' ? '↑' : change.direction === 'down' ? '↓' : '→';
  return (
    <span className="nfc__change" data-direction={change.direction}>
      <span aria-hidden="true">{arrow} </span>
      {change.text}
    </span>
  );
}

/** A count or a sum of money, as a percentage change and what it was. */
function compare(now: number, before: number, format: (value: number) => string): Change {
  if (before === 0) {
    return now === 0
      ? { direction: 'same', text: 'None before either' }
      : { direction: 'up', text: 'Up from none' };
  }
  const percent = Math.round(((now - before) / before) * 100);
  if (percent === 0) return { direction: 'same', text: `Same as before (${format(before)})` };
  return {
    direction: percent > 0 ? 'up' : 'down',
    text: `${percent > 0 ? 'Up' : 'Down'} ${Math.abs(percent)}% from ${format(before)}`,
  };
}

/**
 * A rate, compared in percentage points. "Up 5 points from 32%" says what
 * happened; "up 15%" of a percentage would leave the reader to work it out.
 */
function comparePoints(part: number, whole: number, partBefore: number, wholeBefore: number): Change | null {
  const now = nfcPercent(part, whole);
  const then = nfcPercent(partBefore, wholeBefore);
  if (now === null || then === null) return null;
  const points = now - then;
  if (points === 0) return { direction: 'same', text: `Same as before (${then}%)` };
  return {
    direction: points > 0 ? 'up' : 'down',
    text: `${points > 0 ? 'Up' : 'Down'} ${Math.abs(points)} ${Math.abs(points) === 1 ? 'point' : 'points'} from ${then}%`,
  };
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

function seriesLabel(id: string): string {
  const [kind, key] = [id.slice(0, id.indexOf('-')), id.slice(id.indexOf('-') + 1)];
  const [y, m, d] = key.split('-').map(Number) as [number, number, number?];
  const date = new Date(Date.UTC(y, m - 1, d ?? 1));
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    ...(kind === 'day' ? { day: 'numeric' } : { year: 'numeric' }),
  }).format(date);
}
