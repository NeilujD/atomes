import { describe, expect, test } from 'vitest';
import type { Catalog, Edition } from '../catalog/catalog';
import type { ReleaseReports, ShownReport } from '../catalog/release-reports';
import { followCollection, type Follow } from '../library/follow';
import { dismissVolume, markedNew, pushed, type NewAndUpcoming } from '../library/new-volumes';
import type { AccountId } from './accounts';
import { createLibraryStore } from './library-store';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { handleNewRequest, launchDay } from './new-volumes-api';

const reader = 'account-reader' as AccountId;
const other = 'account-other' as AccountId;
const blacksad = { id: 'wd:Q1000001', title: 'Blacksad', sameAs: [] };
const isbns = ['9791099999016', '9791099999023', '9791099999030', '9791099999047'];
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
const stored = [volume(1), volume(2, { releaseDay: '2026-11-27', knownAt: '2026-11-28' })];
const line: Edition[] = [];
// The Release Reports of the line, each with the Account that made it; an
// Unconfirmed one shows only to its reporter, and to a reader who turned on
// the Experimental switch (release-reports.test.ts).
type Kept = Omit<ShownReport, 'mine'> & { account: AccountId };
const keptReports: Kept[] = [];
const reports: Pick<ReleaseReports, 'visible'> = {
  visible: (_anchor, viewer) =>
    keptReports
      .filter(({ state, account }) => state !== 'unconfirmed' || account === viewer.account || viewer.othersUnconfirmed)
      .map(({ account, ...each }) => ({ ...each, mine: account === viewer.account })),
};
const catalog: Pick<Catalog, 'stored' | 'volumes'> & { reports: typeof reports } = {
  stored: (isbn) => line.find((each) => each.isbn === isbn),
  volumes: () => Promise.resolve({ volumes: line, fillFailed: false }),
  reports,
};
const report = (change: Partial<Kept>): Kept => ({
  id: keptReports.length + 1,
  account: other,
  kind: 'out',
  volume: 3,
  isbn: isbns[2],
  day: '2026-11-30',
  state: 'confirmed',
  reportedAt: '2026-11-30T10:00:00.000Z',
  ...change,
});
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
  keptReports.splice(0);
  line.splice(0, line.length, ...stored);
  const db = openDatabase(':memory:', librarySteps);
  const library = createLibraryStore(db);
  const ask = async (account: AccountId, method = 'GET', { othersUnconfirmed = false } = {}) => {
    const response = await handleNewRequest(new Request('http://atomes.test/api/new', { method }), { account, library, catalog, launchDay: launch, now, othersUnconfirmed });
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

describe('Release Reports (ADR 0023)', () => {
  function following() {
    const it = setup();
    it.library.put(reader, followCollection, blacksad.id, { $type: followCollection, ...follow() });
    return it;
  }

  test('a confirmed "It\'s out" with no Edition in the Catalog yet is a New Volume for every follower', async () => {
    const { ask } = following();
    keptReports.push(report({ state: 'confirmed' }));

    const { body } = await ask(reader);

    expect(body.new.map(({ isbn, volume, releaseDay }) => ({ isbn, volume, releaseDay }))).toEqual([
      { isbn: isbns[2], volume: 3, releaseDay: '2026-11-30' },
      { isbn: isbns[1], volume: 2, releaseDay: '2026-11-27' },
    ]);
    expect(body.new[0]).toMatchObject({ series: 'Blacksad', work: `isbn:${isbns[2]}`, follow: blacksad.id });
    expect(body.new[0].unconfirmed).toBeUndefined();
  });

  test('an approved "Announced" shows under Upcoming, with its day, ISBN or not', async () => {
    const { ask } = following();
    keptReports.push(report({ state: 'approved', kind: 'announced', isbn: null, day: '2027-01-20' }));

    const { body } = await ask(reader);

    expect(body.upcoming).toEqual([expect.objectContaining({ isbn: null, work: null, volume: 3, releaseDay: '2027-01-20' })]);
  });

  test('an Unconfirmed report shows only to its reporter, marked, and sends no push', async () => {
    const { library, ask } = following();
    library.put(other, followCollection, blacksad.id, { $type: followCollection, ...follow() });
    keptReports.push(report({ state: 'unconfirmed', account: reader }));

    const mine = (await ask(reader)).body;
    const theirs = (await ask(other)).body;

    expect(mine.new.find(({ volume }) => volume === 3)).toMatchObject({ unconfirmed: true });
    expect(pushed(mine).map(({ volume }) => volume)).toEqual([2]);
    expect(markedNew(mine).map(({ volume }) => volume)).toEqual([2]);
    expect(theirs.new.map(({ volume }) => volume)).toEqual([2]);
  });

  test('with the Experimental switch on, another reader\'s Unconfirmed report shows to a follower, marked, and sends no push', async () => {
    const { ask } = following();
    keptReports.push(report({ state: 'unconfirmed', account: other }));

    const off = (await ask(reader)).body;
    const on = (await ask(reader, 'GET', { othersUnconfirmed: true })).body;

    expect(off.new.map(({ volume }) => volume)).toEqual([2]);
    expect(on.new.find(({ volume }) => volume === 3)).toMatchObject({ unconfirmed: true });
    expect(markedNew(on).map(({ volume }) => volume)).toEqual([2]);
    expect(pushed(on).map(({ volume }) => volume)).toEqual([2]);
  });

  test('the BnF release day wins over a reported day', async () => {
    const { ask } = following();
    keptReports.push(report({ volume: 2, isbn: isbns[1], day: '2026-11-21' }));

    expect((await ask(reader)).body.new.map(({ releaseDay }) => releaseDay)).toEqual(['2026-11-27']);
  });

  test('with no BnF day, the latest report gives the day', async () => {
    const { ask } = following();
    keptReports.push(
      report({ day: '2026-11-25', reportedAt: '2026-11-29T10:00:00.000Z' }),
      report({ isbn: null, kind: 'announced', day: '2026-11-28', reportedAt: '2026-11-30T10:00:00.000Z' }),
      report({ day: '2026-11-26', reportedAt: '2026-11-29T12:00:00.000Z', state: 'approved' }),
    );

    expect((await ask(reader)).body.new.find(({ volume }) => volume === 3)).toMatchObject({ releaseDay: '2026-11-28', isbn: isbns[2] });
  });

  // The watch stored Volume 4 on 29 November, with only its year.
  const yearOnly = () => line.push(volume(4, { knownAt: '2026-11-29' }));

  test('an Unconfirmed report never marks Unconfirmed, hides or moves a Volume the Catalog stores', async () => {
    const { ask } = following();
    yearOnly();
    keptReports.push(
      report({ state: 'unconfirmed', account: reader, volume: 4, isbn: isbns[3], day: '2026-11-29' }),
      report({ state: 'unconfirmed', account: other, kind: 'announced', volume: 4, isbn: null, day: '2027-02-01', reportedAt: '2026-11-30T12:00:00.000Z' }),
    );

    const { body } = await ask(reader, 'GET', { othersUnconfirmed: true });

    expect(body.upcoming).toEqual([]);
    expect(body.new.map(({ volume: n, releaseDay, unconfirmed }) => ({ volume: n, releaseDay, unconfirmed }))).toEqual([
      { volume: 4, releaseDay: null, unconfirmed: undefined },
      { volume: 2, releaseDay: '2026-11-27', unconfirmed: undefined },
    ]);
    expect(pushed(body).map(({ volume: n }) => n)).toEqual([4, 2]);
  });

  test('with no BnF day, a confirmed report gives its day to a Volume the Catalog stores', async () => {
    const { ask } = following();
    yearOnly();
    keptReports.push(report({ state: 'confirmed', volume: 4, isbn: isbns[3], day: '2026-11-28' }));

    expect((await ask(reader)).body.new.find(({ volume: n }) => n === 4)).toEqual(expect.objectContaining({ isbn: isbns[3], releaseDay: '2026-11-28' }));
  });

  test('a confirmed report of a Volume the reader owns makes nothing New', async () => {
    const { library, ask } = following();
    library.put(reader, 'app.atomes.copy', 'copy-3', { $type: 'app.atomes.copy', isbn: isbns[2], works: [`isbn:${isbns[2]}`], createdAt: '2026-11-30T10:00:00.000Z' });
    keptReports.push(report({}));

    expect((await ask(reader)).body.new.map(({ volume }) => volume)).toEqual([2]);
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
