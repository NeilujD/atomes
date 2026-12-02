// Reads UNIMARC records in MARCXML, as BnF SRU (`unimarcXchange`, prefixed
// tags) and SUDOC (`<ppn>.xml`, plain tags) serve them. The records are flat
// lists of datafields, so a few regular expressions are enough.
import type { Facts, SourceName } from './facts.ts';
import { seriesKey, volumeNumbers } from './facts.ts';

type Field = { tag: string; subfields: [code: string, value: string][] };
export type UnimarcRecord = Field[];

const tagName = (name: string) => `<(?:[\\w-]+:)?${name}\\b`;
const closeTag = (name: string) => `</(?:[\\w-]+:)?${name}>`;
const recordPattern = new RegExp(`${tagName('record')}[^>]*>([\\s\\S]*?)${closeTag('record')}`, 'g');
const fieldPattern = new RegExp(`${tagName('datafield')}([^>]*)>([\\s\\S]*?)${closeTag('datafield')}`, 'g');
const subfieldPattern = new RegExp(`${tagName('subfield')}[^>]*\\bcode="(.)"[^>]*>([\\s\\S]*?)${closeTag('subfield')}`, 'g');

export function unimarcRecords(xml: string): UnimarcRecord[] {
  return [...xml.matchAll(recordPattern)].map(([, body]) =>
    [...body.matchAll(fieldPattern)].map(([, attributes, content]) => ({
      tag: /\btag="(\d{3})"/.exec(attributes)?.[1] ?? '',
      subfields: [...content.matchAll(subfieldPattern)].map(([, code, value]): [string, string] => [code, text(value)]),
    })),
  );
}

// XML entities, then the BnF non-sorting markers around leading articles
// (U+0088/U+0089 and U+0098/U+009C, e.g. "\u0098Les \u009cLégendaires").
function text(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal: string) => String.fromCodePoint(Number(decimal)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/[\u0088\u0089\u0098\u009c]/g, '')
    .trim();
}

export function subfield(record: UnimarcRecord, tag: string, code: string): string | undefined {
  for (const field of record.filter((f) => f.tag === tag)) {
    const value = field.subfields.find(([c, v]) => c === code && v)?.[1];
    if (value) return value;
  }
  return undefined;
}

// The ISBN-13s of a record (field 010 `$a`), ISBN-10s converted.
export function isbns(record: UnimarcRecord): string[] {
  return record
    .filter((f) => f.tag === '010')
    .flatMap((f) => f.subfields.filter(([c]) => c === 'a').map(([, v]) => v.replace(/[\s-]/g, '').toUpperCase()))
    .map((isbn) => (/^\d{9}[\dX]$/.test(isbn) ? isbn10To13(isbn) : isbn));
}

