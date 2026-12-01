// When a Volume is in shops (ADR 0023). An Upcoming Volume has a release day
// after `today` (`YYYY-MM-DD`), or only a BnF announcement and no day ("date
// not known"). Browser-safe: no import.
import type { Edition } from './catalog.ts';

export function isUpcoming(edition: Pick<Edition, 'releaseDay' | 'announced'>, today: string): boolean {
  return edition.releaseDay ? edition.releaseDay > today : edition.announced === true;
}

// The Editions in shops on `today`: To Buy and the Series page leave out the
// Upcoming Volumes, which only New & upcoming shows (glossary: To Buy).
export function inShops<Each extends Pick<Edition, 'releaseDay' | 'announced'>>(editions: Each[], today: string): Each[] {
  return editions.filter((edition) => !isUpcoming(edition, today));
}
