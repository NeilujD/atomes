// The Catalog data this device keeps, so that the screens show the books at
// once and Shelf Check answers with no network (CORE-37, ADR 0002):
// - the Editions of the Library, in IndexedDB (edition-store.ts), each with
//   the time this device got it. A screen reads them first, and asks the
//   Catalog only for those missing or old, in one request per 500 ISBNs;
// - the Edition Lines of the Followed Series: the Catalog's own answers, kept
//   under their paths in the cache of the service worker (public/sw.js),
//   which also keeps every answer and cover the pages saw.
// Book data only, never Library data; sign-out deletes it
// (src/lib/auth/device-data.ts).
import { accountKey } from '../auth/gate-boot';
import type { Edition } from './catalog';
import { askEditions, batches, coverPath, editionPath, volumesPath, withVolumes, type Answered } from './client';
import { indexedDbEditions, type EditionStore, type KeptEdition } from './edition-store';

// CATALOG_CACHE in public/sw.js (the worker cannot import it; device-data.test.ts checks they match).
export const catalogCacheName = 'atomes-catalog';

// A device Edition older than this still shows at once, and is asked again
// in the background: the Catalog changes an Edition seldom (a fill, a Series
// Correction made on another device).
export const editionOldMs = 7 * 24 * 3600 * 1000;

// Aborted when sign-out clears this device (src/lib/auth/device-data.ts): a
// keep still running on the page then writes nothing more, so the data it
// deleted does not come back with the reader's books.
const signOut = new AbortController();
export function stopKeeping(): void {
  signOut.abort();
}

// The account the device saw last; gone once the reader signed out, in any tab.
function savedAccount(): boolean {
  try {
    return globalThis.localStorage?.getItem(accountKey) != null;
  } catch {
    return false;
  }
}

// What a Shelf Check reads of the device: never the network.
export interface DeviceCatalog {
  // Undefined when this device keeps no answer for the ISBN.
  edition(isbn: string): Promise<Edition | undefined>;
  // The Volumes of the Edition Line of `anchor` (`/volumes`); undefined when not kept.
  line(anchor: string): Promise<Edition[] | undefined>;
  // Whether this device keeps the cover of the ISBN (the service worker keeps
  // those the pages showed): offline, a cover it does not have is not asked for.
  hasCover(isbn: string): Promise<boolean>;
}

export interface KeptCatalog extends DeviceCatalog {
  // Asks the Atomes server for the Editions of `isbns` and the Edition Lines
  // of `anchors` not kept yet; with `refreshLines`, for every Edition Line
  // again (a line grows as Volumes come out). A kept Edition is not asked
  // (a screen asks an old one again). Only ISBNs go. True when every one was
  // answered, a 404 included; false when the network failed, the device
  // cannot keep, or the reader signed out meanwhile.
  keep(isbns: string[], anchors: string[], options?: { refreshLines?: boolean }): Promise<boolean>;
  // The Editions of `isbns` for a screen: those kept on this device, and the
  // Catalog's answers for those missing, kept for next time. An ISBN the
  // Catalog cannot answer for now is left out. An old one shows as kept, is
  // asked again in the background, and `updated` gets the new answers.
  editions(isbns: string[], updated?: (asked: Map<string, Edition>) => void): Promise<Map<string, Edition>>;
  // Asks the Catalog again for these Editions (a Series Correction changed
  // them), and keeps the answers.
  askAgain(isbns: string[]): Promise<void>;
}

type CacheCalls = Pick<Cache, 'match' | 'put'>;
// The Catalog's answer for one ISBN; `answered` false when it could not say.
type Asked = { edition: Edition | undefined; answered: boolean };

