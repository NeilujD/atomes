import { describe, expect, test } from 'vitest';
import type { Catalog, Edition } from '../catalog/catalog';
import { followCollection, type Follow } from '../library/follow';
import { dismissVolume, type NewAndUpcoming } from '../library/new-volumes';
import type { AccountId } from './accounts';
import { createLibraryStore } from './library-store';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { handleNewRequest, launchDay } from './new-volumes-api';

const reader = 'account-reader' as AccountId;
const other = 'account-other' as AccountId;
const blacksad = { id: 'wd:Q1000001', title: 'Blacksad', sameAs: [] };
const isbns = ['9791099999016', '9791099999023'];
const volume = (n: number, change: Partial<Edition> = {}): Edition => ({
  isbn: isbns[n - 1],
  title: 'Blacksad',
  volumeTitle: null,
  authors: [],
  publisher: 'Dargaud',
  language: 'fre',
  format: null,
  cover: null,
  work: { id: `wd:Q200000${n}`, title: `Blacksad ${n}` },
  series: blacksad,
  volumes: [n],
  volume: n,
  year: 2026,
  sources: ['BnF'],
  fetchedAt: '2026-11-06T10:00:00.000Z',
  ...change,
});
// Volume 1 was in the Catalog before the watch; Volume 2 came out on 27 November.
const line = [volume(1), volume(2, { releaseDay: '2026-11-27', knownAt: '2026-11-28' })];
const catalog: Pick<Catalog, 'lookup' | 'volumes'> = {
  lookup: (isbn) => Promise.resolve(line.some((each) => each.isbn === isbn) ? { found: line.find((each) => each.isbn === isbn)! } : { notFound: true }),
  volumes: () => Promise.resolve({ volumes: line, fillFailed: false }),
};
const now = () => new Date('2026-12-01T12:00:00.000Z');
const follow = (change: Partial<Follow> = {}): Follow => ({
  series: blacksad.id,
  anchorIsbn: isbns[0],
  status: 'following',
  updatedAt: '2026-11-20T09:00:00.000Z',
  since: '2026-11-20T09:00:00.000Z',
  ...change,
});

function setup(launch = '2026-11-15') {
  const db = openDatabase(':memory:', librarySteps);
  const library = createLibraryStore(db);
  const ask = async (account: AccountId, method = 'GET') => {
    const response = await handleNewRequest(new Request('http://atomes.test/api/new', { method }), { account, library, catalog, launchDay: launch, now });
    return { status: response.status, body: (await response.json()) as NewAndUpcoming };
  };
  return { db, library, ask };
}

describe('GET /api/new', () => {
  test('gives the New Volumes of the reader, computed from the Library the instance stores, and none of another Account', async () => {
    const { library, ask } = setup();
    library.put(reader, followCollection, blacksad.id, { $type: followCollection, ...follow() });

    const mine = await ask(reader);
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ asOf: now().toISOString(), upcoming: [] });
    expect(mine.body.new.map(({ isbn }) => isbn)).toEqual([isbns[1]]);
    expect((await ask(other)).body.new).toEqual([]);
  });

  test('a Volume dismissed on one device is no longer New when another device asks', async () => {
    const { library, ask } = setup();
    library.put(reader, followCollection, blacksad.id, { $type: followCollection, ...follow() });

    // The first device saves the follow record through the Library API.
    library.put(reader, followCollection, blacksad.id, { $type: followCollection, ...dismissVolume(follow(), 2, now()) });

    expect((await ask(reader)).body.new).toEqual([]);
  });

  test('an old follow record with no since counts from the launch day of the instance', async () => {
    const before = setup('2026-11-28');
    before.library.put(reader, followCollection, blacksad.id, { $type: followCollection, ...follow({ since: undefined }) });
    const after = setup('2026-11-01');
    after.library.put(reader, followCollection, blacksad.id, { $type: followCollection, ...follow({ since: undefined }) });

    expect((await before.ask(reader)).body.new).toEqual([]);
    expect((await after.ask(reader)).body.new.map(({ isbn }) => isbn)).toEqual([isbns[1]]);
  });

  test('only answers GET', async () => {
    expect((await setup().ask(reader, 'POST')).status).toBe(405);
  });
});

describe('the launch day of New Volumes', () => {
  test('is the day this version first started on the instance, and stays', () => {
    const { db } = setup();
    const first = launchDay(db, new Date('2030-01-01T00:00:00.000Z'));

    expect(first).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(first).not.toBe('2030-01-01');
    expect(launchDay(db, new Date('2031-01-01T00:00:00.000Z'))).toBe(first);
  });

  test('after a reset emptied the file, the next day asked becomes the launch day', () => {
    const { db } = setup();
    db.exec('delete from launch_day');

    expect(launchDay(db, new Date('2030-01-01T00:00:00.000Z'))).toBe('2030-01-01');
    expect(launchDay(db, new Date('2031-01-01T00:00:00.000Z'))).toBe('2030-01-01');
  });
});
