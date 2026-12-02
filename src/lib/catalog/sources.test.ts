import { afterEach, expect, test, vi } from 'vitest';
import { politeFetch } from './sources';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// CORE-281: after the v1.4.0 migration, the queue held hours of calls and every lookup waited.
test('a call whose turn in the queue is more than 15 s away fails at once and keeps no turn', async () => {
  vi.useFakeTimers();
  const asked: string[] = [];
  vi.stubGlobal('fetch', (url: string) => {
    asked.push(url);
    return Promise.resolve(new Response('ok'));
  });
  const fetch = politeFetch('Atomes/test');

  // Turns at 0, 1.1 s … 14.3 s: each waits 15 s or less.
  const queued = Array.from({ length: 14 }, (_, i) => fetch(`https://catalogue.bnf.fr/${i}`));
  await expect(fetch('https://catalogue.bnf.fr/late')).rejects.toThrow('catalogue.bnf.fr queue full: 14 calls waiting');
  // Another host has its own queue.
  await expect(fetch('https://inventaire.io/now')).resolves.toBeInstanceOf(Response);

  await vi.advanceTimersByTimeAsync(15_400);
  await Promise.all(queued);
  expect(asked).not.toContain('https://catalogue.bnf.fr/late');
  // The refused call booked nothing: the queue is empty again.
  await expect(fetch('https://catalogue.bnf.fr/next')).resolves.toBeInstanceOf(Response);
});
