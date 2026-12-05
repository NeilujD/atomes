// A Series in the Library (glossary: Followed Series, Dropped Series, Edition
// Line, Missing Volume): where the reader stands in it, the Volumes they
// collect, and the follow record to save when they follow it, switch Edition
// Line or drop it. No Space and no network: the Catalog is asked through
// `CatalogAsk`, so every rule here is tested alone.
import type { Edition } from '../catalog/catalog';
import type { Follow } from './follow';
import { isSeries } from './ids.ts';
import { currentStatus, isOwned, workEdition, type Editions, type Library } from './model.ts';
import type { Status } from './reading-status';

// The Series page of the Series of an Edition: `/series?isbn=<ISBN>`. The page
// shows the Edition Line the reader follows, else the one of this Edition.
// From a Book page (`from: 'book'`), the page marks the Volume of that Book;
// from anywhere else the ISBN only finds the Series, and no Volume is marked.
export function seriesHref(isbn: string, from?: 'book'): string {
  return `/series?isbn=${encodeURIComponent(isbn)}${from ? `&from=${from}` : ''}`;
}

// The Volumes the Catalog knows in the Edition Line of an ISBN (`/volumes`),
// by that ISBN. An ISBN missing here could not be asked (offline).
export type EditionLines = ReadonlyMap<string, Edition[]>;

// The Volumes from another edition of a line, by Volume number (otherEditionVolumes).
export type OtherEditions = ReadonlyMap<number, Edition>;

const none: OtherEditions = new Map();

// The Volume from which the reader collects the followed Edition Line: 1 when
// they never switched. A `fromVolume` that is not a whole number (written by
// another app) counts as no switch.
function fromVolume(follow: Follow): number {
  const from = Number(follow.fromVolume);
  return Number.isInteger(from) && from > 1 ? from : 1;
}

// The Volumes the reader collects in a Followed Series: after a switch "from
// Volume N", the earlier Edition Line before N and the followed one from N
// on. Undefined when the Catalog could not give the followed Edition Line.
//
// The follow record holds only the new Edition Line (ADR 0010), so the
// earlier one is the line of the reader's Copy of the highest Volume before N.
// No such Copy: the followed line for every Volume. That line not asked yet:
// only the Volumes from N on, so no Edition of the wrong line is suggested.
// `editions` holds the Catalog's Editions of the reader's Copies.
export function collectedVolumes(follow: Follow, library: Library, lines: EditionLines, editions: Editions): Edition[] | undefined {
  const line = lines.get(follow.anchorIsbn);
  if (!line) return undefined;
  const anchor = earlierAnchor(follow, library, line, editions);
  if (anchor === undefined) return line;
  const from = fromVolume(follow);
  const before = (lines.get(anchor) ?? []).filter(({ volume }) => volume !== null && volume < from);
  return [...before, ...line.filter(({ volume }) => volume === null || volume >= from)];
}

// What a screen asks the Catalog for, through `/volumes` and ISBN lookups.
export interface CatalogAsk {
  // Undefined when the Catalog cannot say.
  volumes(isbn: string): Promise<Edition[] | undefined>;
  editions(isbns: string[]): Promise<Map<string, Edition>>;
}

// Fills `lines` and `editions` so collectedVolumes and otherEditionVolumes
// can answer for these follows: the followed Edition Lines; after a switch,
// the Editions of the Copies and the earlier lines; and the Editions of the
// Volumes from another edition. Asks only what is not there yet; a line the
// Catalog cannot give now is asked again on the next call.
export async function askCollected(follows: Follow[], library: Library, lines: Map<string, Edition[]>, editions: Map<string, Edition>, ask: CatalogAsk) {
  const askLines = (isbns: string[]) =>
    Promise.all(
      [...new Set(isbns)]
        .filter((isbn) => !lines.has(isbn))
        .map(async (isbn) => {
          const volumes = await ask.volumes(isbn).catch(() => undefined);
          if (volumes) lines.set(isbn, volumes);
        }),
    );
  await askLines(follows.map(({ anchorIsbn }) => anchorIsbn));
  if (follows.some((each) => fromVolume(each) > 1)) {
    await askEditions(library.copies.map(({ value }) => value.isbn), editions, ask);
    await askLines(
      follows.flatMap((each) => {
        const line = lines.get(each.anchorIsbn);
        const anchor = line && earlierAnchor(each, library, line, editions);
        return anchor ? [anchor] : [];
      }),
    );
  }
  for (const each of follows) {
    const volumes = collectedVolumes(each, library, lines, editions);
    if (volumes) await askOtherEditions(volumes, each, library, editions, ask);
  }
}

