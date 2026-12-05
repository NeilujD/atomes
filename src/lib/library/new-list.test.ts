import { describe, expect, test } from 'vitest';
import { deviceData } from '../auth/device-data';
import { memoryLocalCopy } from '../space/local-copy.fake';
import { askNewList, keepNewList } from './new-list';
import type { NewAndUpcoming } from './new-volumes';

const list: NewAndUpcoming = {
  asOf: '2026-12-01T12:00:00.000Z',
  new: [
    {
      isbn: '9791099999023',
      work: 'wd:Q2000002',
      title: 'Blacksad',
      series: 'Blacksad',
      volume: 2,
      follow: 'wd:Q1000001',
      releaseDay: '2026-11-27',
      year: 2026,
      cover: null,
    },
  ],
  upcoming: [],
};
const answering = () => Promise.resolve(Response.json(list));
const offline = () => Promise.reject(new TypeError('Failed to fetch'));

describe('the New & upcoming list on this device', () => {
  test('online, the server answers, and the device keeps that list', async () => {
    const localCopy = memoryLocalCopy();

    expect(await askNewList('account-a', { fetch: answering, localCopy })).toEqual({ list, kept: false });
    expect(await askNewList('account-a', { fetch: offline, localCopy })).toEqual({ list, kept: true });
  });

  test('offline with nothing kept, or kept for another Account: no list', async () => {
    const localCopy = memoryLocalCopy();
    await askNewList('account-a', { fetch: answering, localCopy });

    expect(await askNewList('account-b', { fetch: offline, localCopy })).toBeUndefined();
  });

  test('a server error is not a network failure: it throws', async () => {
    const failing = () => Promise.resolve(new Response('', { status: 500 }));

    await expect(askNewList('account-a', { fetch: failing, localCopy: memoryLocalCopy() })).rejects.toThrow();
  });

  test('a list changed on the device (a Dismiss) is the one kept', async () => {
    const localCopy = memoryLocalCopy();
    await keepNewList('account-a', { ...list, new: [] }, localCopy);

    expect(await askNewList('account-a', { fetch: offline, localCopy })).toEqual({ list: { ...list, new: [] }, kept: true });
  });

  test('sign-out clears it with the rest of the device data', async () => {
    const localCopy = memoryLocalCopy();
    await askNewList('account-a', { fetch: answering, localCopy });

    await deviceData(localCopy, undefined).clear();

    expect(await askNewList('account-a', { fetch: offline, localCopy })).toBeUndefined();
  });
});
