// Release Reports (ADR 0023, glossary): a reader says a Volume of an Edition
// Line is out ("It's out", with its ISBN) or announced for a day. A report is
// Unconfirmed until a BnF record of the nightly watch matches it (`confirm`)
// or the Admin approves it; only then does it count for every follower. The
// Catalog keeps the Account that made it, as a Series Correction (ADR 0017):
// no answer holds it, and it never leaves the instance.
// Node runs it in the Docker image with type stripping alone (scripts/watch.ts):
// no import outside `node:` and relative `.ts` files that follow the same rule.
import type { DatabaseSync } from 'node:sqlite';
import { isUpcoming } from './release.ts';
import { shownEditions } from './shown.ts';

export type ReportKind = 'out' | 'announced';
export type ReportState = 'unconfirmed' | 'confirmed' | 'approved';

// `anchor`: an Edition of the Edition Line. `day`: the release day the
// reader gives, `YYYY-MM-DD`. `isbn`: required for "It's out".
export interface NewReport {
  anchor: string;
  kind: ReportKind;
  volume: number;
  isbn: string | null;
  day: string;
}

// What a reader gets of a report: never the Account. `mine`: the reader made
// it, and may withdraw it.
export interface ShownReport {
  id: number;
  kind: ReportKind;
  volume: number;
  isbn: string | null;
  day: string;
  state: ReportState;
  mine: boolean;
  reportedAt: string;
}

// Who asks. An Unconfirmed report shows only to its reporter;
// `othersUnconfirmed` also shows those of other readers (the Experimental
// switch of Settings, CORE-217).
export interface Viewer {
  account: string;
  othersUnconfirmed?: boolean;
}

// What the Admin gets of a report (ADR 0023, admin panel): the Series and
// the publisher of its Edition Line, and the Account that made it, which the
// panel shows only as an Account Reference.
export interface ReviewedReport {
  id: number;
  account: string;
  series: string | null;
  publisher: string | null;
  kind: ReportKind;
  volume: number;
  isbn: string | null;
  day: string;
  state: ReportState;
  reportedAt: string;
}

// An Unconfirmed report is deleted after this many days (glossary).
export const unconfirmedDays = 60;

// The confirmed and approved reports the admin panel lists after the Unconfirmed ones.
export const reviewedConfirmed = 20;

export interface ReleaseReports {
  // A later report of the same Volume by the same reader replaces the earlier
  // one. `inShops`: the Edition Line already holds this Volume, in shops; a
  // report would change nothing (an Upcoming Volume can still get one).
  report(account: string, report: NewReport): { report: ShownReport } | { unknownLine: true } | { inShops: true };
  // Only the reporter's own report; false when there is none of theirs with this id.
  withdraw(account: string, id: number): boolean;
  // The reports of the Edition Line of `anchor` that the viewer may see, by Volume.
  visible(anchor: string, viewer: Viewer): ShownReport[];
  // The watch step, after it stored the BnF records of the night: confirms
  // each Unconfirmed report that an Edition of a BnF record matches, tonight's
  // or one the Catalog stored before, as the sources gave it (no Series
  // Correction): same Edition Line and Volume number, and the ISBN when the
  // report has one. "It's out" also needs a reported day `today` or earlier, since BnF
  // announces some Volumes before release. Gives how many.
  confirm(today: string): number;
  // The watch step: deletes the Unconfirmed reports made more than 60 days
  // before `today` (`YYYY-MM-DD`). Gives how many.
  expire(today: string): number;
  // A deleted Account: its reports go.
  forget(account: string): void;
  // The admin panel: every Unconfirmed report, the oldest first, then the
  // last confirmed or approved ones, the newest first.
  review(): ReviewedReport[];
  unconfirmedCount(): number;
  // The Admin confirms an Unconfirmed report: it counts for every follower.
  // Undefined when there is no Unconfirmed report with this id.
  approve(id: number): ReviewedReport | undefined;
  // The Admin deletes a report, in any state. Undefined when there is none with this id.
  remove(id: number): ReviewedReport | undefined;
}

type ReportRow = {
  id: number;
  account: string;
  kind: ReportKind;
  volume: number;
  isbn: string | null;
  day: string;
  state: ReportState;
  reported_at: string;
};