export function isbn10To13(isbn10: string): string {
  const body = `978${isbn10.slice(0, 9)}`;
  const sum = [...body].reduce((total, digit, i) => total + Number(digit) * (i % 2 === 0 ? 1 : 3), 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

// The record for this ISBN. A source can answer with other Editions (SUDOC's
// isbn2ppn sometimes lists an older one first), so the ISBN must match.
// BnF sometimes gives one ISBN to two books (2-87695-205-X: a 90-page Comics
// USA album and Dragon Ball 1, ca 182 p.): the one with the most pages counts
// (ADR 0010, amendment 2026-12-02); the first on a tie.
export function recordFor(records: UnimarcRecord[], isbn: string): UnimarcRecord | undefined {
  const pages = (record: UnimarcRecord) => pageCount(record) ?? 0;
  return records.filter((record) => isbns(record).includes(isbn)).reduce<UnimarcRecord | undefined>((best, record) => (!best || pages(record) > pages(best) ? record : best), undefined);
}

// The year of publication (214 `$d`, else 210 `$d`), e.g. "DL 2013" → 2013.
export function publishedYear(record: UnimarcRecord): number | undefined {
  const year = /\d{4}/.exec(subfield(record, '214', 'd') ?? subfield(record, '210', 'd') ?? '')?.[0];
  return year ? Number(year) : undefined;
}

// The release day (spike 0007): some records print it as `DD/MM/YYYY` in 214
// or 210 `$d` (One Piece 113: "23/09/2026"); most give the year only. As
// `YYYY-MM-DD`; undefined for no day or an impossible one. Never the day of
// the record (100 `$a`): that is not a release day (ADR 0023).
export function releaseDay(record: UnimarcRecord): string | undefined {
  for (const tag of ['214', '210']) {
    const [, day, month, year] = /\b(\d{2})\/(\d{2})\/(\d{4})\b/.exec(subfield(record, tag, 'd') ?? '') ?? [];
    if (!year) continue;
    const iso = `${year}-${month}-${day}`;
    const date = new Date(`${iso}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : undefined;
  }
  return undefined;
}

// A BnF "Actualité de l'édition" record (spike 0007): BnF's reading-room copy
// of a new book, often made a few days before release, mostly with no day.
// Other 930 fields name other copies.
const isAnnouncement = (record: UnimarcRecord) =>
  record.some((f) => f.tag === '930' && f.subfields.some(([code, value]) => code === 'a' && /actualit[ée] de l.[ée]dition/i.test(value)));

// The `$c` of the first 214, else 210, that has one. A joint imprint names
// each publisher of that field ("Comics-USA / Glénat"): it is either one
// (lines.ts, samePublisher). Another field may be the printer ("Impr. Pollina").
function publisherOf(record: UnimarcRecord): string | undefined {
  for (const tag of ['214', '210'])
    for (const field of record.filter((f) => f.tag === tag)) {
      const names = field.subfields.filter(([c, v]) => c === 'c' && v).map(([, v]) => v);
      if (names.length > 0) return [...new Set(names)].join(' / ');
    }
  return undefined;
}

// The page count in 215 `$a`: the first numbers before "p.", "p" or "pages",
// added up when there are several ("2 vol. (181, 208 p.)", "12, 180 p."); an
// estimate counts ("non paginé [ca 200] p."). Plates and fold-outs after it
// ("-[4] dépl.") do not. "1 vol.", "Shonen manga" or a DVD have none.
const pagesPattern = /(\d+(?:\s*,\s*\d+)*)\s*\]?\s*p(?:ages?)?(?![\p{L}])/iu;

function pageCount(record: UnimarcRecord): number | undefined {
  for (const field of record.filter((f) => f.tag === '215')) {
    for (const [code, value] of field.subfields) {
      const numbers = code === 'a' ? pagesPattern.exec(value)?.[1] : undefined;
      const pages = numbers?.split(',').reduce((sum, each) => sum + Number(each), 0);
      if (pages) return pages;
    }
  }
  return undefined;
}

// A title that holds the Volume, as records made before publication have it:
// "One Piece - Édition originale - Tome 113", "Spy x Family - Tome 16",
// "Dragon Ball Super - Tomes 1-2".
const volumeInTitle = /^(.+?)\s+-\s+(?:.+\s+-\s+)?(?:tomes?|t\.|vol(?:ume)?s?\.?)\s*(\d+(?:[.,]\d+)?(?:\s*(?:-|–|à|&|et)\s*\d+)?)$/i;

// 461 is the Series link (`$t` title, `$v` number, `$0` BnF Series record).
// 225 and 410 are publisher collections (Folio, Pika Shônen), not Series.
// Recent records often have no 461 yet (One Piece 112, Spy x Family 16): then a
// Volume number in 200 `$h` means "Volume <h> of the Series named <200 $a>",
// and so does a title ending in "- Tome <n>". With a 461 of another title, that
// number counts the parts of one story, not the Volumes of the Series: "Le
// cauchemar d'Innsmouth, Tome 1" in Les chefs-d'oeuvre de Lovecraft. The
// story and its tome then name the Volume, as 200 `$i` does.
export function unimarcFacts(record: UnimarcRecord, source: SourceName): Facts {
  const authors = record
    .filter((f) => f.tag === '700' || f.tag === '701')
    .map((f) => {
      const part = (code: string) => f.subfields.find(([c]) => c === code)?.[1] ?? '';
      return `${part('b')} ${part('a')}`.trim();
    })
    .filter(Boolean);
  const title = subfield(record, '200', 'a');
  const inTitle = title ? volumeInTitle.exec(title) : null;
  const linked = subfield(record, '461', 't');
  const ofLinked = (named: string | undefined) => !linked || (named !== undefined && seriesKey(named) === seriesKey(linked));
  const [number, tome] = [subfield(record, '461', 'v'), subfield(record, '200', 'h')];
  const storyTome = title && tome && !number && !ofLinked(title) ? `${title}, ${tome}` : undefined;
  const volumes = [number, ofLinked(title) ? tome : undefined, ofLinked(inTitle?.[1]) ? inTitle?.[2] : undefined]
    .map(volumeNumbers)
    .find((each) => each.length > 0);
  const seriesTitle = linked ?? (volumes ? (inTitle ? inTitle[1] : title) : undefined);
  const bnfSeries = source === 'BnF' ? subfield(record, '461', '0') : undefined;
  return {
    source,
    title,
    volumeTitle: subfield(record, '200', 'i') ?? storyTome,
    authors,
    publisher: publisherOf(record),
    language: subfield(record, '101', 'a'),
    format: subfield(record, '215', 'd'),
    series: seriesTitle ? { title: seriesTitle, bnfId: bnfSeries } : undefined,
    volumes,
    year: publishedYear(record),
    releaseDay: releaseDay(record),
    announcement: source === 'BnF' && isAnnouncement(record) ? true : undefined,
    pages: pageCount(record),
  };
}
