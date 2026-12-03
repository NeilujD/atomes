import { describe, expect, test } from 'vitest';
import { catalogCacheName } from '../auth/device-data';
import type { Edition } from './catalog';
import { deviceCatalog, editionOldMs } from './device';
import { memoryEditionStore } from './edition-store.fake';

const onePiece56 = '9782723478991';
const onePiece112 = '9782344068922';
const unknown = '9791099999993';

const edition = (isbn: string, volume: number): Edition => ({
  isbn,
  title: 'One Piece',
  volumeTitle: null,
  authors: ['Eiichiro Oda'],
  publisher: 'Glénat',
  language: 'fre',
  format: null,
  cover: null,
  work: { id: `wd:Q${volume}`, title: `One Piece ${volume}` },
  series: { id: 'wd:Q673', title: 'One Piece', sameAs: [] },
  volumes: [volume],
  volume,
  sources: ['BnF'],
  fetchedAt: '2026-11-13T10:00:00.000Z',
});

// The Cache Storage calls the device Catalog uses, in memory.
function memoryCaches() {
  const caches = new Map<string, Map<string, Response>>();
  return {
    caches,
    storage: {
      open: (name: string) => {
        const cache = caches.get(name) ?? new Map<string, Response>();
        caches.set(name, cache);
        return Promise.resolve({
          match: (path: string) => Promise.resolve(cache.get(path)?.clone()),
          put: (path: string, response: Response) => {
            cache.set(path, response);
            return Promise.resolve();
          },
        });
      },
    },
  };
}

// The Atomes server: the Catalog answers of these paths; any other path is
// 404. `ask` is POST /api/catalog/editions: the Editions of a batch of ISBNs.
function server(answers: Record<string, unknown>) {
  const asked: { path: string; init: unknown }[] = [];
  const batches: string[][] = [];
  return {
    asked,
    batches,
    fetch: (path: string, init?: unknown) => {
      asked.push({ path, init });
      return Promise.resolve(path in answers ? Response.json(answers[path]) : new Response('{}', { status: 404 }));
    },
    ask: (isbns: string[]) => {
      batches.push(isbns);
      const known = (isbn: string) => answers[`/api/catalog/editions/${isbn}`] as Edition | undefined;
      return Promise.resolve({ editions: isbns.flatMap((isbn) => known(isbn) ?? []), notFound: isbns.filter((isbn) => !known(isbn)) });
    },
  };
}

const offline = () => Promise.reject(new TypeError('Failed to fetch'));
const days = 24 * 3600 * 1000;

// A device where the reader is signed in, unless the test says otherwise.
const catalog = (deps: Parameters<typeof deviceCatalog>[0]) =>
  deviceCatalog({ signedIn: () => true, stop: new AbortController().signal, store: memoryEditionStore(), ask: offline, ...deps });

