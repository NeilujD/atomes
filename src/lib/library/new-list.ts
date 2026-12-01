// The New & upcoming list on the device (ADR 0023): the server computes it
// (GET /api/new); the device keeps the last answer in the local copy of the
// Account, so the screen opens offline with "As of <day>". Sign-out clears
// it with the local copy (src/lib/auth/device-data.ts).
import type { LocalCopy } from '../space/local-copy';
import { instanceOwner } from '../space/instance-store';
import { isNetworkFailure } from '../network';
import type { NewAndUpcoming } from './new-volumes';

export const newListPath = '/api/new';

// `kept`: the server could not be reached; this is the list kept on the device.
export interface NewList {
  list: NewAndUpcoming;
  kept: boolean;
}

const keyOf = (account: string) => `${instanceOwner(account)}/new-volumes`;

export interface NewListDeps {
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  localCopy: Pick<LocalCopy, 'read' | 'write'>;
}

// Undefined offline when the device kept no list for this Account. Throws
// when the server answers with an error.
export async function askNewList(account: string, deps: NewListDeps): Promise<NewList | undefined> {
  let response: Response;
  try {
    response = await deps.fetch(newListPath, { cache: 'no-store', credentials: 'same-origin' });
  } catch (error) {
    if (!isNetworkFailure(error)) throw error;
    const kept = await deps.localCopy.read(keyOf(account));
    return kept?.[0] ? { list: kept[0].value as NewAndUpcoming, kept: true } : undefined;
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${newListPath}`);
  const list = (await response.json()) as NewAndUpcoming;
  await keepNewList(account, list, deps.localCopy);
  return { list, kept: false };
}

export function keepNewList(account: string, list: NewAndUpcoming, localCopy: Pick<LocalCopy, 'write'>): Promise<void> {
  return localCopy.write(keyOf(account), [{ rkey: 'list', value: list }]);
}
