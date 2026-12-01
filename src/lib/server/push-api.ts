// New Volume alerts on this device (ADR 0023), always for the Account of the
// browser session: no request names an Account.
//   GET    /api/push               { publicKey }: the VAPID key to subscribe
//                                  with; null when the instance has no keys
//                                  (push off, switches hidden).
//   PUT    /api/push/subscription  { endpoint, keys: { p256dh, auth }, device, language }
//                                  keeps the subscription of this device. 204.
//   DELETE /api/push/subscription  { endpoint }: deletes it (switch off, sign-out). 204.
// The nightly watch POSTs to the endpoint the browser gave, so only an https
// endpoint of a known push service is kept (web-push.ts).
import { parseLanguage } from '../i18n/i18n';
import type { AccountId } from './accounts';
import type { PushSubscriptions } from './push';
import { isPushEndpoint, isPushKeys } from './web-push';

export const pushPath = '/api/push';
export const subscriptionPath = '/api/push/subscription';

export interface PushApiDeps {
  account: AccountId;
  subscriptions: Pick<PushSubscriptions, 'save' | 'remove'>;
  // PUSH_PUBLIC_KEY; undefined when push is off.
  publicKey: string | undefined;
  now?: () => Date;
}

const noStore = { 'cache-control': 'no-store' };
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: noStore });
const done = () => new Response(null, { status: 204, headers: noStore });
const refused = (message: string) => reply(400, { error: 'InvalidSubscription', message });

// Longer than any endpoint of the push services, short enough for a row.
const maxEndpoint = 2048;
const maxDevice = 64;

export async function handlePushRequest(request: Request, deps: PushApiDeps): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === pushPath && request.method === 'GET') return reply(200, { publicKey: deps.publicKey ?? null });
  if (pathname !== subscriptionPath) return reply(404, { error: 'NotFound', message: 'Not found' });
  if (request.method !== 'PUT' && request.method !== 'DELETE') return reply(405, { error: 'MethodNotAllowed', message: 'Use PUT or DELETE' });

  const body = (await request.json().catch(() => undefined)) as Record<string, unknown> | undefined;
  const endpoint = body?.endpoint;
  if (typeof endpoint !== 'string' || endpoint.length > maxEndpoint) return refused('Give the endpoint of the subscription.');

  if (request.method === 'DELETE') {
    deps.subscriptions.remove(deps.account, endpoint);
    return done();
  }
  if (!deps.publicKey) return reply(404, { error: 'PushOff', message: 'This instance sends no push.' });
  if (!isPushEndpoint(endpoint)) return refused('The endpoint is not the https address of a known push service.');
  if (!isPushKeys(body?.keys)) return refused('Give the p256dh and auth keys of the subscription.');
  const device = typeof body.device === 'string' ? body.device.trim().slice(0, maxDevice) : '';
  const language = parseLanguage(typeof body.language === 'string' ? body.language : undefined) ?? 'en';
  const day = (deps.now?.() ?? new Date()).toISOString().slice(0, 10);
  deps.subscriptions.save(deps.account, { endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth, device, language }, day);
  return done();
}