describe('the Catalog data this device keeps', () => {
  test('keeps the Editions and the Edition Lines it is given, and reads them with no network', async () => {
    const { caches, storage } = memoryCaches();
    const store = memoryEditionStore();
    const online = server({
      [`/api/catalog/editions/${onePiece56}`]: edition(onePiece56, 56),
      [`/api/catalog/editions/${onePiece56}/volumes`]: { series: null, volumes: [edition(onePiece56, 56), edition(onePiece112, 112)] },
    });
    await catalog({ caches: storage, store, fetch: online.fetch, ask: online.ask }).keep([onePiece56], [onePiece56]);

    const device = catalog({ caches: storage, store, fetch: offline });

    expect((await device.edition(onePiece56))?.work.id).toBe('wd:Q56');
    expect((await device.line(onePiece56))?.map(({ volume }) => volume)).toEqual([56, 112]);
    expect([...caches.keys()]).toEqual([catalogCacheName]);
  });

  test('nothing kept: no Edition and no Edition Line, never a guess', async () => {
    const device = catalog({ caches: memoryCaches().storage, fetch: offline });

    expect(await device.edition(unknown)).toBeUndefined();
    expect(await device.line(unknown)).toBeUndefined();
  });

  test('asks the Atomes server only for ISBNs: the Editions in one request, an Edition Line with a plain GET', async () => {
    const online = server({ [`/api/catalog/editions/${onePiece56}`]: edition(onePiece56, 56) });

    await catalog({ caches: memoryCaches().storage, fetch: online.fetch, ask: online.ask }).keep([onePiece56, unknown, onePiece56], [onePiece56]);

    expect(online.batches).toEqual([[onePiece56, unknown]]);
    expect(online.asked).toEqual([{ path: `/api/catalog/editions/${onePiece56}/volumes`, init: undefined }]);
  });

  test('asks only what is not kept yet: an Edition, and an Edition Line', async () => {
    const { storage } = memoryCaches();
    const store = memoryEditionStore();
    const answers = {
      [`/api/catalog/editions/${onePiece56}`]: edition(onePiece56, 56),
      [`/api/catalog/editions/${onePiece56}/volumes`]: { series: null, volumes: [edition(onePiece56, 56)] },
    };
    const first = server(answers);
    await catalog({ caches: storage, store, fetch: first.fetch, ask: first.ask }).keep([onePiece56], [onePiece56]);
    const again = server(answers);

    expect(await catalog({ caches: storage, store, fetch: again.fetch, ask: again.ask }).keep([onePiece56], [onePiece56, onePiece112])).toBe(true);

    expect(again.batches).toEqual([]);
    expect(again.asked.map(({ path }) => path)).toEqual([`/api/catalog/editions/${onePiece112}/volumes`]);
  });

  test('refreshLines asks every Edition Line again, as it grows; never a kept Edition', async () => {
    const { storage } = memoryCaches();
    const store = memoryEditionStore();
    const answers = {
      [`/api/catalog/editions/${onePiece56}`]: edition(onePiece56, 56),
      [`/api/catalog/editions/${onePiece56}/volumes`]: { series: null, volumes: [edition(onePiece56, 56)] },
    };
    const first = server(answers);
    await catalog({ caches: storage, store, fetch: first.fetch, ask: first.ask }).keep([onePiece56], [onePiece56]);
    const again = server({ ...answers, [`/api/catalog/editions/${onePiece56}/volumes`]: { series: null, volumes: [edition(onePiece56, 56), edition(onePiece112, 112)] } });

    await catalog({ caches: storage, store, fetch: again.fetch, ask: again.ask }).keep([onePiece56], [onePiece56], { refreshLines: true });

    expect(again.batches).toEqual([]);
    expect(again.asked.map(({ path }) => path)).toEqual([`/api/catalog/editions/${onePiece56}/volumes`]);
    expect((await catalog({ caches: storage, store, fetch: offline }).line(onePiece56))?.length).toBe(2);
  });

  test('an unreadable kept answer counts as not kept', async () => {
    const { storage } = memoryCaches();
    const cache = await storage.open(catalogCacheName);
    await cache.put(`/api/catalog/editions/${onePiece56}`, new Response('{not json'));
    await cache.put(`/api/catalog/editions/${onePiece56}/volumes`, new Response('{not json'));
    await cache.put(`/api/catalog/editions/${onePiece112}/volumes`, Response.json({ volumes: 'none' }));
    const device = catalog({ caches: storage, fetch: offline });

    expect(await device.edition(onePiece56)).toBeUndefined();
    expect(await device.line(onePiece56)).toBeUndefined();
    expect(await device.line(onePiece112)).toBeUndefined();
  });

  test('writes nothing once sign-out clears the device, even for an answer already on its way', async () => {
    const store = memoryEditionStore();
    let answer: (editions: { editions: Edition[]; notFound: string[] }) => void = () => undefined;
    const slow = () => new Promise<{ editions: Edition[]; notFound: string[] }>((resolve) => (answer = resolve));
    const signOut = new AbortController();
    const keeping = catalog({ caches: memoryCaches().storage, store, ask: slow, stop: signOut.signal }).keep([onePiece56], []);
    await new Promise((resolve) => setTimeout(resolve, 0));

    signOut.abort();
    answer({ editions: [edition(onePiece56, 56)], notFound: [] });

    expect(await keeping).toBe(false);
    expect(store.kept.size).toBe(0);
  });

  test('asks nothing once sign-out happens while it looks at what is kept', async () => {
    const store = memoryEditionStore();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slowStore = { ...store, read: async (isbns: string[]) => (await gate, store.read(isbns)) };
    const online = server({ [`/api/catalog/editions/${onePiece56}`]: edition(onePiece56, 56) });
    const signOut = new AbortController();
    const keeping = catalog({ caches: memoryCaches().storage, store: slowStore, ask: online.ask, stop: signOut.signal }).keep([onePiece56], []);
    await new Promise((resolve) => setTimeout(resolve, 0));

    signOut.abort();
    release();

    expect(await keeping).toBe(false);
    expect(online.batches).toEqual([]);
  });

  test('writes nothing when the reader signed out in another tab', async () => {
    const store = memoryEditionStore();
    const online = server({ [`/api/catalog/editions/${onePiece56}`]: edition(onePiece56, 56) });
    const device = catalog({ caches: memoryCaches().storage, store, ask: online.ask, signedIn: () => false });

    await device.keep([onePiece56], []);
    await device.editions([onePiece56]);

    expect(store.kept.size).toBe(0);
    expect(online.batches).toEqual([]);
  });

  test('says whether everything was asked: false when the network failed, and keeps what it has', async () => {
    const { storage } = memoryCaches();
    const store = memoryEditionStore();
    const online = server({ [`/api/catalog/editions/${onePiece56}`]: edition(onePiece56, 56) });
    expect(await catalog({ caches: storage, store, ask: online.ask }).keep([onePiece56, unknown], [])).toBe(true);

    const device = catalog({ caches: storage, store, fetch: offline });

    expect(await device.keep([onePiece112], [onePiece56])).toBe(false);
    expect((await device.edition(onePiece56))?.volume).toBe(56);
  });

  test('an answer kept by an older service worker, with no `volumes`, has its one Volume', async () => {
    const { storage } = memoryCaches();
    const old: Partial<Edition> = edition(onePiece56, 56);
    delete old.volumes;
    await (await storage.open(catalogCacheName)).put(`/api/catalog/editions/${onePiece56}`, Response.json(old));

    expect((await catalog({ caches: storage, fetch: offline }).edition(onePiece56))?.volumes).toEqual([56]);
  });

  test('knows the covers this device has seen, to show none it would have to ask for', async () => {
    const { storage } = memoryCaches();
    await (await storage.open(catalogCacheName)).put(`/api/catalog/editions/${onePiece56}/cover`, new Response('jpeg'));
    const device = catalog({ caches: storage, fetch: offline });

    expect(await device.hasCover(onePiece56)).toBe(true);
    expect(await device.hasCover(onePiece112)).toBe(false);
  });

  test('with no Cache Storage (not a secure origin), it keeps nothing and knows nothing', async () => {
    const online = server({});
    const device = catalog({ caches: undefined, fetch: online.fetch });

    expect(await device.keep([onePiece56], [onePiece56])).toBe(false);
    expect(await device.edition(onePiece56)).toBeUndefined();
    expect(await device.hasCover(onePiece56)).toBe(false);
    expect(online.asked).toEqual([]);
  });
});

