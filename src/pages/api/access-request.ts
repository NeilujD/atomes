// The form of /request-access sends an Access Request here (askForAccess in src/lib/server/access-request-api.ts).
import type { APIRoute } from 'astro';
import { askForAccess } from '../../lib/server/access-request-api';
import { peerAddress } from '../../lib/server/client-ip';
import { accessRequestStore, emailSignInDeps } from '../../lib/server/instance';
import { accessRequests } from '../../lib/server/settings';

export const POST: APIRoute = async (context) => {
  const on = accessRequests(process.env);
  if (!on) return context.rewrite('/404');
  const { codes } = await emailSignInDeps();
  return askForAccess(context.request, { on, requests: accessRequestStore(), limits: codes }, peerAddress(context));
};
