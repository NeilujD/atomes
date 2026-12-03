// The Editions this device keeps (device.ts), in IndexedDB next to the local
// copy of the Library: one read for all the Editions of a screen. Book data
// only, keyed by ISBN, with the time this device got each one; sign-out
// clears it (src/lib/auth/device-data.ts).
import type { Edition } from './catalog';

export interface KeptEdition {
  edition: Edition;
  // When this device got it from the Catalog (ms since 1970).
  keptAt: number;
}

export interface EditionStore {
  // The kept Editions of these ISBNs; an ISBN with none is left out.
  read(isbns: string[]): Promise<Map<string, KeptEdition>>;
  write(kept: KeptEdition[]): Promise<void>;
  clear(): Promise<void>;
}

const databaseName = 'atomes-editions';
const storeName = 'editions';

// Undefined where the browser has no IndexedDB.
export function indexedDbEditions(): EditionStore | undefined {
  if (typeof indexedDB === 'undefined') return undefined;
  let opened: Promise<IDBDatabase> | undefined;

  function open() {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Could not open the device Editions'));
    });
    return opened;
  }

  // One transaction; resolves when it commits.
  async function run(mode: IDBTransactionMode, action: (store: IDBObjectStore) => void): Promise<void> {
    const database = await open();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      action(transaction.objectStore(storeName));
      const fail = () => reject(transaction.error ?? new Error('Device Editions transaction failed'));
      transaction.oncomplete = () => resolve();
      transaction.onerror = fail;
      transaction.onabort = fail;
    });
  }

  return {
    async read(isbns) {
      const kept = new Map<string, KeptEdition>();
      await run('readonly', (store) => {
        for (const isbn of isbns) {
          const request = store.get(isbn) as IDBRequest<KeptEdition | undefined>;
          request.onsuccess = () => {
            if (request.result) kept.set(isbn, request.result);
          };
        }
      });
      return kept;
    },
    write: (kept) => run('readwrite', (store) => kept.forEach((each) => store.put(each, each.edition.isbn))),
    clear: () => run('readwrite', (store) => store.clear()),
  };
}
