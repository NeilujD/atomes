import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Library } from '../library/model';
import { newAndUpcoming } from '../library/new-volumes';
import { openFile } from '../server/migrate';
import type { Catalog, Edition } from './catalog';
import { createCatalog } from './catalog';
import { recordedFetch } from './recorded.fake';
import { isUpcoming } from './release';
import type { SourceFetch } from './sources';
import { createWatchLog, runWatch } from './watch';

// Recorded BnF days (fixtures/README.md), trimmed to a few records each.
// 2026-11-27: Shiba Inu Rooms 5 (Actualité, "02/12/2026"), Rappa 2 (legal
// deposit, "DL 2026"), Milky & Roméo 2 (a Series this Catalog does not know),
// Rai Rai Rai 4 (Actualité with no Volume number).
// 2026-10-21: Shiba Inu Rooms 4 (Actualité, "2026"), La fin du monde avec mon
// shiba inu 4 (unknown Series).
const shibaInuRooms1 = '9791041115341';
const shibaInuRooms4 = '9791041119585';
const shibaInuRooms5 = '9791041121908';
const rappa1 = '9782820355751';
const rappa2 = '9782820355997';
const milkyRomeo2 = '9791099034519';
const raiRaiRai4 = '9791032723173';
const finDuMondeShiba4 = '9782382754542';

const dirs: string[] = [];
const closing: { close(): void }[] = [];

afterEach(() => {
  closing.splice(0).forEach((each) => each.close());
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

// A Catalog file that knows the Edition Lines of Shiba Inu Rooms and Rappa,
// and a clock the test moves.
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'atomes-watch-'));
  dirs.push(dir);
  const file = join(dir, 'catalog.sqlite');
  let clock = new Date('2026-11-01T03:00:00Z');
  const now = () => clock;
  const catalog = createCatalog({ file, fetch: recordedFetch().fetch, host: 'watch.test', accounts: { findDid: () => undefined }, now });
  const db: DatabaseSync = openFile(file);
  closing.push(catalog, db);
  for (const isbn of [shibaInuRooms1, rappa1]) expect(await catalog.lookup(isbn)).toHaveProperty('found');
  const log = createWatchLog(db);
  const watch = (at: string, options: { day?: string; fetch?: SourceFetch; push?: (today: string, manual: boolean) => Promise<number> } = {}) => {
    clock = new Date(at);
    return runWatch({ catalog, log, fetch: options.fetch ?? recordedFetch().fetch, now, push: options.push }, options);
  };
  const at = (time: string) => (clock = new Date(time));
  return { catalog, log, watch, at };
}

const lineOf = async (catalog: Catalog, isbn: string) => {
  const found = await catalog.lookup(isbn);
  if (!('found' in found)) throw new Error(`${isbn} is not in the Catalog`);
  return (await catalog.volumes(found.found, { fill: false })).volumes;
};

const volume = (editions: Edition[], isbn: string) => editions.find((each) => each.isbn === isbn);