// Fills `editions` with what otherEditionVolumes needs for these Volumes.
export function askOtherEditions(volumes: Edition[], follow: Follow | undefined, library: Library, editions: Map<string, Edition>, ask: Pick<CatalogAsk, 'editions'>) {
  return askEditions(otherEditionIsbns(volumes, follow, library), editions, ask);
}

async function askEditions(isbns: string[], editions: Map<string, Edition>, ask: Pick<CatalogAsk, 'editions'>) {
  const unknown = [...new Set(isbns)].filter((isbn) => !editions.has(isbn));
  if (unknown.length > 0) for (const [isbn, edition] of await ask.editions(unknown)) editions.set(isbn, edition);
}

// The ISBN to ask `/volumes` for to get the Edition Line collected before a
// switch, or undefined when there is none (see collectedVolumes).
export function earlierAnchor(follow: Follow, library: Library, line: Edition[], editions: Editions): string | undefined {
  const from = fromVolume(follow);
  if (from === 1) return undefined;
  const inLine = new Set(line.map(({ isbn }) => isbn));
  const before = library.copies
    .flatMap(({ value }) => editions.get(value.isbn) ?? [])
    .filter((each) => isSeries(each.series, follow.series) && each.volume !== null && each.volume < from && !inLine.has(each.isbn))
    .sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
  return before[0]?.isbn;
}

// filled = owned and read, outlined on a grey fill = owned not read, outlined with the read
// mark = read not owned (borrowed, given away), dashed grey = not owned. A
// Volume after the latest one owned looks like a Missing Volume; the counts
// tell them apart. Upcoming Volumes get no spine (the page leaves them out,
// release.ts `inShops`); their tile comes with Release Reports (CORE-215).
export type SpineState = 'read' | 'owned' | 'read-not-owned' | 'not-owned';

export interface Spine {
  volume: number;
  state: SpineState;
  // The printing the reader owns, else the one they read, else its single
  // printing before an omnibus: what the Volume sheet shows and saves.
  edition: Edition;
}

export interface SeriesStanding {
  // Volumes, not Copies or printings.
  owned: number;
  read: number;
  missing: Edition[];
  // Whole numbers before the latest Volume owned that the Catalog has no
  // Edition of: not missing (no ISBN to buy), shown apart.
  unknown: number[];
  spines: Spine[];
}

// Where the reader stands in the Volumes of a Series. A Volume is read when
// the Work of one of its printings is; it can be read and not owned
// (borrowed): then it is not missing (glossary: Missing Volume). `others`:
// the Volumes from another edition (otherEditionVolumes); each is owned, its
// spine carries that Edition, and its Work says whether it is read.
export function seriesStanding(volumes: Edition[], library: Library, others: OtherEditions = none): SeriesStanding {
  const numbered = byVolume(volumes);
  const { owned, read } = ownedAndRead(numbered, library, others);
  return {
    owned: owned.length,
    read: read.length,
    missing: missingVolumes(volumes, library, others),
    unknown: unknownVolumes(numbered, owned),
    spines: numbered.map(([volume, printings]) => ({
      volume,
      state: spineState(owned.includes(volume), read.includes(volume)),
      edition:
        others.get(volume) ??
        printings.find((each) => isOwned(each, library)) ??
        printings.find((each) => currentStatus(each.work.id, library) === 'read') ??
        printings[0],
    })),
  };
}

