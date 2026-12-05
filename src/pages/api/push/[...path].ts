// New Volume alerts on this device, for the Account of the browser session only: src/lib/server/push-api.ts.
// PUT and DELETE: the middleware refuses them from another site (security.ts).
import type { APIRoute } from 'astro';
import { readerOf, signedOut } from '../../../lib/server/auth';
import { authDeps, pushSubscriptions } from '../../../lib/server/instance';
import { handlePushRequest } from '../../../lib/server/push-api';
import { push } from '../../../lib/server/settings';

export const ALL: APIRoute = async ({ request }) => {
  const reader = readerOf(request, await authDeps());
  if (!reader) return signedOut();
  return handlePushRequest(request, { account: reader.account, subscriptions: pushSubscriptions(), publicKey: push(process.env)?.publicKey });
};
