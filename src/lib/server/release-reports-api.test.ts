import { afterEach, describe, expect, test } from 'vitest';
import { createIpLimit } from '../catalog/access';
import type { Catalog } from '../catalog/catalog';
import { createCatalog } from '../catalog/catalog';
import { recordedFetch } from '../catalog/recorded.fake';
import type { ShownReport } from '../catalog/release-reports';
import { followCollection } from '../library/follow';
import type { AccountId } from './accounts';
import { createLibraryStore } from './library-store';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { handleReportRequest } from './release-reports-api';

// Recorded: Rappa 1 and its Edition Line (catalog fixtures/README.md).
const rappa1 = '9782820355751';
const rappa2 = '9782820355997';
const reader = 'account-reader' as AccountId;
const other = 'account-other' as AccountId;

const open: Catalog[] = [];
afterEach(() => open.splice(0).forEach((each) => each.close()));

// `writes`: the limit per Account of Series Corrections, which reports share
// (src/lib/catalog/instance.ts); 3 an hour here.
async function setup() {
  const writes = createIpLimit({ max: 3, windowMs: 3600_000 });
  const catalog = createCatalog({ file: ':memory:', fetch: recordedFetch().fetch, host: 'reports.test', accounts: { findDid: () => undefined } });
  open.push(catalog);
  expect(await catalog.lookup(rappa1)).toHaveProperty('found');
  const library = createLibraryStore(openDatabase(':memory:', librarySteps));
  // `othersUnconfirmed`: the Experimental switch of the reader is on.
  const ask = async (account: AccountId, method: string, path: string, body?: unknown, othersUnconfirmed = false) => {
    const request = new Request(`http://atomes.test${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) });
    const response = await handleReportRequest(request, { account, reports: catalog.reports, library, othersUnconfirmed, writes });
    return { status: response.status, retryAfter: response.headers.get('retry-after'), body: response.status === 204 ? undefined : ((await response.json()) as { report?: ShownReport; reports?: ShownReport[]; error?: string }) };
  };
  const listed = async (account: AccountId, othersUnconfirmed = false) => (await ask(account, 'GET', `/api/reports?line=${rappa1}`, undefined, othersUnconfirmed)).body?.reports;
  const follows = (account: AccountId, status: 'following' | 'dropped' = 'following') =>
    library.put(account, followCollection, 'rappa', { $type: followCollection, series: 'rappa', anchorIsbn: rappa1, status, updatedAt: '2026-11-20T09:00:00.000Z' });
  return { ask, listed, follows };
}

const itsOut = { line: rappa1, kind: 'out', volume: 2, isbn: rappa2, day: '2026-11-30' };

describe('POST /api/reports', () => {
  test('keeps an "It\'s out" report, Unconfirmed: its reporter lists it, another reader does not', async () => {
    const { ask, listed } = await setup();

    const made = await ask(reader, 'POST', '/api/reports', itsOut);

    expect(made).toMatchObject({ status: 201, body: { report: { kind: 'out', volume: 2, isbn: rappa2, day: '2026-11-30', state: 'unconfirmed', mine: true } } });
    expect(await listed(reader)).toEqual([made.body?.report]);
    expect(await listed(other)).toEqual([]);
  });

  test('over the write limit of the Account, the answer is 429 with Retry-After; another Account is not limited', async () => {
    const { ask } = await setup();
    for (const volume of [2, 3, 4]) expect((await ask(reader, 'POST', '/api/reports', { ...itsOut, volume })).status).toBe(201);

    const over = await ask(reader, 'POST', '/api/reports', { ...itsOut, volume: 5 });

    expect(over).toMatchObject({ status: 429, body: { error: 'TooManyRequests' } });
    expect(Number(over.retryAfter)).toBeGreaterThan(0);
    expect((await ask(other, 'POST', '/api/reports', itsOut)).status).toBe(201);
  });

  test('"Announced" needs no ISBN', async () => {
    const { ask } = await setup();

    expect((await ask(reader, 'POST', '/api/reports', { line: rappa1, kind: 'announced', volume: 3, day: '2027-01-20' })).status).toBe(201);
  });

  test.each([
    ['an ISBN with a wrong check digit', { isbn: '9782820355990' }],
    ['"It\'s out" with no ISBN', { isbn: undefined }],
    ['Volume 0', { volume: 0 }],
    ['a Volume number as text', { volume: '2' }],
    ['a Volume number past 9999', { volume: 10_000 }],
    ['a day that does not exist', { day: '2026-02-30' }],
    ['a day in another format', { day: '30/11/2026' }],
    ['another kind', { kind: 'maybe' }],
    ['no line', { line: undefined }],
  ])('refuses %s', async (_name, change) => {
    const { ask, listed } = await setup();

    const answer = await ask(reader, 'POST', '/api/reports', { ...itsOut, ...change });

    expect(answer).toMatchObject({ status: 400, body: { error: 'InvalidReport' } });
    expect(await listed(reader)).toEqual([]);
  });

  test('refuses, with 409, a Volume the Edition Line already holds in shops', async () => {
    const { ask, listed } = await setup();

    const answer = await ask(reader, 'POST', '/api/reports', { ...itsOut, volume: 1, isbn: rappa1 });

    expect(answer).toMatchObject({ status: 409, body: { error: 'VolumeInShops', message: 'Volume 1 is already in this Edition Line.' } });
    expect(await listed(reader)).toEqual([]);
  });

  test('refuses an Edition Line this Catalog does not have', async () => {
    const { ask } = await setup();

    expect(await ask(reader, 'POST', '/api/reports', { ...itsOut, line: '9791099999993' })).toMatchObject({ status: 404, body: { error: 'UnknownLine' } });
  });
});

describe('DELETE /api/reports/{id}', () => {
  test('withdraws the reader\'s own report', async () => {
    const { ask, listed } = await setup();
    const made = await ask(reader, 'POST', '/api/reports', itsOut);

    expect((await ask(reader, 'DELETE', `/api/reports/${made.body?.report?.id}`)).status).toBe(204);
    expect(await listed(reader)).toEqual([]);
  });

  test('another reader cannot withdraw it: the same answer as for no report', async () => {
    const { ask, listed } = await setup();
    const made = await ask(reader, 'POST', '/api/reports', itsOut);

    expect(await ask(other, 'DELETE', `/api/reports/${made.body?.report?.id}`)).toMatchObject({ status: 404, body: { error: 'NotFound' } });
    expect(await ask(other, 'DELETE', '/api/reports/999')).toMatchObject({ status: 404, body: { error: 'NotFound' } });
    expect(await ask(other, 'DELETE', '/api/reports/one')).toMatchObject({ status: 404, body: { error: 'NotFound' } });
    expect(await listed(reader)).toHaveLength(1);
  });
});

describe('GET /api/reports with the Experimental switch on', () => {
  test('a reader who follows the Series lists the Unconfirmed reports of other readers too, marked and not theirs', async () => {
    const { ask, listed, follows } = await setup();
    follows(other);
    const made = await ask(reader, 'POST', '/api/reports', itsOut);

    expect(await listed(other)).toEqual([]);
    expect(await listed(other, true)).toEqual([{ ...made.body?.report, mine: false }]);
  });

  test('a reader who does not follow the Series, or dropped it, lists only their own', async () => {
    const { ask, listed, follows } = await setup();
    await ask(reader, 'POST', '/api/reports', itsOut);

    expect(await listed(other, true)).toEqual([]);
    follows(other, 'dropped');
    expect(await listed(other, true)).toEqual([]);
  });
});

test('GET needs an ISBN-13 for the line', async () => {
  const { ask } = await setup();

  expect((await ask(reader, 'GET', '/api/reports?line=123')).status).toBe(400);
});
