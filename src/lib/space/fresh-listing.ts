// Shows a listing and, while it is not fresh (the stale local copy, or no
// network or a failing PDS and no copy), reads it again until the PDS answers: at once when the
// browser says it is back online, and every `retryMs`. The `online` event can
// come before the network works, or not come at all, so one read on it is not
// enough. Reconnect (src/lib/connection.ts) reads it again at once, fresh or not.
// `early` reads the listing kept on this device (Space.onDevice): the first
// read shows it while `load` waits for the network, unless `load` answers first.
import { reconnectEvent } from '../network';
import { isTemporaryFailure } from './queued-store';

export function freshListing<T extends { stale: boolean }>(
  load: () => Promise<T>,
  show: (listing: T) => void,
  fail: (error: unknown) => void,
  {
    retryMs = 10_000,
    events = globalThis,
    early,
  }: { retryMs?: number; events?: EventTarget; early?: () => Promise<T> } = {},
): { refresh: () => Promise<void> } {
  let retry: ReturnType<typeof setTimeout> | undefined;
  let waiting = false;
  let first = true;

  async function refresh() {
    clearTimeout(retry);
    let loaded = false;
    // Never after the store's answer; a failed early read shows nothing.
    if (first && early) {
      void early().then(
        (kept) => {
          if (!loaded) show(kept);
        },
        () => undefined,
      );
    }
    first = false;
    const loading = load().finally(() => (loaded = true));
    try {
      const listing = await loading;
      waiting = listing.stale;
      show(listing);
    } catch (error) {
      // A refusal from the PDS will not go away on its own: do not try again.
      waiting = isTemporaryFailure(error);
      fail(error);
    }
    if (waiting) retry = setTimeout(() => void refresh(), retryMs);
  }

  events.addEventListener('online', () => {
    if (waiting) void refresh();
  });
  // The network works again (src/lib/connection.ts checks it after `online`):
  // read again even a fresh listing, as another device may have changed the
  // Library meanwhile (ADR 0012).
  events.addEventListener(reconnectEvent, () => void refresh());

  return { refresh };
}