// `db`: the Catalog file, after its steps ran (createCatalog).
export function createReleaseReports(db: DatabaseSync, now: () => Date): ReleaseReports {
  const lineAt = (anchor: string) =>
    (db.prepare(`select edition_line as line from ${shownEditions} shown where shown.isbn = ?`).get(anchor) as { line: string | null } | undefined)?.line ?? null;
  const shown = (row: ReportRow, account: string): ShownReport => ({
    id: row.id,
    kind: row.kind,
    volume: row.volume,
    isbn: row.isbn,
    day: row.day,
    state: row.state,
    mine: row.account === account,
    reportedAt: row.reported_at,
  });

  const reviewed = (where: string) => `select report.id, report.account, series.title as series, shown.publisher, report.kind, report.volume,
      report.isbn, report.day, report.state, report.reported_at as reportedAt
    from release_report report left join ${shownEditions} shown on shown.isbn = report.anchor left join series on series.n = shown.series
    where ${where}`;
  const reviewedOne = (id: number) => db.prepare(reviewed('report.id = ?')).get(id) as ReviewedReport | undefined;

  return {
    report(account, { anchor, kind, volume, isbn, day }) {
      const line = lineAt(anchor);
      if (!line) return { unknownLine: true };
      const held = db
        .prepare(
          `select release_day as releaseDay, known_at as knownAt, announced from ${shownEditions} shown
            where shown.edition_line = ? and exists (select 1 from json_each(shown.volumes) where value = ?)`,
        )
        .all(line, volume) as { releaseDay: string | null; knownAt: string | null; announced: number | null }[];
      const today = now().toISOString().slice(0, 10);
      const upcoming = ({ releaseDay, knownAt, announced }: (typeof held)[number]) =>
        isUpcoming({ ...(releaseDay ? { releaseDay } : {}), ...(knownAt ? { knownAt } : {}), ...(announced ? { announced: true as const } : {}) }, today);
      if (held.some((edition) => !upcoming(edition))) return { inShops: true };
      db.prepare(`delete from release_report where account = ? and volume = ? and anchor in (select isbn from ${shownEditions} shown where shown.edition_line = ?)`).run(
        account,
        volume,
        line,
      );
      const row = db
        .prepare('insert into release_report (account, kind, anchor, volume, isbn, day, reported_at) values (?, ?, ?, ?, ?, ?, ?) returning *')
        .get(account, kind, anchor, volume, isbn, day, now().toISOString()) as ReportRow;
      return { report: shown(row, account) };
    },
    withdraw(account, id) {
      return Number(db.prepare('delete from release_report where id = ? and account = ?').run(id, account).changes) > 0;
    },
    visible(anchor, { account, othersUnconfirmed = false }) {
      const line = lineAt(anchor);
      if (!line) return [];
      const rows = db
        .prepare(
          `select report.* from release_report report join ${shownEditions} shown on shown.isbn = report.anchor
            where shown.edition_line = ? and (report.state <> 'unconfirmed' or report.account = ? or ?)
            order by report.volume, report.reported_at, report.id`,
        )
        .all(line, account, Number(othersUnconfirmed)) as ReportRow[];
      return rows.map((row) => shown(row, account));
    },
    confirm(today) {
      // The evidence is the source data only (`edition`, no Series
      // Correction laid over it): a reader's Correction must not confirm a
      // report. The record is in the reported Edition Line and holds the
      // Volume; a report with an ISBN also needs that ISBN.
      const matched = db
        .prepare(
          `select report.id from release_report report join ${shownEditions} anchor on anchor.isbn = report.anchor
            where report.state = 'unconfirmed' and (report.kind = 'announced' or report.day <= ?)
              and exists (select 1 from edition record
                where exists (select 1 from json_each(record.sources) where value = 'BnF')
                  and record.edition_line = anchor.edition_line
                  and exists (select 1 from json_each(record.volumes) where value = report.volume)
                  and (report.isbn is null or record.isbn = report.isbn))`,
        )
        .all(today) as { id: number }[];
      const confirm = db.prepare("update release_report set state = 'confirmed' where id = ?");
      for (const { id } of matched) confirm.run(id);
      return matched.length;
    },
    expire(today) {
      return Number(
        db.prepare("delete from release_report where state = 'unconfirmed' and substr(reported_at, 1, 10) < date(?, ?)").run(today, `-${unconfirmedDays} days`).changes,
      );
    },
    forget(account) {
      db.prepare('delete from release_report where account = ?').run(account);
    },
    review() {
      return [
        ...(db.prepare(`${reviewed("report.state = 'unconfirmed'")} order by report.reported_at, report.id`).all() as unknown as ReviewedReport[]),
        ...(db.prepare(`${reviewed("report.state <> 'unconfirmed'")} order by report.reported_at desc, report.id desc limit ?`).all(reviewedConfirmed) as unknown as ReviewedReport[]),
      ];
    },
    unconfirmedCount() {
      return (db.prepare("select count(*) as count from release_report where state = 'unconfirmed'").get() as { count: number }).count;
    },
    approve(id) {
      if (Number(db.prepare("update release_report set state = 'approved' where id = ? and state = 'unconfirmed'").run(id).changes) === 0) return undefined;
      return reviewedOne(id);
    },
    remove(id) {
      const report = reviewedOne(id);
      if (report) db.prepare('delete from release_report where id = ?').run(id);
      return report;
    },
  };
}