// One entry of the Missing list on the Series page: a run of Missing Volumes
// ("1–12"), or one number the Catalog has no Edition of.
export interface MissingRange {
  first: number;
  last: number;
  unknown: boolean;
}

// The Missing list in Volume order: runs of Missing Volumes, and apart each
// number the Catalog lacks (each has its own sheet), which cuts a run.
export function missingRanges({ missing, unknown }: Pick<SeriesStanding, 'missing' | 'unknown'>): MissingRange[] {
  const known = missing.flatMap(({ volume }) => (volume === null ? [] : [{ volume, unknown: false }]));
  const listed = [...known, ...unknown.map((volume) => ({ volume, unknown: true }))].sort((a, b) => a.volume - b.volume);
  const ranges: MissingRange[] = [];
  for (const { volume, unknown: lacking } of listed) {
    const run = ranges.at(-1);
    if (run && !run.unknown && !lacking && run.last === volume - 1) run.last = volume;
    else ranges.push({ first: volume, last: volume, unknown: lacking });
  }
  return ranges;
}

// As Series Onboarding: a number from 1000 is likely a year read as a Volume,
// so it ends no range of gaps.
function unknownVolumes(numbered: [number, Edition[]][], owned: number[]): number[] {
  const latest = Math.max(0, ...owned.filter((volume) => volume < 1000));
  const known = new Set(numbered.map(([volume]) => volume));
  return Array.from({ length: Math.ceil(latest) - 1 }, (_, index) => index + 1).filter((volume) => !known.has(volume));
}

export function spineState(owned: boolean, read: boolean): SpineState {
  if (owned) return read ? 'read' : 'owned';
  return read ? 'read-not-owned' : 'not-owned';
}

// The numbers of the Volumes owned (a printing is, isOwned, or a Volume from
// another edition fills it) and read (the Work of a printing is; for a
// Volume from another edition, its own Work).
function ownedAndRead(numbered: [number, Edition[]][], library: Library, others: OtherEditions): { owned: number[]; read: number[] } {
  const isRead = (each: Edition) => currentStatus(each.work.id, library) === 'read';
  const having = (rule: (printings: Edition[], other: Edition | undefined) => boolean) =>
    numbered.filter(([volume, printings]) => rule(printings, others.get(volume))).map(([volume]) => volume);
  return {
    owned: having((printings, other) => other !== undefined || printings.some((each) => isOwned(each, library))),
    read: having((printings, other) => (other ? isRead(other) : printings.some(isRead))),
  };
}

// Series cover rule, shared by the Series page and the Library Series mode:
// the cover of Volume 1, else of the lowest Volume with a cover, else Volume 1
// (the lowest Volume), which shows the default cover. A printing with a cover
// wins, an omnibus too. Undefined when there is no Edition.
export function seriesCover<Volume extends Edition>(volumes: Volume[]): Volume | undefined {
  const printings = byVolume(volumes).flatMap(([, each]) => each);
  return printings.find(({ cover }) => cover) ?? printings[0] ?? volumes[0];
}

// The cover of the Series page: the printing the reader owns of the highest
// Volume they own (a Volume from another edition: that Edition), cover or
// not. Undefined when they own none (the page then uses seriesCover). Library
// Series mode keeps seriesCover.
export function latestOwned(volumes: Edition[], library: Library, others: OtherEditions = none): Edition | undefined {
  return byVolume(volumes)
    .flatMap(([volume, printings]) => others.get(volume) ?? printings.find((each) => isOwned(each, library)) ?? [])
    .at(-1);
}

// The Missing Volumes (glossary) of a Series: numbered Volumes before the
// latest one the reader owns, of which they own no printing and read none
// (a Volume read and not owned is not missing). One Edition per
// Volume, a single Volume before an omnibus; an omnibus that is the only
// printing of two Missing Volumes is listed once. A Volume counts as owned by
// ISBN or by Work (isOwned), so a Copy from another Edition Line of the Series
// with the same Work counts too, and so does a Volume from another edition
// (`others`, otherEditionVolumes).
export function missingVolumes(volumes: Edition[], library: Library, others: OtherEditions = none): Edition[] {
  return notOwnedNorRead(volumes, library, others, true);
}

