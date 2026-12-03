// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, test } from 'vitest';
import type { Edition } from '../lib/catalog/catalog';
import { saveCopy } from '../lib/library/copy';
import { memorySpace } from '../lib/library/memory-space.fake';
import type { NewList } from '../lib/library/new-list';
import type { ListedVolume } from '../lib/library/new-volumes';
import { saveReadingStatus, type Status } from '../lib/library/reading-status';
import { Home, type Sources } from './Home';

const edition = (isbn: string, title: string): Edition => ({
  isbn,
  title,
  volumeTitle: null,
  authors: [],
  publisher: null,
  language: null,
  format: null,
  cover: null,
  work: { id: `wd:Q${isbn.slice(-6)}`, title },
  series: null,
  volumes: [],
  volume: null,
  sources: ['BnF'],
  fetchedAt: '2026-11-01T00:00:00.000Z',
});
const dune = edition('9782266320481', 'Dune');
const horde = edition('9782070464234', 'La Horde du Contrevent');
const asterix = edition('9782864976165', 'Astérix');
const fondation = edition('9782070360536', 'Fondation');
const catalog = [dune, horde, asterix, fondation];

// The reader owns `owned`, added one day apart in this order, and gives `statuses` to some Works.
// `fresh`: the New Volumes the server lists.
async function homeScreen(owned: Edition[], statuses: [Edition, Status][] = [], fresh: ListedVolume[] = []) {
  const { space } = memorySpace();
  for (const [day, each] of owned.entries()) await saveCopy(space, { isbn: each.isbn, works: [each.work.id], createdAt: `2026-11-0${day + 1}T00:00:00.000Z` });
  for (const [each, status] of statuses) await saveReadingStatus(space, { work: each.work.id, isbn: each.isbn, status, updatedAt: '2026-11-09T00:00:00.000Z' });
  const sources: Sources = {
    open: () => Promise.resolve(space),
    editions: (isbns) => Promise.resolve(new Map(catalog.filter((each) => isbns.includes(each.isbn)).map((each) => [each.isbn, each]))),
    newList: (): Promise<NewList> => Promise.resolve({ list: { asOf: '2026-12-01T12:00:00.000Z', new: fresh, upcoming: [] }, kept: false }),
  };
  render(<Home sources={sources} />);
}

const titlesIn = (region: HTMLElement) => within(region).getAllByRole('link').map((link) => link.querySelector('.home-book-title')?.textContent);

afterEach(cleanup);

describe('Home screen', () => {
  test('shows the Editions kept on the device at once, then a newer Edition the Catalog gives after', async () => {
    const { space } = memorySpace();
    await saveCopy(space, { isbn: dune.isbn, works: [dune.work.id], createdAt: '2026-11-01T00:00:00.000Z' });
    let update: ((editions: Map<string, Edition>) => void) | undefined;
    const sources: Sources = {
      open: () => Promise.resolve(space),
      editions: (_, updated) => {
        update = updated;
        return Promise.resolve(new Map([[dune.isbn, dune]]));
      },
      newList: () => Promise.resolve(undefined),
    };
    render(<Home sources={sources} />);
    const section = await screen.findByRole('region', { name: 'Owned, not read yet' });
    expect(titlesIn(section)).toEqual(['Dune']);

    update?.(new Map([[dune.isbn, { ...dune, title: 'Dune (new edition)' }]]));

    expect(await screen.findAllByText('Dune (new edition)')).not.toHaveLength(0);
  });

  test('a reader with three Owned-Unread books sees them, the last added first, each opening its Book page', async () => {
    await homeScreen([dune, horde, asterix]);

    const section = await screen.findByRole('region', { name: 'Owned, not read yet' });
    expect(titlesIn(section)).toEqual(['Astérix', 'La Horde du Contrevent', 'Dune']);
    expect(within(section).getByRole('link', { name: 'Dune' }).getAttribute('href')).toBe('/book?work=wd%3AQ320481');
  });

  test('a section with nothing to show is hidden: no book being read, no Reading now', async () => {
    await homeScreen([dune]);

    await screen.findByRole('region', { name: 'Owned, not read yet' });
    expect(screen.queryByRole('region', { name: 'Reading now' })).toBeNull();
    expect(screen.queryByText('New & upcoming')).toBeNull();
  });

  test('Owned-Unread comes first, then Reading now', async () => {
    await homeScreen([dune, horde], [[horde, 'reading'], [fondation, 'reading']]);

    const regions = await screen.findAllByRole('region');
    expect(regions.map((region) => within(region).getByRole('heading').textContent)).toEqual(['Owned, not read yet', 'Reading now']);
    expect(titlesIn(regions[0])).toEqual(['Dune']);
    expect(titlesIn(regions[1])).toEqual(['Fondation', 'La Horde du Contrevent']);
  });

  test('an empty Library: a card with Check a book, the main action, no section and no card of the year', async () => {
    await homeScreen([]);

    const link = await screen.findByRole('link', { name: 'Check a book' });
    expect(link.getAttribute('href')).toBe('/check');
    expect(screen.queryAllByRole('region')).toEqual([]);
    expect(screen.queryAllByRole('heading')).toEqual([]);
    expect(screen.queryByRole('link', { name: /Statistics/ })).toBeNull();
  });
});

