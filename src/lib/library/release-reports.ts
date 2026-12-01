// Release Reports in an Edition Line (ADR 0023, glossary): what the reports a
// reader may see change in the Volumes of the line. Pure: no Space, no network.
import type { Edition } from '../catalog/catalog';
import type { ShownReport } from '../catalog/release-reports';

// An Edition of the line as the reports leave it. `unconfirmed`: only
// Unconfirmed reports say it; it sends no push. `othersOnly`: and none of them
// is the reader's own (the Experimental switch of Settings shows them): only
// New & upcoming lists it, never Home or To Buy.
export type Reported = Edition & { unconfirmed?: true; othersOnly?: true };

// The Volumes of the line with the reports laid over them. A report is about
// the Edition of its ISBN, else of its Volume number. A Volume the Catalog
// stores is never Unconfirmed: only a confirmed or approved report changes
// it, and only its day when BnF gave none (the latest report wins). A report
// of a Volume the Catalog does not have yet adds it to the line, Unconfirmed
// until a report of it is confirmed (an ISBN-less "Announced" has no ISBN).
export function withReports(line: Edition[], reports: ShownReport[]): Reported[] {
  const about = new Map<Edition | number, ShownReport[]>();
  for (const report of reports) {
    const target = line.find(({ isbn }) => isbn === report.isbn) ?? line.find(({ volumes }) => volumes.includes(report.volume)) ?? report.volume;
    about.set(target, [...(about.get(target) ?? []), report]);
  }
  const reported = new Map<Edition, Reported>();
  const added: Reported[] = [];
  for (const [target, each] of about) {
    const counted = each.filter(({ state }) => state !== 'unconfirmed');
    const tier = [...(counted.length > 0 ? counted : each)].sort((a, b) => b.reportedAt.localeCompare(a.reportedAt) || b.id - a.id);
    const latest = tier[0];
    const othersOnly = each.some(({ mine }) => mine) ? {} : { othersOnly: true as const };
    const unconfirmed = counted.length > 0 ? {} : { unconfirmed: true as const, ...othersOnly };
    if (typeof target !== 'number') {
      if (!target.releaseDay && counted.length > 0) reported.set(target, { ...target, releaseDay: latest.day });
      continue;
    }
    const isbn = tier.find((report) => report.isbn)?.isbn ?? '';
    added.push({ ...addedVolume(line, target, isbn, latest), ...unconfirmed });
  }
  return [...line.map((edition) => reported.get(edition) ?? edition), ...added];
}

// A Volume only reports know: the Series and publisher of the line, no cover.
function addedVolume(line: Edition[], volume: number, isbn: string, report: ShownReport): Edition {
  const known = line[0];
  return {
    isbn,
    title: known?.series?.title ?? known?.title ?? '',
    volumeTitle: null,
    authors: known?.authors ?? [],
    publisher: known?.publisher ?? null,
    language: known?.language ?? null,
    format: null,
    cover: null,
    work: { id: isbn ? `isbn:${isbn}` : `report:${report.id}`, title: known?.series?.title ?? '' },
    series: known?.series ?? null,
    volumes: [volume],
    volume,
    releaseDay: report.day,
    sources: [],
    fetchedAt: report.reportedAt,
  };
}