// The numbered Volumes of an Edition Line that the reader does not own and has
// not read (To Buy): the Missing Volumes and every Volume after the latest one
// owned. A Volume read and not owned goes on To Buy only by hand. The caller
// leaves out the Upcoming Volumes first (release.ts `inShops`).
// One Edition per Volume, and `others`, as for missingVolumes.
export function notOwnedVolumes(volumes: Edition[], library: Library, others: OtherEditions = none): Edition[] {
  return notOwnedNorRead(volumes, library, others, false);
}

function notOwnedNorRead(volumes: Edition[], library: Library, others: OtherEditions, beforeLatest: boolean): Edition[] {
  const numbered = byVolume(volumes);
  const { owned, read } = ownedAndRead(numbered, library, others);
  const latest = beforeLatest ? Math.max(0, ...owned) : Infinity;
  const listed = numbered.filter(([volume]) => volume < latest && !owned.includes(volume) && !read.includes(volume)).map(([, printings]) => printings[0]);
  return [...new Set(listed)];
}

// Volumes from another edition (glossary, ADR 0010 amendment 2026-12-02 (2)):
// by Volume number of the collected Volumes `volumes`, the Edition from
// another Edition Line, or from no line, that fills it. Two ways:
// - the reader counted it: its ISBN is in the follow's `otherEditions`, they
//   still have a Copy of it, and it is a single Volume of the same Series and
//   of a number the line has. Of two for one number, the later one wins.
// - a Copy of it already owns a printing of the line by its Work (isOwned):
//   the Volume shows that Edition, with no question.
// A Volume owned in the line itself is never filled. `editions` holds the
// Catalog's Editions of these Copies (otherEditionIsbns); one it lacks fills
// nothing. The app never decides by Volume number alone: lines number their
// Volumes in other ways (box sets, Perfect Edition).
export function otherEditionVolumes(volumes: Edition[], follow: Follow | undefined, library: Library, editions: Editions): Map<number, Edition> {
  const inLine = new Set(volumes.map(({ isbn }) => isbn));
  const copies = library.copies.map(({ value }) => value);
  const filled = new Map<number, Edition>();
  const open = new Map(
    byVolume(volumes).filter(([, printings]) =>
      !copies.some((copy) => inLine.has(copy.isbn) && printings.some((each) => copy.isbn === each.isbn || copy.works.includes(each.work.id))),
    ),
  );
  for (const [volume, printings] of open) {
    const shared = copies.find((copy) => !inLine.has(copy.isbn) && editions.has(copy.isbn) && printings.some((each) => copy.works.includes(each.work.id)));
    if (shared) filled.set(volume, editions.get(shared.isbn)!);
  }
  for (const isbn of follow?.otherEditions ?? []) {
    const edition = editions.get(isbn);
    if (!edition || !copies.some((copy) => copy.isbn === isbn) || !countable(edition, follow?.series, inLine)) continue;
    if (open.has(edition.volumes[0])) filled.set(edition.volumes[0], edition);
  }
  return filled;
}

// An Edition that can be a Volume from another edition of a line: one
// Volume (no omnibus, no box set) of the Series, not in the line.
function countable(edition: Edition, series: string | undefined, inLine: ReadonlySet<string>): boolean {
  return series !== undefined && isSeries(edition.series, series) && edition.volumes.length === 1 && !inLine.has(edition.isbn);
}

// The ISBNs whose Editions otherEditionVolumes needs: the counted ones the
// reader still has a Copy of, and the Copies not in the line that share a
// Work with it.
export function otherEditionIsbns(volumes: Edition[], follow: Follow | undefined, library: Library): string[] {
  const inLine = new Set(volumes.map(({ isbn }) => isbn));
  const works = new Set(volumes.map(({ work }) => work.id));
  const owned = new Set(library.copies.map(({ value }) => value.isbn));
  const counted = (follow?.otherEditions ?? []).filter((isbn) => owned.has(isbn));
  const shared = library.copies.filter(({ value }) => !inLine.has(value.isbn) && value.works.some((work) => works.has(work))).map(({ value }) => value.isbn);
  return [...new Set([...counted, ...shared])];
}

