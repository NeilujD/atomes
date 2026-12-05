// New and Upcoming Volumes (glossary, ADR 0023): what the New & upcoming
// screen, the Home section and the To Buy mark show. The server computes them
// from the Library it stores (src/lib/server/new-volumes-api.ts, ADR 0012);
// the device keeps the last answer (new-list.ts); the nightly watch pushes
// them (src/lib/server/push.ts). Pure: no Space, no network.
// Node runs it in the Docker image with type stripping alone (scripts/watch.ts):
// no import outside `node:` and relative `.ts` files that follow the same rule.
import type { Edition } from '../catalog/catalog';
import { coverUrl } from '../catalog/client.ts';
import { isUpcoming } from '../catalog/release.ts';
import { compareText, type Language } from '../i18n/i18n.ts';
import type { Follow } from './follow';
import type { Library } from './model';
import type { Reported } from './release-reports';
import { notOwnedVolumes, type EditionLines } from './series.ts';

// One row of the screen.
export interface ListedVolume {
  // None for a Volume only an "Announced" Release Report with no ISBN knows.
  isbn: string | null;
  // Its Work, for the Book page; none with no ISBN.
  work: string | null;
  title: string;
  series: string;
  volume: number;
  // The key of the follow record: Dismiss writes there.
  follow: string;
  // `YYYY-MM-DD` when BnF printed it; else only the year is known.
  releaseDay: string | null;
  year: number | null;
  // A path on the Atomes server.
  cover: string | null;
  // Only Unconfirmed Release Reports say it (ADR 0023): New & upcoming lists
  // it with a mark; Home, To Buy and pushes do not count it.
  unconfirmed?: true;
}

export interface NewAndUpcoming {
  // When the server computed it: offline, the screen says "As of <day>".
  asOf: string;
  // Newest first.
  new: ListedVolume[];
  // In day order, "date not known" last.
  upcoming: ListedVolume[];
}

// `lines`: the followed Edition Lines, by anchor ISBN, with the Release
// Reports the reader may see laid over them (release-reports.ts). `launchDay`
// (`YYYY-MM-DD`): the day this instance started to compute New Volumes, for a
// follow with no `since`, so existing readers get no flood of old Volumes.
export function newAndUpcoming(library: Library, lines: EditionLines, options: { launchDay: string; now: Date; language: Language }): NewAndUpcoming {
  const today = options.now.toISOString().slice(0, 10);
  const found = library.follows
    .filter(({ value }) => value.status === 'following')
    .flatMap(({ rkey, value }) =>
      notOwnedVolumes(lines.get(value.anchorIsbn) ?? [], library).map((edition) => ({ edition, follow: value, row: row(edition, rkey) })),
    );
  const compare = compareText(options.language);
  const bySeries = (a: ListedVolume, b: ListedVolume) => compare(a.series, b.series) || a.volume - b.volume;
  const upcoming = found
    .filter(({ edition }) => isUpcoming(edition, today))
    .map(({ row: each }) => each)
    .sort((a, b) => (a.releaseDay ?? '9999').localeCompare(b.releaseDay ?? '9999') || bySeries(a, b));
  const fresh = found
    .filter(({ edition, follow }) => !isUpcoming(edition, today) && isNew(edition, follow, options.launchDay))
    .sort((a, b) => dayOf(b.edition)!.localeCompare(dayOf(a.edition)!) || bySeries(a.row, b.row))
    .map(({ row: each }) => each);
  return { asOf: options.now.toISOString(), new: fresh, upcoming };
}

// The day it came out, else the day the Catalog learned of it; none for an
// Edition the Catalog knew before the nightly watch.
const dayOf = (edition: Edition) => edition.releaseDay ?? edition.knownAt;

// Out on or after the day the reader followed, and not a Volume of an earlier
// year that BnF records late (One Piece 13), and not dismissed. An
// announcement with no day, past its Upcoming time, waits for a BnF record
// with a day: no push months after the fact.
function isNew(edition: Edition, follow: Follow, launchDay: string): boolean {
  if (edition.announced && !edition.releaseDay) return false;
  const day = dayOf(edition);
  const since = follow.since?.slice(0, 10) ?? launchDay;
  const year = edition.releaseDay ? Number(edition.releaseDay.slice(0, 4)) : edition.year;
  if (!day || day < since) return false;
  if (year && year < Number(since.slice(0, 4))) return false;
  return !(follow.dismissed ?? []).includes(String(edition.volume));
}

function row(edition: Reported, follow: string): ListedVolume {
  return {
    isbn: edition.isbn || null,
    work: edition.isbn ? edition.work.id : null,
    title: edition.title,
    series: edition.series?.title ?? edition.title,
    volume: edition.volume ?? 0,
    follow,
    releaseDay: edition.releaseDay ?? null,
    year: edition.year ?? null,
    cover: coverUrl(edition),
    ...(edition.unconfirmed ? { unconfirmed: true as const } : {}),
  };
}

// One Volume of the list: its ISBN, else (an "Announced" Release Report with
// no ISBN) its follow and number. `push_sent` keeps it (src/lib/server/push.ts).
export const volumeKey = ({ isbn, follow, volume }: Pick<ListedVolume, 'isbn' | 'follow' | 'volume'>) => isbn ?? `${follow}|${volume}`;

// The New Volumes a push lists: never one that only an Unconfirmed Release
// Report says (ADR 0023).
export function pushed(list: NewAndUpcoming): ListedVolume[] {
  return list.new.filter(({ unconfirmed }) => !unconfirmed);
}

// The New Volumes Home counts and To Buy marks: never one that only
// Unconfirmed Release Reports say, the reader's own or another reader's
// (glossary: a report counts only once confirmed).
export function markedNew(list: NewAndUpcoming): ListedVolume[] {
  return list.new.filter(({ unconfirmed }) => !unconfirmed);
}

// Dismiss (glossary): the Volume is no longer New for the reader, on every device.
export function dismissVolume(follow: Follow, volume: number, now: Date): Follow {
  const dismissed = follow.dismissed ?? [];
  return { ...follow, dismissed: dismissed.includes(String(volume)) ? dismissed : [...dismissed, String(volume)], updatedAt: now.toISOString() };
}
