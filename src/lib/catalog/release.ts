// When a Volume is in shops (ADR 0023). An Upcoming Volume has a release day
// after `today` (`YYYY-MM-DD`), or only a BnF announcement and no day ("date
// not known") for at most `announcedDays` after the Catalog learned of it
// (amendment 2026-12-01). Browser-safe: no import.
import type { Edition } from './catalog.ts';

export const announcedDays = 90;
const dayMs = 24 * 60 * 60 * 1000;

type Released = Pick<Edition, 'releaseDay' | 'announced' | 'knownAt'>;

export function isUpcoming(edition: Released, today: string): boolean {
  if (edition.releaseDay) return edition.releaseDay > today;
  if (edition.announced !== true) return false;
  return !edition.knownAt || Date.parse(today) - Date.parse(edition.knownAt) <= announcedDays * dayMs;
}

// The Editions in shops on `today`: To Buy and the Series page leave out the
// Upcoming Volumes, which only New & upcoming shows (glossary: To Buy).
export function inShops<Each extends Released>(editions: Each[], today: string): Each[] {
  return editions.filter((edition) => !isUpcoming(edition, today));
}
