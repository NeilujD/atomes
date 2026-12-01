// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, test } from 'vitest';
import { followCollection, saveFollow, type Follow } from '../lib/library/follow';
import { memorySpace } from '../lib/library/memory-space.fake';
import type { NewList } from '../lib/library/new-list';
import type { ListedVolume, NewAndUpcoming } from '../lib/library/new-volumes';
import { NewVolumes, type Sources } from './NewVolumes';

const blacksad = 'wd:Q1000001';
const row = (volume: number, change: Partial<ListedVolume> = {}): ListedVolume => ({
  isbn: `979109999901${volume}`,
  work: `wd:Q200000${volume}`,
  title: 'Blacksad',
  series: 'Blacksad',
  volume,
  follow: blacksad,
  releaseDay: null,
  year: 2026,
  cover: null,
  ...change,
});
const list: NewAndUpcoming = {
  asOf: '2026-12-01T12:00:00.000Z',
  new: [row(5, { releaseDay: '2026-11-30' }), row(4)],
  upcoming: [row(6, { releaseDay: '2026-12-10' }), row(7)],
};
const follow: Follow = { series: blacksad, anchorIsbn: '9791099999016', status: 'following', updatedAt: '2026-11-20T09:00:00.000Z', since: '2026-11-20T09:00:00.000Z' };

// `answer`: what the screen gets, the server's list or the one kept on the device; null: none.
async function newScreen(answer: NewList | null = { list, kept: false }, saved: Follow = follow) {
  const { space, stored } = memorySpace();
  await saveFollow(space, saved);
  const kept: NewAndUpcoming[] = [];
  const sources: Sources = {
    open: () => Promise.resolve(space),
    newList: () => Promise.resolve(answer ?? undefined),
    keep: (changed) => {
      kept.push(changed);
      return Promise.resolve();
    },
  };
  render(<NewVolumes sources={sources} />);
  return { follows: () => stored(followCollection).map(({ value }) => value as Follow), kept };
}

const rowsOf = (name: string) =>
  within(screen.getByRole('region', { name }))
    .getAllByRole('listitem')
    .map((each) => within(each).getByRole('link').textContent);
// The text of a row: its link holds the Series, the Volume and the day; the cover sits beside it.

afterEach(cleanup);

describe('New & upcoming screen', () => {
  test('shows New, newest first, then Upcoming in day order with "date not known" last; each row opens the Book page', async () => {
    await newScreen();

    await screen.findByRole('region', { name: 'New' });
    expect(rowsOf('New')).toEqual(['BlacksadVolume 5Nov 30, 2026', 'BlacksadVolume 42026']);
    expect(rowsOf('Upcoming')).toEqual(['BlacksadVolume 6Dec 10, 2026', 'BlacksadVolume 7date not known']);
    expect(within(screen.getByRole('region', { name: 'New' })).getAllByRole('link')[0].getAttribute('href')).toBe(
      '/book?work=wd%3AQ2000005&isbn=9791099999015',
    );
    expect(screen.queryByText(/^As of/)).toBeNull();
  });

  test('Dismiss writes the Volume on the follow record, takes the row away and keeps the list on the device', async () => {
    const { follows, kept } = await newScreen();

    const volume4 = (await screen.findAllByRole('listitem')).find((each) => each.textContent?.includes('Volume 4'))!;
    fireEvent.click(within(volume4).getByRole('button', { name: 'Dismiss' }));

    await waitFor(() => expect(rowsOf('New')).toEqual(['BlacksadVolume 5Nov 30, 2026']));
    expect(follows()).toEqual([expect.objectContaining({ dismissed: ['4'], since: follow.since })]);
    expect(kept.at(-1)?.new.map(({ volume }) => volume)).toEqual([5]);
    expect(screen.queryAllByRole('button', { name: 'Dismiss' })).toHaveLength(1);
  });

  test('a Volume dismissed on this device, whose save waits, stays away when the server still lists it', async () => {
    await newScreen({ list, kept: false }, { ...follow, dismissed: ['5'] });

    await screen.findByRole('region', { name: 'New' });
    expect(rowsOf('New')).toEqual(['BlacksadVolume 42026']);
  });

  test('offline, the list kept on the device shows with the day it is from', async () => {
    await newScreen({ list, kept: true });

    expect(await screen.findByText('As of Dec 1, 2026')).toBeTruthy();
    expect(rowsOf('New')).toHaveLength(2);
  });

  test('offline with no list kept on this device: the screen says so', async () => {
    await newScreen(null);

    expect(await screen.findByText(/No connection/)).toBeTruthy();
  });

  test('nothing New or Upcoming: one card says so', async () => {
    await newScreen({ list: { ...list, new: [], upcoming: [] }, kept: false });

    expect(await screen.findByText(/No New or Upcoming Volume/)).toBeTruthy();
    expect(screen.queryAllByRole('region')).toEqual([]);
  });
});

describe('Release Reports (ADR 0023)', () => {
  test('a Volume only the reader\'s own report says is marked "Unconfirmed"; one with no ISBN opens no Book page', async () => {
    await newScreen({
      list: { ...list, new: [row(5, { unconfirmed: true, releaseDay: '2026-11-30' })], upcoming: [row(8, { isbn: null, work: null, releaseDay: '2027-01-20', unconfirmed: true })] },
      kept: false,
    });

    const fresh = await screen.findByRole('region', { name: 'New' });
    expect(within(fresh).getByText('Unconfirmed')).toBeTruthy();
    const upcoming = screen.getByRole('region', { name: 'Upcoming' });
    expect(within(upcoming).queryByRole('link')).toBeNull();
    expect(within(upcoming).getByRole('listitem').textContent).toContain('Volume 8');
    expect(within(upcoming).getByText('Unconfirmed')).toBeTruthy();
  });
});
