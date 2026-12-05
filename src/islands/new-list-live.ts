// The New & upcoming list of the signed-in reader, for the islands that show
// it (New & upcoming, Home, To Buy): the server's answer, else the one kept on
// this device (src/lib/library/new-list.ts).
import { openOwnSpace } from '../lib/auth/server-client';
import { askNewList, keepNewList, type NewList } from '../lib/library/new-list';
import type { NewAndUpcoming } from '../lib/library/new-volumes';
import { indexedDbLocalCopy } from '../lib/space/local-copy';
import type { Space } from '../lib/space/queued-store';

export const liveNewList = {
  open: async (): Promise<Space | undefined> => (await openOwnSpace())?.space,
  newList: async (): Promise<NewList | undefined> => {
    const own = await openOwnSpace();
    return own && askNewList(own.account.id, { fetch: (input, init) => fetch(input, init), localCopy: indexedDbLocalCopy() });
  },
  keep: async (list: NewAndUpcoming): Promise<void> => {
    const own = await openOwnSpace();
    if (own) await keepNewList(own.account.id, list, indexedDbLocalCopy());
  },
};