// Quick Add: the Volume number to ask "Count it as Volume n of the line?"
// about, after the reader added a Copy of `edition`, or undefined. Only for
// a Followed Series, a single Volume from another line that is not counted
// yet, of a number the line has and the reader owns in no printing of it.
// `library` holds the new Copy: one that owns a printing by its Work asks nothing.
export function countQuestion(edition: Edition, follow: Follow | undefined, volumes: Edition[], library: Library): number | undefined {
  if (follow?.status !== 'following' || follow.otherEditions?.includes(edition.isbn)) return undefined;
  if (!countable(edition, follow.series, new Set(volumes.map(({ isbn }) => isbn)))) return undefined;
  const volume = edition.volumes[0];
  const printings = volumes.filter((each) => each.volumes.includes(volume));
  return printings.length > 0 && !printings.some((each) => isOwned(each, library)) ? volume : undefined;
}

// The Volume sheet: the reader's Copies that can count as Volume `volume` of
// the line, one per Edition, from the Catalog's Editions in `editions`.
export function otherEditionChoices(volume: number, volumes: Edition[], follow: Follow, library: Library, editions: Editions): Edition[] {
  const inLine = new Set(volumes.map(({ isbn }) => isbn));
  const isbns = new Set(library.copies.map(({ value }) => value.isbn));
  return [...isbns].flatMap((isbn) => {
    const edition = editions.get(isbn);
    return edition && countable(edition, follow.series, inLine) && edition.volumes[0] === volume ? [edition] : [];
  });
}

// The follow to save when the reader counts `edition` as a Volume of the
// line: it replaces the one counted for that Volume number, if any (by
// `editions`; an ISBN the device does not know stays, and the later one wins).
export function countOtherEdition(follow: Follow, edition: Edition, editions: Editions, now: Date): Follow {
  const volume = edition.volumes[0];
  const kept = (follow.otherEditions ?? []).filter((isbn) => isbn !== edition.isbn && editions.get(isbn)?.volumes[0] !== volume);
  return { ...follow, otherEditions: [...kept, edition.isbn], updatedAt: now.toISOString() };
}

// "Do not count it": the follow without that ISBN; with none left, no list.
export function uncountOtherEdition(follow: Follow, isbn: string, now: Date): Follow {
  const { otherEditions, ...rest } = follow;
  const kept = (otherEditions ?? []).filter((each) => each !== isbn);
  return { ...rest, ...(kept.length > 0 && { otherEditions: kept }), updatedAt: now.toISOString() };
}

// The printings of each numbered Volume, in Volume order, the ones with the
// fewest Volumes first: an omnibus is a printing of each of its Volumes.
function byVolume<Volume extends Edition>(volumes: Volume[]): [number, Volume[]][] {
  const numbered = new Map<number, Volume[]>();
  for (const each of volumes) {
    for (const volume of each.volumes) numbered.set(volume, [...(numbered.get(volume) ?? []), each]);
  }
  for (const printings of numbered.values()) printings.sort((a, b) => a.volumes.length - b.volumes.length);
  return [...numbered].sort(([a], [b]) => a - b);
}

// The follow to save when the reader follows the Series of `edition`, in its
// Edition Line. A dropped Series followed again keeps its Edition Line and
// its switch, and starts again now (`since`). Undefined when the Edition is in no Series.
export function followSeries(edition: Edition, current: Follow | undefined, now: Date): Follow | undefined {
  if (!edition.series) return undefined;
  const at = now.toISOString();
  // Followed again: Volumes out while it was dropped are not New (ADR 0023).
  if (current) return { ...current, status: 'following', updatedAt: at, since: current.status === 'following' ? current.since : at };
  return { series: edition.series.id, anchorIsbn: edition.isbn, status: 'following', updatedAt: at, since: at };
}

