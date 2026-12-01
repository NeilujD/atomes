// The nightly watch (ADR 0023, spike 0007): one BnF query a day for the
// records BnF made that day, whose Editions the Catalog stores when they join
// an Edition Line it has. `scripts/watch.ts` runs it once a night. Each run is
// logged in `watch_run` of the Catalog file (start, end, days asked, records,
// Editions, Release Reports confirmed and deleted, pushes, error), for the admin panel.
// Node runs it in the Docker image with type stripping alone: no import
// outside `node:` and relative `.ts` files that follow the same rule.
import type { DatabaseSync } from 'node:sqlite';
import type { Catalog, Edition } from './catalog.ts';
import { bnfCreated, type SourceFetch } from './sources.ts';

// A failed night is caught up by the next runs, up to a week back.
export const maxDays = 7;

export interface WatchRun {
  // The days asked, `YYYY-MM-DD`, oldest first.
  days: string[];
  // The BnF records read, and the Editions the Catalog stored or updated.
  records: number;
  editions: Edition[];
  // Release Reports (ADR 0023): those a BnF record confirmed (tonight's or
  // one stored before), and the Unconfirmed ones deleted after 60 days.
  confirmed: number;
  expired: number;
  // The Web Pushes sent (ADR 0023): none when the instance has no push keys.
  pushes: number;
  // Set when a source failed: the next nightly run asks these days again.
  error?: string;
}

// A logged run, as the admin panel shows it.
export interface LoggedRun {
  startedAt: string;
  finishedAt: string | null;
  days: string[];
  manual: boolean;
  records: number | null;
  editions: number | null;
  confirmed: number | null;
  expired: number | null;
  pushes: number | null;
  error: string | null;
}

export interface WatchLog {
  // The last day a nightly run asked with success; a manual run (`--day`) does not count.
  lastDay(): string | undefined;
  start(run: { startedAt: string; days: string[]; manual: boolean }): number;
  finish(id: number, run: { finishedAt: string; records: number; editions: number; confirmed: number; expired: number; pushes: number; error?: string }): void;
  // The latest run; one with no `finishedAt` stopped before its end.
  last(): LoggedRun | undefined;
  // When the latest nightly run with no error ended; a manual run does not count.
  lastSuccess(): string | undefined;
}

// `db`: the Catalog file, after its steps ran (createCatalog).
export function createWatchLog(db: DatabaseSync): WatchLog {
  return {
    lastDay() {
      const row = db
        .prepare(
          `select max(day.value) as day from watch_run, json_each(watch_run.days) as day
            where watch_run.finished_at is not null and watch_run.error is null and watch_run.manual = 0`,
        )
        .get() as { day: string | null };
      return row.day ?? undefined;
    },
    start({ startedAt, days, manual }) {
      const result = db.prepare('insert into watch_run (started_at, days, manual) values (?, ?, ?)').run(startedAt, JSON.stringify(days), Number(manual));
      return Number(result.lastInsertRowid);
    },
    finish(id, { finishedAt, records, editions, confirmed, expired, pushes, error }) {
      db.prepare('update watch_run set finished_at = ?, records = ?, editions = ?, confirmed = ?, expired = ?, pushes = ?, error = ? where id = ?').run(
        finishedAt,
        records,
        editions,
        confirmed,
        expired,
        pushes,
        error ?? null,
        id,
      );
    },
    last() {
      const row = db.prepare('select * from watch_run order by id desc limit 1').get() as
        | {
            started_at: string;
            finished_at: string | null;
            days: string;
            manual: number;
            records: number | null;
            editions: number | null;
            confirmed: number | null;
            expired: number | null;
            pushes: number | null;
            error: string | null;
          }
        | undefined;
      return (
        row && {
          startedAt: row.started_at,
          finishedAt: row.finished_at,
          days: JSON.parse(row.days) as string[],
          manual: row.manual === 1,
          records: row.records,
          editions: row.editions,
          confirmed: row.confirmed,
          expired: row.expired,
          pushes: row.pushes,
          error: row.error,
        }
      );
    },
    lastSuccess() {
      const row = db
        .prepare('select max(finished_at) as at from watch_run where finished_at is not null and error is null and manual = 0')
        .get() as { at: string | null };
      return row.at ?? undefined;
    },
  };
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (day: string, count: number) => dayOf(new Date(Date.parse(`${day}T00:00:00Z`) + count * 24 * 3600 * 1000));

// BnF adds records to a day after it ends (80 records of a day at noon the
// next day, 761 a day later): each run asks again this many days before the
// last day asked with success. Storing a day twice changes nothing.
export const askedAgain = 2;

// The days a nightly run asks: the `askedAgain` days before the last day
// asked with success, then each whole day after it up to yesterday; the
// latest `maxDays` of them. Only yesterday the first time.
export function watchDays(lastDay: string | undefined, today: string): string[] {
  const yesterday = addDays(today, -1);
  const days: string[] = [];
  for (let day = yesterday; days.length < maxDays && (lastDay === undefined ? days.length < 1 : day > lastDay); day = addDays(day, -1)) days.unshift(day);
  if (lastDay === undefined) return days;
  const again = Array.from({ length: askedAgain }, (_, index) => addDays(lastDay, index - askedAgain));
  return [...again, ...days].slice(-maxDays);
}

// One run, step by step (ADR 0023): the Catalog step, then the Release
// Reports (confirm, then delete the Unconfirmed ones after 60 days), then the
// pushes: `push` computes the New Volumes of each Account with a push
// subscription and sends them (src/lib/server/push.ts); none with no push
// keys. When BnF fails, no push: the next run sends them. `day`: only that day
// (`YYYY-MM-DD`), a manual run that leaves the next nightly run unchanged, and
// whose pushes do not count as the push of the night.
export async function runWatch(
  deps: { catalog: Catalog; log: WatchLog; fetch: SourceFetch; now: () => Date; push?: (today: string, manual: boolean) => Promise<number> },
  options: { day?: string } = {},
): Promise<WatchRun> {
  const { catalog, log, fetch, now } = deps;
  const days = options.day ? [options.day] : watchDays(log.lastDay(), dayOf(now()));
  const id = log.start({ startedAt: now().toISOString(), days, manual: options.day !== undefined });
  const run: WatchRun = { days, records: 0, editions: [], confirmed: 0, expired: 0, pushes: 0 };
  try {
    for (const day of days) {
      const { records, listed } = await bnfCreated(fetch, day);
      run.records += records;
      run.editions.push(...(await catalog.watched(listed)));
    }
    const today = dayOf(now());
    run.confirmed = catalog.reports.confirm(today);
    run.expired = catalog.reports.expire(today);
    if (deps.push) run.pushes = await deps.push(today, options.day !== undefined);
  } catch (error) {
    run.error = error instanceof Error ? error.message : String(error);
  }
  log.finish(id, {
    finishedAt: now().toISOString(),
    records: run.records,
    editions: run.editions.length,
    confirmed: run.confirmed,
    expired: run.expired,
    pushes: run.pushes,
    error: run.error,
  });
  return run;
}