describe('one recorded BnF day', () => {
  test('a DD/MM/YYYY day is kept: Shiba Inu Rooms 5 joins its Edition Line, Upcoming until 2 December', async () => {
    const { catalog, watch } = await setup();

    const run = await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' });

    expect(run).toMatchObject({ days: ['2026-11-27'], records: 4 });
    const shiba5 = volume(await lineOf(catalog, shibaInuRooms1), shibaInuRooms5);
    expect(shiba5).toMatchObject({ volume: 5, releaseDay: '2026-12-02', knownAt: '2026-11-28' });
    expect(isUpcoming(shiba5!, '2026-11-28')).toBe(true);
    expect(isUpcoming(shiba5!, '2026-12-02')).toBe(false);
  });

  test('a year-only record keeps the year: Rappa 2 is out, with no release day', async () => {
    const { catalog, watch } = await setup();

    await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' });

    const rappa = volume(await lineOf(catalog, rappa1), rappa2);
    expect(rappa).toMatchObject({ volume: 2, year: 2026, knownAt: '2026-11-28' });
    expect(rappa?.releaseDay).toBeUndefined();
    expect(isUpcoming(rappa!, '2026-11-28')).toBe(false);
  });

  test('an Actualité record before release is Upcoming with no day ("date not known")', async () => {
    const { catalog, watch } = await setup();

    await watch('2026-10-22T03:00:00Z', { day: '2026-10-21' });

    const shiba4 = volume(await lineOf(catalog, shibaInuRooms1), shibaInuRooms4);
    expect(shiba4).toMatchObject({ volume: 4, announced: true });
    expect(shiba4?.releaseDay).toBeUndefined();
    expect(isUpcoming(shiba4!, '2026-10-22')).toBe(true);
    // 90 days after the Catalog learned of it, it is no longer Upcoming.
    expect(isUpcoming(shiba4!, '2027-01-20')).toBe(true);
    expect(isUpcoming(shiba4!, '2027-01-21')).toBe(false);
  });

  test('a record of a Series this Catalog does not know stores nothing', async () => {
    const { catalog, watch } = await setup();

    const runs = [await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' }), await watch('2026-11-28T04:00:00Z', { day: '2026-10-21' })];

    expect(runs.flatMap((run) => run.editions.map((each) => each.isbn)).sort()).toEqual([rappa2, shibaInuRooms4, shibaInuRooms5].sort());
    for (const isbn of [milkyRomeo2, raiRaiRai4, finDuMondeShiba4]) expect(await catalog.lookup(isbn)).toEqual({ notFound: true });
  });
});

describe('the days a run asks', () => {
  const bnfDown = recordedFetch(['catalogue.bnf.fr']).fetch;

  test('the first night asks yesterday', async () => {
    const { watch } = await setup();

    expect((await watch('2026-10-22T03:00:00Z')).days).toEqual(['2026-10-21']);
  });

  test('after two failed nights, the next run asks the three days, and the 2 days before the last successful day again', async () => {
    const { log, watch } = await setup();
    await watch('2026-10-22T03:00:00Z');

    const failed = [await watch('2026-10-23T03:00:00Z', { fetch: bnfDown }), await watch('2026-10-24T03:00:00Z', { fetch: bnfDown })];
    const next = await watch('2026-10-25T03:00:00Z');

    expect(failed.map((run) => run.error)).toEqual(['catalogue.bnf.fr answered HTTP 503', 'catalogue.bnf.fr answered HTTP 503']);
    const days = ['2026-10-19', '2026-10-20', '2026-10-22', '2026-10-23', '2026-10-24'];
    expect(next).toMatchObject({ days });
    expect(next.error).toBeUndefined();
    expect(log.last()).toMatchObject({ days, manual: false, error: null, finishedAt: '2026-10-25T03:00:00.000Z' });
  });

  test('the last success is the end of the latest nightly run with no error; a failed or manual run leaves it', async () => {
    const { log, watch } = await setup();
    expect(log.lastSuccess()).toBeUndefined();
    await watch('2026-10-22T03:00:00Z');

    await watch('2026-10-23T03:00:00Z', { fetch: bnfDown });
    await watch('2026-10-23T10:00:00Z', { day: '2026-11-27' });

    expect(log.lastSuccess()).toBe('2026-10-22T03:00:00.000Z');
  });

  // BnF adds records to a day after it ends: 80 records of a day at noon the
  // next day, 761 a day later.
  test('each run asks again the 2 days before the last successful day', async () => {
    const { watch } = await setup();
    await watch('2026-10-22T03:00:00Z');
    await watch('2026-10-23T03:00:00Z');

    expect((await watch('2026-10-24T03:00:00Z')).days).toEqual(['2026-10-20', '2026-10-21', '2026-10-23']);
  });

  test('never more than 7 days, the latest ones', async () => {
    const { watch } = await setup();
    await watch('2026-10-22T03:00:00Z');

    expect((await watch('2026-11-28T03:00:00Z')).days).toEqual(['2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']);
  });

  test('a run when the days are done asks only the 2 days before the last successful day again', async () => {
    const { watch } = await setup();
    await watch('2026-10-22T03:00:00Z');

    expect((await watch('2026-10-22T09:00:00Z')).days).toEqual(['2026-10-19', '2026-10-20']);
  });

  test('--day runs only that day and does not move the last successful day', async () => {
    const { log, watch } = await setup();
    await watch('2026-10-22T03:00:00Z');

    const manual = await watch('2026-10-22T10:00:00Z', { day: '2026-11-27' });
    const next = await watch('2026-10-23T03:00:00Z');

    expect(manual).toMatchObject({ days: ['2026-11-27'], records: 4 });
    expect(next.days).toEqual(['2026-10-19', '2026-10-20', '2026-10-22']);
    expect(log.last()).toMatchObject({ manual: false });
  });

  test('a failed run is logged with its error, and logs no ISBN', async () => {
    const { log, watch } = await setup();

    await watch('2026-10-22T03:00:00Z', { fetch: bnfDown });

    expect(log.last()).toMatchObject({ days: ['2026-10-21'], records: 0, editions: 0, error: 'catalogue.bnf.fr answered HTTP 503' });
  });
});

// The push step (ADR 0023, src/lib/server/push.ts): after the Catalog step and
// the Release Reports, so tonight's Editions and confirmations are in it.
describe('the pushes of a run', () => {
  test('the run log counts the pushes, sent after the Editions are stored', async () => {
    const { catalog, log, watch } = await setup();
    const stored: (string | undefined)[] = [];
    const push = async (today: string) => {
      stored.push(today, volume(await lineOf(catalog, rappa1), rappa2)?.isbn);
      return 2;
    };

    const run = await watch('2026-11-28T03:00:00Z', { push });

    expect(stored).toEqual(['2026-11-28', rappa2]);
    expect(run.pushes).toBe(2);
    expect(log.last()).toMatchObject({ pushes: 2, error: null });
  });

  test('the push step knows a --day run from a nightly one: only the nightly one counts as the push of the night', async () => {
    const { watch } = await setup();
    const asked: boolean[] = [];
    const push = (_today: string, manual: boolean) => Promise.resolve(asked.push(manual));

    await watch('2026-11-28T03:00:00Z', { push });
    await watch('2026-11-28T10:00:00Z', { day: '2026-11-27', push });

    expect(asked).toEqual([false, true]);
  });

  test('no push when BnF failed: the next run sends them', async () => {
    const { log, watch } = await setup();
    let asked = 0;

    await watch('2026-11-28T03:00:00Z', { fetch: recordedFetch(['catalogue.bnf.fr']).fetch, push: () => Promise.resolve(++asked) });

    expect(asked).toBe(0);
    expect(log.last()).toMatchObject({ pushes: 0 });
  });
});

// The day the Catalog learned of an Edition is the day the nightly watch
// stored it: a Series Onboarding fills the Edition Line on the follow day,
// and those Volumes, out before, must not turn New.
describe('New Volumes of the Catalog (ADR 0023)', () => {
  const followedOn = (since: string): Library => ({
    copies: [],
    readingStatuses: [],
    follows: [{ rkey: 'rappa', value: { series: 'wd:Q1000002', anchorIsbn: rappa1, status: 'following', updatedAt: since, since } }],
    loans: [],
    toBuy: [],
  });
  const newOf = async (catalog: Catalog, library: Library, now: string) =>
    newAndUpcoming(library, new Map([[rappa1, await lineOf(catalog, rappa1)]]), { launchDay: '2026-01-01', now: new Date(now), language: 'en' }).new.map(
      ({ isbn }) => isbn,
    );

  test('a year-only Volume of this year that the Catalog stored on the follow day is not New; one the watch stores the next day is', async () => {
    const { catalog, watch } = await setup();
    const library = followedOn('2026-11-01T03:00:00.000Z');
    expect(volume(await lineOf(catalog, rappa1), rappa1)).toMatchObject({ year: 2026 });

    const before = await newOf(catalog, library, '2026-11-01T12:00:00Z');
    await watch('2026-11-02T03:00:00Z', { day: '2026-11-27' });
    const after = await newOf(catalog, library, '2026-11-02T12:00:00Z');

    expect(before).toEqual([]);
    expect(after).toEqual([rappa2]);
  });
});

test('a refetch gives no day learned to an Edition a lookup stored; a day asked again keeps the day the watch stored it', async () => {
  const { catalog, watch, at } = await setup();
  await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' });
  await watch('2026-11-30T03:00:00Z', { day: '2026-11-27' });
  at('2026-12-15T12:00:00Z');

  // The expired Edition answers at once; the refetch lands after the answer.
  const again = await vi.waitFor(async () => {
    const found = await catalog.lookup(rappa1);
    expect(found).toMatchObject({ found: { fetchedAt: '2026-12-15T12:00:00.000Z' } });
    return found;
  });

  expect(again).not.toHaveProperty('found.knownAt');
  expect(volume(await lineOf(catalog, rappa1), rappa2)).toMatchObject({ knownAt: '2026-11-28' });
});

describe('Release Reports in the run (ADR 0023)', () => {
  const reporter = 'account-reporter';
  const follower = 'account-follower';
  const states = (catalog: Catalog, anchor: string, account = reporter) => catalog.reports.visible(anchor, { account }).map(({ volume, state }) => ({ volume, state }));

  test('a Volume the line holds takes a report only while it is Upcoming', async () => {
    const { catalog, watch } = await setup();
    // Stores Shiba Inu Rooms 5 (Upcoming until 2 December) and Rappa 2 (in shops).
    await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' });

    expect(catalog.reports.report(reporter, { anchor: shibaInuRooms1, kind: 'out', volume: 5, isbn: shibaInuRooms5, day: '2026-11-28' })).toHaveProperty('report');
    expect(catalog.reports.report(follower, { anchor: shibaInuRooms1, kind: 'announced', volume: 5, isbn: null, day: '2026-12-01' })).toHaveProperty('report');
    expect(catalog.reports.report(reporter, { anchor: rappa1, kind: 'out', volume: 2, isbn: rappa2, day: '2026-11-27' })).toEqual({ inShops: true });
  });

  test('a BnF record of the night confirms "It\'s out" by ISBN: every follower then sees it', async () => {
    const { catalog, watch, at } = await setup();
    at('2026-11-27T18:00:00Z');
    catalog.reports.report(reporter, { anchor: rappa1, kind: 'out', volume: 2, isbn: rappa2, day: '2026-11-27' });

    const run = await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' });

    expect(run.confirmed).toBe(1);
    expect(states(catalog, rappa1)).toEqual([{ volume: 2, state: 'confirmed' }]);
    expect(states(catalog, rappa1, follower)).toEqual([{ volume: 2, state: 'confirmed' }]);
  });

  test('"Announced" with no ISBN is confirmed by its Edition Line and Volume number', async () => {
    const { catalog, watch, at } = await setup();
    at('2026-11-20T18:00:00Z');
    catalog.reports.report(reporter, { anchor: shibaInuRooms1, kind: 'announced', volume: 5, isbn: null, day: '2026-12-02' });
    catalog.reports.report(reporter, { anchor: shibaInuRooms1, kind: 'announced', volume: 6, isbn: null, day: '2027-03-02' });

    await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' });

    expect(states(catalog, shibaInuRooms1)).toEqual([
      { volume: 5, state: 'confirmed' },
      { volume: 6, state: 'unconfirmed' },
    ]);
  });

  test('"It\'s out" with a wrong ISBN stays Unconfirmed, even when the line and number match a record', async () => {
    const { catalog, watch, at } = await setup();
    at('2026-11-27T18:00:00Z');
    catalog.reports.report(reporter, { anchor: rappa1, kind: 'out', volume: 2, isbn: '9782723478991', day: '2026-11-27' });

    const run = await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' });

    expect(run.confirmed).toBe(0);
    expect(states(catalog, rappa1, follower)).toEqual([]);
  });

  test('"It\'s out" with the ISBN of a BnF book of another Edition Line stays Unconfirmed', async () => {
    const { catalog, watch, at } = await setup();
    at('2026-11-27T18:00:00Z');
    catalog.reports.report(reporter, { anchor: rappa1, kind: 'out', volume: 2, isbn: shibaInuRooms5, day: '2026-11-27' });

    const run = await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' });

    expect(run.confirmed).toBe(0);
    expect(states(catalog, rappa1, follower)).toEqual([]);
  });

  test('a Series Correction that moves a BnF book into the line does not confirm a report', async () => {
    const { catalog, watch, at } = await setup();
    at('2026-11-27T18:00:00Z');
    await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' });
    await catalog.correct(shibaInuRooms5, { anchor: rappa1, volume: 7 }, reporter);
    catalog.reports.report(reporter, { anchor: rappa1, kind: 'announced', volume: 7, isbn: null, day: '2027-01-15' });

    const run = await watch('2026-11-28T04:00:00Z', { day: '2026-11-27' });

    expect(run.confirmed).toBe(0);
    expect(states(catalog, rappa1, follower)).toEqual([]);
  });

  test('"It\'s out" with a day after today stays Unconfirmed, even with a matching record', async () => {
    const { catalog, watch, at } = await setup();
    at('2026-11-27T18:00:00Z');
    catalog.reports.report(reporter, { anchor: shibaInuRooms1, kind: 'out', volume: 5, isbn: shibaInuRooms5, day: '2026-12-02' });

    const run = await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' });

    expect(run.confirmed).toBe(0);
    expect(states(catalog, shibaInuRooms1)).toEqual([{ volume: 5, state: 'unconfirmed' }]);
    expect(states(catalog, shibaInuRooms1, follower)).toEqual([]);
  });

  test('a Volume the Catalog stored before confirms a report too, with the same ISBN rule', async () => {
    const { catalog, watch, at } = await setup();
    // Stores Shiba Inu Rooms 5, Upcoming until 2 December: it still takes reports.
    await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' });
    at('2026-11-28T18:00:00Z');
    catalog.reports.report(reporter, { anchor: shibaInuRooms1, kind: 'announced', volume: 5, isbn: null, day: '2026-12-02' });
    catalog.reports.report(follower, { anchor: shibaInuRooms1, kind: 'out', volume: 5, isbn: shibaInuRooms5, day: '2026-11-28' });
    catalog.reports.report('account-third', { anchor: shibaInuRooms1, kind: 'out', volume: 5, isbn: '9782723478991', day: '2026-11-28' });

    // That night BnF records nothing of Shiba Inu Rooms 5.
    const run = await watch('2026-11-29T03:00:00Z', { day: '2026-10-21' });

    expect(run.confirmed).toBe(2);
    expect(states(catalog, shibaInuRooms1)).toEqual([
      { volume: 5, state: 'confirmed' },
      { volume: 5, state: 'confirmed' },
    ]);
    expect(states(catalog, shibaInuRooms1, 'account-third')).toEqual([
      { volume: 5, state: 'confirmed' },
      { volume: 5, state: 'confirmed' },
      { volume: 5, state: 'unconfirmed' },
    ]);
  });

  test('an Unconfirmed report made more than 60 days before is deleted; a confirmed one stays', async () => {
    const { catalog, log, watch, at } = await setup();
    at('2026-09-20T18:00:00Z');
    catalog.reports.report(reporter, { anchor: rappa1, kind: 'out', volume: 2, isbn: rappa2, day: '2026-09-20' });
    catalog.reports.report(reporter, { anchor: shibaInuRooms1, kind: 'announced', volume: 6, isbn: null, day: '2027-03-02' });

    const run = await watch('2026-11-28T03:00:00Z', { day: '2026-11-27' });

    expect(run).toMatchObject({ confirmed: 1, expired: 1 });
    expect(log.last()).toMatchObject({ confirmed: 1, expired: 1 });
    expect(states(catalog, rappa1)).toEqual([{ volume: 2, state: 'confirmed' }]);
    expect(states(catalog, shibaInuRooms1)).toEqual([]);
  });
});