describe('New Volumes on Home (ADR 0023)', () => {
  const fresh = (volume: number): ListedVolume => ({
    isbn: `979109999901${volume}`,
    work: `wd:Q200000${volume}`,
    title: 'Blacksad',
    series: 'Blacksad',
    volume,
    follow: 'wd:Q1000001',
    releaseDay: null,
    year: 2026,
    cover: null,
  });

  test('the count and up to 3 covers, first, in a link to New & upcoming', async () => {
    await homeScreen([dune], [], [5, 4, 3, 2].map(fresh));

    const section = await screen.findByRole('region', { name: 'New Volumes' });
    const link = within(section).getByRole('link', { name: /4 New Volumes/ });
    expect(link.getAttribute('href')).toBe('/new');
    expect(link.querySelectorAll('.book-cover')).toHaveLength(3);
    expect(screen.getAllByRole('region')[0]).toBe(section);
  });

  // A Release Report counts only once confirmed (glossary): New & upcoming and
  // the Series page show an Unconfirmed one, with its mark.
  test('a Volume only Unconfirmed reports say is not counted, the reader\'s own or another reader\'s', async () => {
    const unconfirmed = { unconfirmed: true as const };
    await homeScreen([dune], [], [fresh(5), { ...fresh(4), ...unconfirmed }, { ...fresh(3), ...unconfirmed }]);

    const section = await screen.findByRole('region', { name: 'New Volumes' });
    expect(within(section).getByRole('link', { name: /1 New Volume\b/ })).toBeTruthy();
  });

  test('only Volumes that Unconfirmed reports say: no section', async () => {
    await homeScreen([dune], [], [{ ...fresh(4), unconfirmed: true }]);

    await screen.findByRole('region', { name: 'Owned, not read yet' });
    expect(screen.queryByRole('region', { name: 'New Volumes' })).toBeNull();
  });

  test('none: no section', async () => {
    await homeScreen([dune]);

    await screen.findByRole('region', { name: 'Owned, not read yet' });
    expect(screen.queryByRole('region', { name: 'New Volumes' })).toBeNull();
  });
});

describe('The card of the year', () => {
  const year = new Date().getFullYear();

  test('under Reading now, "read" and "added" of the current year, a link to Statistics', async () => {
    const { space } = memorySpace();
    await saveCopy(space, { isbn: dune.isbn, works: [dune.work.id], createdAt: '2026-11-01T00:00:00.000Z', acquiredAt: `${year}-02-01T00:00:00.000Z` });
    await saveCopy(space, { isbn: horde.isbn, works: [horde.work.id], createdAt: '2026-11-01T00:00:00.000Z', acquiredAt: `${year}-03-01T00:00:00.000Z` });
    await saveReadingStatus(space, { work: dune.work.id, isbn: dune.isbn, status: 'read', updatedAt: '2026-11-09T00:00:00.000Z', finishedAt: `${year}-04-01T00:00:00.000Z` });
    await saveReadingStatus(space, { work: horde.work.id, isbn: horde.isbn, status: 'reading', updatedAt: '2026-11-09T00:00:00.000Z' });
    render(<Home sources={{ open: () => Promise.resolve(space), editions: () => Promise.resolve(new Map()), newList: () => Promise.resolve(undefined) }} />);

    const card = await screen.findByRole('link', { name: new RegExp(`Statistics`) });
    expect(card.getAttribute('href')).toBe('/statistics');
    expect(card.textContent).toContain(String(year));
    expect(within(card).getByText('Read').nextElementSibling?.textContent).toBe('1');
    expect(within(card).getByText('Added').nextElementSibling?.textContent).toBe('2');
    const reading = screen.getByRole('region', { name: 'Reading now' });
    expect(reading.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('every Work read: the card of the year alone, no empty card', async () => {
    await homeScreen([dune], [[dune, 'read']]);

    await screen.findByRole('link', { name: /Statistics/ });
    expect(screen.queryByText('Nothing here yet.')).toBeNull();
    expect(screen.queryAllByRole('region')).toEqual([]);
  });
});
