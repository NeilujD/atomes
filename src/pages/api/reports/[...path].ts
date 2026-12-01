// Release Reports, for the Account of the browser session only: src/lib/server/release-reports-api.ts.
import type { APIRoute } from 'astro';
import { catalog } from '../../../lib/catalog/instance';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { authDeps, experimentalSettings, libraryStore } from '../../../lib/server/instance';
import { handleReportRequest } from '../../../lib/server/release-reports-api';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  return handleReportRequest(request, {
    account: reader.account,
    reports: catalog().reports,
    library: libraryStore(),
    othersUnconfirmed: experimentalSettings().othersUnconfirmed(reader.account),
  });
};