describe('the Editions a screen reads from this device', () => {
  const isbn = (n: number) => `978${String(n).padStart(9, '0')}0`;

  test('gives the kept Editions with no request, and asks the missing ones in one request per 500, kept for next time', async () => {
    const isbns = Array.from({ length: 1001 }, (_, n) => isbn(n));
    const online = server(Object.fromEntries(isbns.map((each, n) => [`/api/catalog/editions/${each}`, edition(each, n + 1)])));
    const store = memoryEditionStore();

    const first = await catalog({ store, ask: online.ask }).editions(isbns);
    const again = server({});
    const second = await catalog({ store, ask: again.ask }).editions(isbns);

    expect(first.size).toBe(1001);
    expect(online.batches.map((batch) => batch.length)).toEqual([500, 500, 1]);
    expect(second.size).toBe(1001);
    expect(again.batches).toEqual([]);
  });

  test('leaves out an ISBN the Catalog cannot answer, and asks it again on the next read', async () => {
    const device = catalog({ store: memoryEditionStore(), ask: offline });
    expect((await device.editions([onePiece56])).size).toBe(0);

    const online = server({ [`/api/catalog/editions/${onePiece56}`]: edition(onePiece56, 56) });
    const back = catalog({ store: memoryEditionStore(), ask: online.ask });

    expect((await back.editions([onePiece56, unknown])).get(onePiece56)?.volume).toBe(56);
    await back.editions([unknown]);
    expect(online.batches).toEqual([[onePiece56, unknown], [unknown]]);
  });

  test('an old Edition shows at once, then the Catalog is asked in the background and the newer one comes', async () => {
    const store = memoryEditionStore();
    await store.write([{ edition: edition(onePiece56, 56), keptAt: 0 }, { edition: edition(onePiece112, 112), keptAt: editionOldMs }]);
    const newer = { ...edition(onePiece56, 56), title: 'One Piece (new)' };
    const online = server({ [`/api/catalog/editions/${onePiece56}`]: newer });
    const updates: Map<string, Edition>[] = [];

    const shown = await catalog({ store, ask: online.ask, now: () => editionOldMs + days }).editions([onePiece56, onePiece112], (each) => updates.push(each));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(shown.get(onePiece56)?.title).toBe('One Piece');
    expect(online.batches).toEqual([[onePiece56]]);
    expect(updates.map((each) => [...each.values()].map(({ title }) => title))).toEqual([['One Piece (new)']]);
    expect(store.kept.get(onePiece56)?.edition.title).toBe('One Piece (new)');
  });

  test('a screen and the Shelf Check keep of the same page ask an Edition once', async () => {
    const online = server({ [`/api/catalog/editions/${onePiece56}`]: edition(onePiece56, 56) });
    const device = catalog({ caches: memoryCaches().storage, ask: online.ask });

    await Promise.all([device.keep([onePiece56], []), device.editions([onePiece56])]);
    await device.editions([onePiece56]);

    expect(online.batches).toEqual([[onePiece56]]);
  });

  test('after a Series Correction, asks the Edition again and keeps the new one', async () => {
    const store = memoryEditionStore();
    await store.write([{ edition: edition(onePiece56, 56), keptAt: 0 }]);
    const corrected = { ...edition(onePiece56, 56), series: { id: 'wd:Q1', title: 'Other', sameAs: [] } };
    const online = server({ [`/api/catalog/editions/${onePiece56}`]: corrected });
    const device = catalog({ store, ask: online.ask, now: () => 1 });

    await device.askAgain([onePiece56]);

    expect((await device.editions([onePiece56])).get(onePiece56)?.series?.id).toBe('wd:Q1');
  });
});
