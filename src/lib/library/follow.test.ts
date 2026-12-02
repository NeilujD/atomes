import { describe, expect, test } from 'vitest';
import { followCollection, listFollows, mostOtherEditions, saveFollow, type Follow } from './follow';
import { memorySpace } from './memory-space.fake';
import { lexicons } from './records';

const onePiece: Follow = {
  series: 'wd:Q673',
  anchorIsbn: '9782723478991',
  status: 'following',
  updatedAt: '2026-11-05T10:00:00.000Z',
};

describe('Follow records', () => {
  test('a saved follow matches its lexicon and is keyed by its Series', async () => {
    const { space, stored } = memorySpace();

    await saveFollow(space, onePiece);

    const [record] = stored(followCollection);
    expect(record.rkey).toBe('wd:Q673');
    expect(() => lexicons.assertValidRecord(followCollection, record.value)).not.toThrow();
  });

  test('a follow with Volumes from another edition (ISBN-13s) matches its lexicon; one with none still does', async () => {
    const { space, stored } = memorySpace();

    await saveFollow(space, { ...onePiece, otherEditions: ['9782723446884', '9782723446907'] });

    const [record] = stored(followCollection);
    expect(record.value).toMatchObject({ otherEditions: ['9782723446884', '9782723446907'] });
    expect(() => lexicons.assertValidRecord(followCollection, record.value)).not.toThrow();
    expect(() => lexicons.assertValidRecord(followCollection, { $type: followCollection, ...onePiece })).not.toThrow();
  });

  test('the lexicon refuses a Volume from another edition that is not 13 characters', () => {
    expect(() => lexicons.assertValidRecord(followCollection, { $type: followCollection, ...onePiece, otherEditions: ['27234468'] })).toThrow();
  });

  test('switching Edition Line, then dropping, keeps one record per Series', async () => {
    const { space } = memorySpace();

    await saveFollow(space, onePiece);
    await saveFollow(space, { ...onePiece, anchorIsbn: '9782344001943', fromVolume: '57' });
    await saveFollow(space, { ...onePiece, anchorIsbn: '9782344001943', fromVolume: '57', status: 'dropped' });

    const { records } = await listFollows(space);
    expect(records.map(({ value }) => [value.series, value.anchorIsbn, value.fromVolume, value.status])).toEqual([
      ['wd:Q673', '9782344001943', '57', 'dropped'],
    ]);
  });

  test('a follow with the day it started and the Volumes dismissed matches its lexicon (ADR 0023)', async () => {
    const { space, stored } = memorySpace();

    await saveFollow(space, { ...onePiece, since: '2026-12-01T09:00:00.000Z', dismissed: ['113', '114'] });

    const [record] = stored(followCollection);
    expect(record.value).toMatchObject({ since: '2026-12-01T09:00:00.000Z', dismissed: ['113', '114'] });
    expect(() => lexicons.assertValidRecord(followCollection, record.value)).not.toThrow();
  });

  test('an old follow with no since and no dismissed still reads, and saves again as it is', async () => {
    const { space } = memorySpace();
    await space.put(followCollection, 'wd:Q673', { $type: followCollection, ...onePiece });

    const { records } = await listFollows(space);
    expect(records.map(({ value }) => value)).toEqual([{ $type: followCollection, ...onePiece }]);
    await expect(saveFollow(space, { ...records[0].value, status: 'dropped' })).resolves.toBe('sent');
  });

  test.each<[string, Partial<Follow>]>([
    ['a Series that is an Edition', { series: 'isbn:9782723478991' }],
    ['a Series that is not a Catalog identifier', { series: 'One Piece' }],
    ['an anchor that is not an ISBN-13', { anchorIsbn: '2723478991' }],
    ['an unknown status', { status: 'paused' as Follow['status'] }],
    ['a Volume from another edition that is not an ISBN-13', { otherEditions: ['9782723446884', '2723446882'] }],
    ['more Volumes from another edition than the lexicon allows', { otherEditions: Array.from({ length: mostOtherEditions + 1 }, () => '9782723446884') }],
  ])('%s is refused and nothing is saved', async (_, change) => {
    const { space, stored } = memorySpace();

    await expect(saveFollow(space, { ...onePiece, ...change })).rejects.toThrow();
    expect(stored(followCollection)).toEqual([]);
  });
});