export function deviceCatalog({
  caches = globalThis.caches,
  // Sign-out cancels a request still on its way.
  fetch = (path) => globalThis.fetch(path, { signal: signOut.signal }),
  ask = askEditions,
  store = indexedDbEditions(),
  now = Date.now,
  stop = signOut.signal,
  signedIn = savedAccount,
}: {
  // Undefined outside a secure origin.
  caches?: { open(name: string): Promise<CacheCalls> };
  fetch?: (path: string) => Promise<Response>;
  // One request for at most 500 ISBNs (client.ts).
  ask?: typeof askEditions;
  // Undefined where the browser has no IndexedDB.
  store?: EditionStore;
  now?: () => number;
  stop?: AbortSignal;
  signedIn?: () => boolean;
}): KeptCatalog {
  const open = () => caches?.open(catalogCacheName);
  const stopped = () => stop.aborted || !signedIn();
  // The answers asked on this page, by ISBN, so that two screens or a screen
  // and a keep never ask one twice. One the Catalog could not give is
  // forgotten, to be asked on the next read.
  const asked = new Map<string, Promise<Asked>>();

  // An entry that cannot be read (cut short, another shape) counts as not kept.
  async function read(path: string): Promise<unknown> {
    try {
      const response = await (await open())?.match(path);
      return response?.ok ? await response.json() : undefined;
    } catch {
      return undefined;
    }
  }

  async function askLine(cache: CacheCalls, path: string): Promise<boolean> {
    if (stopped()) return false;
    try {
      const response = await fetch(path);
      if (stopped()) return false;
      if (response.ok) await cache.put(path, response);
      return response.ok || response.status === 404;
    } catch {
      return false;
    }
  }

  async function askBatch(batch: string[]): Promise<Map<string, Asked>> {
    if (stopped()) return new Map();
    try {
      const { editions, notFound } = await ask(batch);
      if (stopped()) return new Map();
      const keptAt = now();
      await store?.write(editions.map((edition) => ({ edition, keptAt }))).catch(() => undefined);
      return new Map<string, Asked>([
        ...editions.map((edition) => [edition.isbn, { edition, answered: true }] as const),
        ...notFound.map((isbn) => [isbn, { edition: undefined, answered: true }] as const),
      ]);
    } catch {
      return new Map();
    }
  }

  // The Catalog's answers, one request per 500 ISBNs not asked yet on this page (all with `again`).
  function askCatalog(isbns: string[], again = false): Promise<Asked[]> {
    for (const batch of batches(isbns.filter((isbn) => again || !asked.has(isbn)))) {
      const answers = askBatch(batch);
      for (const isbn of batch) {
        const answer = answers.then((all) => all.get(isbn) ?? { edition: undefined, answered: false });
        asked.set(isbn, answer);
        void answer.then(({ edition }) => {
          if (!edition && asked.get(isbn) === answer) asked.delete(isbn);
        });
      }
    }
    return Promise.all([...new Set(isbns)].map((isbn) => asked.get(isbn)!));
  }

  const readKept = async (isbns: string[]): Promise<Map<string, KeptEdition>> => (await store?.read(isbns).catch(() => undefined)) ?? new Map();

  return {
    async edition(isbn) {
      const kept = (await readKept([isbn])).get(isbn)?.edition;
      if (kept) return kept;
      // An answer the service worker kept: a page asked for it.
      const answer = (await read(editionPath(isbn))) as Answered | undefined;
      return answer && typeof answer === 'object' && typeof answer.isbn === 'string' ? withVolumes(answer) : undefined;
    },
    async line(anchor) {
      const answer = (await read(volumesPath(anchor))) as { volumes?: unknown } | undefined;
      return Array.isArray(answer?.volumes) ? (answer.volumes as Answered[]).map(withVolumes) : undefined;
    },
    async hasCover(isbn) {
      return Boolean(await (await open())?.match(coverPath(isbn)).catch(() => undefined));
    },
    async keep(isbns, anchors, { refreshLines = false } = {}) {
      const cache = await open();
      if (!cache || !store || stopped()) return false;
      const unique = [...new Set(isbns)];
      const kept = await readKept(unique);
      const editions = askCatalog(unique.filter((isbn) => !kept.has(isbn)));
      const notKept = async (path: string) => ((await cache.match(path)) ? [] : [path]);
      const lines = [...new Set(anchors.map(volumesPath))];
      const paths = refreshLines ? lines : (await Promise.all(lines.map(notKept))).flat();
      const [answers, linesAnswered] = await Promise.all([editions, Promise.all(paths.map((path) => askLine(cache, path)))]);
      return answers.every(({ answered }) => answered) && linesAnswered.every(Boolean) && !stopped();
    },
    async editions(isbns, updated) {
      const unique = [...new Set(isbns)];
      const kept = await readKept(unique);
      const found = new Map<string, Edition>([...kept].map(([isbn, { edition }]) => [isbn, edition]));
      const old = unique.filter((isbn) => kept.has(isbn) && now() - kept.get(isbn)!.keptAt >= editionOldMs);
      if (old.length > 0)
        void askCatalog(old).then((answers) => {
          const fresh = new Map(answers.flatMap(({ edition }) => (edition ? [[edition.isbn, edition] as const] : [])));
          if (fresh.size > 0) updated?.(fresh);
        });
      for (const { edition } of await askCatalog(unique.filter((isbn) => !kept.has(isbn)))) if (edition) found.set(edition.isbn, edition);
      return found;
    },
    async askAgain(isbns) {
      await askCatalog(isbns, true);
    },
  };
}

let shared: KeptCatalog | undefined;
// The device Catalog of this page: the screens, Shelf Check and its keep share one, so they ask an Edition once.
export const onDevice = (): KeptCatalog => (shared ??= deviceCatalog({}));

// After a Series Correction, this device asks again for the Edition and keeps
// it, and asks its Edition Line again: the service worker keeps the new line
// (network first), for Shelf Check offline too. The line it left is asked
// again when a page shows it.
export async function refreshCorrected(isbn: string): Promise<void> {
  await Promise.all([onDevice().askAgain([isbn]), globalThis.fetch(volumesPath(isbn))]).catch(() => undefined);
}