// Dropped Series (glossary): the record stays, with its Edition Line.
export function dropSeries(current: Follow, now: Date): Follow {
  return { ...current, status: 'dropped', updatedAt: now.toISOString() };
}

export type SwitchProblem = 'unknown' | 'other-series' | 'same-line' | 'no-volume';

// The follow to save when the reader collects the Series in the Edition Line
// of `edition` from its Volume on, or why not. `line` is the followed Edition
// Line. From Volume 1, the new line replaces the old one for every Volume.
export function switchLine(current: Follow, edition: Edition | undefined, line: Edition[], now: Date): { follow: Follow } | { problem: SwitchProblem } {
  if (!edition) return { problem: 'unknown' };
  if (!isSeries(edition.series, current.series)) return { problem: 'other-series' };
  if (line.some(({ isbn }) => isbn === edition.isbn)) return { problem: 'same-line' };
  if (edition.volume === null) return { problem: 'no-volume' };
  // The Volumes from another edition stay: the rule runs on each display.
  const follow: Follow = { series: current.series, anchorIsbn: edition.isbn, status: 'following', updatedAt: now.toISOString() };
  if (edition.volume > 1) follow.fromVolume = String(edition.volume);
  if (current.since) follow.since = current.since;
  if (current.dismissed) follow.dismissed = current.dismissed;
  if (current.otherEditions) follow.otherEditions = current.otherEditions;
  return { follow };
}

// Abandoning a Volume of a Followed Series suggests dropping the Series, but
// does not drop it (glossary: Dropped Series).
export function suggestsDrop(edition: Edition | undefined, chosen: Status, library: Library): boolean {
  const series = edition?.series;
  if (!series || chosen !== 'abandoned') return false;
  return library.follows.some(({ rkey, value }) => isSeries(series, rkey) && value.status === 'following');
}

// A book of the Library next to another in its Series: its Work and its
// Volumes (several for an omnibus), `volume` the first of them.
export interface SeriesNeighbour {
  work: string;
  volume: number;
  volumes: number[];
}

// The books before and after `work` in its Series, among the books of the
// Library (a Copy or a Reading Status): Previous and Next on the Book page.
// A gap is skipped; an omnibus stands for each of its Volumes. At one Volume
// number in two Edition Lines, the book of the same publisher comes first.
// None for a book with no Series or no Volume number.
export function seriesNeighbours(work: string, library: Library, editions: Editions): { previous?: SeriesNeighbour; next?: SeriesNeighbour } {
  const numbered = (each: string) => {
    const edition = workEdition(each, library, editions);
    const volumes = edition?.volumes.length ? edition.volumes : edition?.volume != null ? [edition.volume] : [];
    return edition?.series && volumes.length > 0 ? { work: each, volume: Math.min(...volumes), last: Math.max(...volumes), volumes, series: edition.series.id, publisher: edition.publisher } : undefined;
  };
  const book = numbered(work);
  if (!book) return {};
  const works = new Set([...library.copies.flatMap(({ value }) => value.works), ...library.readingStatuses.map(({ rkey }) => rkey)]);
  const others = [...works].flatMap((each) => (each === work ? [] : (numbered(each) ?? []))).filter(({ series }) => series === book.series);
  // The nearest first; then the same publisher; then by Work, so the choice never changes between two reads.
  const nearest = (candidates: typeof others, distance: (each: (typeof others)[number]) => number) =>
    candidates.sort((a, b) => distance(a) - distance(b) || Number(a.publisher !== book.publisher) - Number(b.publisher !== book.publisher) || a.work.localeCompare(b.work))[0];
  const shown = (found: (typeof others)[number] | undefined): SeriesNeighbour | undefined => found && { work: found.work, volume: found.volume, volumes: found.volumes };
  return {
    previous: shown(nearest(others.filter(({ last }) => last < book.volume), ({ last }) => book.volume - last)),
    next: shown(nearest(others.filter(({ volume }) => volume > book.last), ({ volume }) => volume - book.last)),
  };
}
