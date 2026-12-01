import { afterEach, describe, expect, test } from 'vitest';
import type { Catalog } from '../catalog/catalog';
import { createCatalog } from '../catalog/catalog';
import { recordedFetch } from '../catalog/recorded.fake';
import type { ShownReport } from '../catalog/release-reports';
import type { AccountId } from './accounts';
import { handleReportRequest } from './release-reports-api';

// Recorded: Rappa 1 and its Edition Line (catalog fixtures/README.md).
const rappa1 = '9782820355751';
const rappa2 = '9782820355997';
const reader = 'account-reader' as AccountId;
const other = 'account-other' as AccountId;

const open: Catalog[] = [];
afterEach(() => open.splice(0).forEach((each) => each.close()));

async function setup() {
  const catalog = createCatalog({ file: ':memory:', fetch: recordedFetch().fetch, host: 'reports.test', accounts: { findDid: () => undefined } });
  open.push(catalog);
  expect(await catalog.lookup(rappa1)).toHaveProperty('found');
  const ask = async (account: AccountId, method: string, path: string, body?: unknown) => {
    const request = new Request(`http://atomes.test${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) });
    const response = await handleReportRequest(request, { account, reports: catalog.reports });
    return { status: response.status, body: response.status === 204 ? undefined : ((await response.json()) as { report?: ShownReport; reports?: ShownReport[]; error?: string }) };
  };
  const listed = async (account: AccountId) => (await ask(account, 'GET', `/api/reports?line=${rappa1}`)).body?.reports;
  return { ask, listed };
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

test('GET needs an ISBN-13 for the line', async () => {
  const { ask } = await setup();

  expect((await ask(reader, 'GET', '/api/reports?line=123')).status).toBe(400);
});
