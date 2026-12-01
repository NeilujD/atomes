// New & upcoming, for the Account of the browser session only: src/lib/server/new-volumes-api.ts.
import type { APIRoute } from 'astro';
import { catalog } from '../../lib/catalog/instance';
import { readerOf, signedOut } from '../../lib/server/auth';
import { authDeps, experimentalSettings, libraryDatabase, libraryStore } from '../../lib/server/instance';
import { handleNewRequest, launchDay } from '../../lib/server/new-volumes-api';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  const db = libraryDatabase();
  let day: string;
  try {
    day = launchDay(db, new Date());
  } finally {
    db.close();
  }
  return handleNewRequest(request, {
    account: reader.account,
    library: libraryStore(),
    catalog: catalog(),
    launchDay: day,
    othersUnconfirmed: experimentalSettings().othersUnconfirmed(reader.account),
  });
};
