// Test fake: the EditionStore contract in memory. Values are cloned on the way
// in and out, as IndexedDB does.
import type { EditionStore, KeptEdition } from './edition-store';

export function memoryEditionStore(): EditionStore & { kept: Map<string, KeptEdition> } {
  const kept = new Map<string, KeptEdition>();
  return {
    kept,
    read: (isbns) => Promise.resolve(new Map(isbns.flatMap((isbn) => (kept.has(isbn) ? [[isbn, structuredClone(kept.get(isbn)!)] as const] : [])))),
    write: (editions) => {
      for (const each of editions) kept.set(each.edition.isbn, structuredClone(each));
      return Promise.resolve();
    },
    clear: () => {
      kept.clear();
      return Promise.resolve();
    },
  };
}
