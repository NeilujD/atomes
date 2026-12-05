import { describe, expect, test } from 'vitest';
import type { Edition } from '../catalog/catalog';
import type { Copy } from './copy';
import type { Follow } from './follow';
import type { Library } from './model';
import { dismissVolume, newAndUpcoming } from './new-volumes';
import type { ReadingStatus } from './reading-status';
import type { Saved } from './records';

const blacksad = { id: 'wd:Q1000001', title: 'Blacksad', sameAs: [] };
const isbns = ['9791099999016', '9791099999023', '9791099999030', '9791099999047', '9791099999054', '9791099999061', '9791099999078'];

// Volumes of one Edition Line, as the Catalog stores them. Volumes 1 to 3
// were in the Catalog before the nightly watch: no release day, no day learned.
const volume = (n: number, change: Partial<Edition> = {}): Edition => ({
  isbn: isbns[n - 1],
  title: 'Blacksad',
  volumeTitle: null,
  authors: [],
  publisher: 'Dargaud',
  language: 'fre',
  format: null,
  cover: 'https://example.org/cover.jpg',
  work: { id: `wd:Q200000${n}`, title: `Blacksad ${n}` },
  series: blacksad,
  volumes: [n],
  volume: n,
  year: 2026,
  sources: ['BnF'],
  fetchedAt: '2026-11-06T10:00:00.000Z',
  ...change,
});

const now = new Date('2026-12-01T12:00:00.000Z');
const launchDay = '2026-11-15';
const old = [1, 2, 3].map((n) => volume(n, { year: 2019 }));
// Out on 27 November, a BnF day.
const fourth = volume(4, { releaseDay: '2026-11-27', knownAt: '2026-11-28' });
// BnF printed only the year; the Catalog learned of it on 30 November.
const fifth = volume(5, { knownAt: '2026-11-30' });
const line = [...old, fourth, fifth];
const lines = new Map([[isbns[0], line]]);

const follow = (change: Partial<Follow> = {}): Saved<Follow> => ({
  rkey: blacksad.id,
  value: { series: blacksad.id, anchorIsbn: isbns[0], status: 'following', updatedAt: '2026-11-20T09:00:00.000Z', since: '2026-11-20T09:00:00.000Z', ...change },
});
const copy = (n: number): Saved<Copy> => ({ rkey: `copy-${n}`, value: { isbn: isbns[n - 1], works: [volume(n).work.id], createdAt: '2026-11-06T11:00:00.000Z' } });
const read = (n: number): Saved<ReadingStatus> => ({
  rkey: volume(n).work.id,
  value: { work: volume(n).work.id, isbn: isbns[n - 1], status: 'read', updatedAt: '2026-11-29T00:00:00.000Z' },
});
const library = (change: Partial<Library> = {}): Library => ({
  copies: [1, 2, 3].map(copy),
  readingStatuses: [],
  follows: [follow()],
  loans: [],
  toBuy: [],
  ...change,
});

const listed = (each: Library, at = now, onLines = lines) => newAndUpcoming(each, onLines, { launchDay, now: at, language: 'en' });
const newVolumes = (each: Library, at = now, onLines = lines) => listed(each, at, onLines).new.map(({ volume: n }) => n);

describe('New Volumes (ADR 0023)', () => {
  test('a Volume of a Followed Series out after the reader followed it is New, newest first, with what its row shows', () => {
    const list = listed(library());

    expect(list.new.map(({ volume: n }) => n)).toEqual([5, 4]);
    expect(list.new[1]).toEqual({
      isbn: isbns[3],
      work: 'wd:Q2000004',
      title: 'Blacksad',
      series: 'Blacksad',
      volume: 4,
      follow: blacksad.id,
      releaseDay: '2026-11-27',
      year: 2026,
      cover: `/api/catalog/editions/${isbns[3]}/cover`,
    });
    expect(list.asOf).toBe(now.toISOString());
  });

  test.each<[string, Partial<Library>]>([
    ['owned', { copies: [1, 2, 3, 4].map(copy) }],
    ['read', { readingStatuses: [read(4)] }],
    ['dismissed', { follows: [follow({ dismissed: ['4'] })] }],
    ['in a Dropped Series', { follows: [follow({ status: 'dropped' })] }],
  ])('a Volume %s is not New', (_, change) => {
    expect(newVolumes(library(change))).not.toContain(4);
  });

  test('a Volume out before the reader followed the Series is not New', () => {
    expect(newVolumes(library({ follows: [follow({ since: '2026-11-29T08:00:00.000Z' })] }))).toEqual([5]);
  });

  test('a follow with no since counts from the launch day of the instance: no old Volume comes back', () => {
    const before = volume(4, { releaseDay: '2026-11-10', knownAt: '2026-11-28' });

    expect(newVolumes(library({ follows: [follow({ since: undefined })] }), now, new Map([[isbns[0], [...old, before, fifth]]]))).toEqual([5]);
  });

  test('a Volume whose release year is before the year the reader followed is never New, even when BnF records it today', () => {
    const lateRecord = volume(4, { year: 2000, knownAt: '2026-11-30' });

    expect(newVolumes(library(), now, new Map([[isbns[0], [...old, lateRecord, fifth]]]))).toEqual([5]);
  });

  test('a Volume the Catalog knew before the watch, with no day, is not New', () => {
    expect(newVolumes(library({ copies: [] }))).toEqual([5, 4]);
  });
});

describe('Upcoming Volumes', () => {
  const sixth = volume(6, { releaseDay: '2026-12-10', knownAt: '2026-11-30', announced: true });
  const seventh = volume(7, { knownAt: '2026-11-30', announced: true });
  const withUpcoming = new Map([[isbns[0], [...line, seventh, sixth]]]);

  test('a Volume with a later release day or only an announcement is Upcoming, in day order, "date not known" last, never New', () => {
    const list = listed(library(), now, withUpcoming);

    expect(list.upcoming.map(({ volume: n, releaseDay }) => [n, releaseDay])).toEqual([
      [6, '2026-12-10'],
      [7, null],
    ]);
    expect(list.new.map(({ volume: n }) => n)).toEqual([5, 4]);
  });

  test('on its release day it is New', () => {
    expect(newVolumes(library(), new Date('2026-12-10T08:00:00.000Z'), withUpcoming)).toEqual([6, 5, 4]);
  });

  test('an announcement with no day leaves Upcoming 90 days after the Catalog learned of it, and is still not New', () => {
    // Learned on 30 November: day 90 is 28 February.
    expect(listed(library(), new Date('2027-02-28T12:00:00.000Z'), withUpcoming).upcoming.map(({ volume: n }) => n)).toEqual([7]);

    const later = listed(library(), new Date('2027-03-01T12:00:00.000Z'), withUpcoming);

    expect(later.upcoming).toEqual([]);
    expect(later.new.map(({ volume: n }) => n)).not.toContain(7);
  });

  test('a Dropped Series shows no Upcoming Volume', () => {
    expect(listed(library({ follows: [follow({ status: 'dropped' })] }), now, withUpcoming).upcoming).toEqual([]);
  });
});

describe('Dismiss', () => {
  test('adds the Volume to the follow record once, and keeps the rest of it', () => {
    const at = new Date('2026-12-02T10:00:00.000Z');

    const dismissed = dismissVolume(dismissVolume(follow().value, 4, at), 4, at);

    expect(dismissed).toEqual({ ...follow().value, dismissed: ['4'], updatedAt: at.toISOString() });
    expect(newVolumes(library({ follows: [{ rkey: blacksad.id, value: dismissed }] }))).toEqual([5]);
  });
});
