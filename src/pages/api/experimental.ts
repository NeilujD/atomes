// The Experimental switch of Settings, for the Account of the browser session only: src/lib/server/experimental.ts.
// PUT: the middleware refuses it from another site (security.ts).
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../lib/server/auth';
import { authDeps, experimentalSettings } from '../../lib/server/instance';
import { handleExperimentalRequest } from '../../lib/server/experimental';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  return handleExperimentalRequest(request, { account: reader.account, experimental: experimentalSettings() });
};
