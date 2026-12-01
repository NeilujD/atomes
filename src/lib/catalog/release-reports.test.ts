import { afterEach, describe, expect, test } from 'vitest';
import type { Catalog } from './catalog';
import { createCatalog } from './catalog';
import { recordedFetch } from './recorded.fake';

// Recorded: Rappa 1 (Crunchyroll) and Spy x Family 16 (Kurokawa), each in its
// own Edition Line (fixtures/README.md).
const rappa1 = '9782820355751';
const rappa2 = '9782820355997';
const spyFamily16 = '9791042021030';
const reporter = 'account-reporter';
const other = 'account-other';

const open: Catalog[] = [];
afterEach(() => open.splice(0).forEach((each) => each.close()));

async function setup() {
  let clock = new Date('2026-12-01T10:00:00Z');
  const catalog = createCatalog({ file: ':memory:', fetch: recordedFetch().fetch, host: 'reports.test', accounts: { findDid: () => undefined }, now: () => clock });
  open.push(catalog);
  for (const isbn of [rappa1, spyFamily16]) expect(await catalog.lookup(isbn)).toHaveProperty('found');
  return { catalog, at: (time: string) => (clock = new Date(time)) };
}

const itsOut = { anchor: rappa1, kind: 'out' as const, volume: 2, isbn: rappa2, day: '2026-11-30' };

describe('a Release Report', () => {
  test('is Unconfirmed, shows to its reporter in the Edition Line, and to no other reader', async () => {
    const { catalog } = await setup();

    const made = catalog.reports.report(reporter, itsOut);

    expect(made).toMatchObject({ report: { kind: 'out', volume: 2, isbn: rappa2, day: '2026-11-30', state: 'unconfirmed', mine: true, reportedAt: '2026-12-01T10:00:00.000Z' } });
    expect(catalog.reports.visible(rappa1, { account: reporter })).toEqual(['report' in made && made.report]);
    expect(catalog.reports.visible(rappa1, { account: other })).toEqual([]);
    expect(catalog.reports.visible(spyFamily16, { account: reporter })).toEqual([]);
  });

  test('never holds the Account of its reporter in what readers get', async () => {
    const { catalog } = await setup();
    catalog.reports.report(reporter, itsOut);

    expect(JSON.stringify(catalog.reports.visible(rappa1, { account: reporter }))).not.toContain(reporter);
  });

  test('needs an Edition Line this Catalog has', async () => {
    const { catalog } = await setup();

    expect(catalog.reports.report(reporter, { ...itsOut, anchor: '9791099999993' })).toEqual({ unknownLine: true });
    expect(catalog.reports.visible('9791099999993', { account: reporter })).toEqual([]);
  });

  test('is refused for a Volume the Edition Line already holds in shops: it would change nothing', async () => {
    const { catalog } = await setup();

    expect(catalog.reports.report(reporter, { ...itsOut, volume: 1, isbn: rappa1 })).toEqual({ inShops: true });
    expect(catalog.reports.report(reporter, { ...itsOut, kind: 'announced', volume: 1, isbn: null, day: '2027-01-15' })).toEqual({ inShops: true });
    expect(catalog.reports.visible(rappa1, { account: reporter })).toEqual([]);
  });

  test('a later report of the same Volume by the same reader replaces the earlier one', async () => {
    const { catalog } = await setup();
    catalog.reports.report(reporter, itsOut);

    catalog.reports.report(reporter, { ...itsOut, day: '2026-11-29' });

    expect(catalog.reports.visible(rappa1, { account: reporter }).map(({ day }) => day)).toEqual(['2026-11-29']);
  });
});

describe('withdraw', () => {
  test('deletes the report of its reporter', async () => {
    const { catalog } = await setup();
    const made = catalog.reports.report(reporter, itsOut);
    if (!('report' in made)) throw new Error('no report');

    expect(catalog.reports.withdraw(reporter, made.report.id)).toBe(true);
    expect(catalog.reports.visible(rappa1, { account: reporter })).toEqual([]);
  });

  test('another reader cannot withdraw it', async () => {
    const { catalog } = await setup();
    const made = catalog.reports.report(reporter, itsOut);
    if (!('report' in made)) throw new Error('no report');

    expect(catalog.reports.withdraw(other, made.report.id)).toBe(false);
    expect(catalog.reports.visible(rappa1, { account: reporter })).toHaveLength(1);
  });
});

test('an Unconfirmed report is still there on day 60 and deleted on day 61', async () => {
  const { catalog, at } = await setup();
  at('2026-10-01T22:00:00Z');
  catalog.reports.report(reporter, itsOut);

  expect(catalog.reports.expire('2026-11-30')).toBe(0);
  expect(catalog.reports.visible(rappa1, { account: reporter })).toHaveLength(1);
  expect(catalog.reports.expire('2026-12-01')).toBe(1);
  expect(catalog.reports.visible(rappa1, { account: reporter })).toEqual([]);
});

test('a deleted Account loses its reports', async () => {
  const { catalog } = await setup();
  catalog.reports.report(reporter, itsOut);
  catalog.reports.report(other, { ...itsOut, volume: 3, isbn: null, kind: 'announced', day: '2027-01-15' });

  catalog.forgetAuthor(reporter);

  expect(catalog.reports.visible(rappa1, { account: reporter })).toEqual([]);
  expect(catalog.reports.visible(rappa1, { account: other })).toHaveLength(1);
});
