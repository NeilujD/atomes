// New and Upcoming Volumes (glossary, ADR 0023): what the New & upcoming
// screen, the Home section and the To Buy mark show. The server computes them
// from the Library it stores (src/lib/server/new-volumes-api.ts, ADR 0012);
// the device keeps the last answer (new-list.ts). Pure: no Space, no network.
import type { Edition } from '../catalog/catalog';
import { coverUrl } from '../catalog/client';
import { isUpcoming } from '../catalog/release';
import { compareText, type Language } from '../i18n/i18n';
import type { Follow } from './follow';
import type { Library } from './model';
import { notOwnedVolumes, type EditionLines } from './series';

// One row of the screen.
export interface ListedVolume {
  isbn: string;
  // Its Work, for the Book page.
  work: string;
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
}

export interface NewAndUpcoming {
  // When the server computed it: offline, the screen says "As of <day>".
  asOf: string;
  // Newest first.
  new: ListedVolume[];
  // In day order, "date not known" last.
  upcoming: ListedVolume[];
}

// `lines`: the followed Edition Lines, by anchor ISBN. `launchDay`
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
// year that BnF records late (One Piece 13), and not dismissed.
function isNew(edition: Edition, follow: Follow, launchDay: string): boolean {
  const day = dayOf(edition);
  const since = follow.since?.slice(0, 10) ?? launchDay;
  const year = edition.releaseDay ? Number(edition.releaseDay.slice(0, 4)) : edition.year;
  if (!day || day < since) return false;
  if (year && year < Number(since.slice(0, 4))) return false;
  return !(follow.dismissed ?? []).includes(String(edition.volume));
}

function row(edition: Edition, follow: string): ListedVolume {
  return {
    isbn: edition.isbn,
    work: edition.work.id,
    title: edition.title,
    series: edition.series?.title ?? edition.title,
    volume: edition.volume ?? 0,
    follow,
    releaseDay: edition.releaseDay ?? null,
    year: edition.year ?? null,
    cover: coverUrl(edition),
  };
}

// Dismiss (glossary): the Volume is no longer New for the reader, on every device.
export function dismissVolume(follow: Follow, volume: number, now: Date): Follow {
  const dismissed = follow.dismissed ?? [];
  return { ...follow, dismissed: dismissed.includes(String(volume)) ? dismissed : [...dismissed, String(volume)], updatedAt: now.toISOString() };
}
