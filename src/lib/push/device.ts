// New Volume alerts on this device (ADR 0023): the browser's push
// subscription, kept by the instance (src/lib/server/push-api.ts). The
// service worker shows each push (public/sw.js); it is registered in a built
// server only, so alerts cannot turn on with `bun run dev`.
import { pageLanguage } from '../i18n/i18n';

const pushPath = '/api/push';
const subscriptionPath = '/api/push/subscription';
// Series Onboarding asks for the permission once per device.
const askedKey = 'atomes.alerts-asked';

type Send = (input: string, init?: RequestInit) => Promise<Response>;

// The VAPID key of the instance; null when it sends no push (no PUSH_* keys),
// or when the server cannot say: then the switches stay hidden.
export async function pushKey(send: Send): Promise<string | null> {
  try {
    const response = await send(pushPath, { cache: 'no-store', credentials: 'same-origin' });
    return response.ok ? ((await response.json()) as { publicKey: string | null }).publicKey : null;
  } catch {
    return null;
  }
}

// `home-screen`: iOS and iPadOS give push only to the app added to the Home
// Screen, so Settings shows how to add it, and nothing asks for permission.
export type AlertsSupport = 'available' | 'home-screen' | 'unsupported';

export function alertsSupport(): AlertsSupport {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return 'home-screen';
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window ? 'available' : 'unsupported';
}

// The subscription of this browser; none with no service worker.
export async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker?.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

// A short name for the device, kept with its subscription: "Safari on iPhone".
function deviceName(): string {
  const agent = navigator.userAgent;
  const platform = ['iPhone', 'iPad', 'Android', 'Windows', 'Mac', 'Linux'].find((each) => agent.includes(each === 'Mac' ? 'Macintosh' : each)) ?? '';
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : '';
  return [browser, platform].filter(Boolean).join(' on ');
}

// Sends the subscription to the instance, with this device's language for the push text.
export async function keepSubscription(send: Send, subscription: PushSubscription): Promise<boolean> {
  const { endpoint, keys } = subscription.toJSON();
  const response = await send(subscriptionPath, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint, keys, device: deviceName(), language: pageLanguage() }),
  }).catch(() => undefined);
  return response?.ok === true;
}

// Asks for the permission, then subscribes. Call it in the tap handler: the
// permission prompt needs the tap, and it is asked before any wait.
export async function turnOnAlerts(send: Send, publicKey: string): Promise<'on' | 'denied' | 'failed'> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return 'failed';
  const options = { userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0)) };
  const subscribe = () => registration.pushManager.subscribe(options);
  const subscription = await subscribe().catch(async () => {
    // One made with keys the instance no longer has: a new one.
    await (await registration.pushManager.getSubscription())?.unsubscribe();
    return subscribe().catch(() => undefined);
  });
  if (!subscription) return 'failed';
  if (await keepSubscription(send, subscription)) return 'on';
  await subscription.unsubscribe();
  return 'failed';
}

// The switch turned off, or a sign-out: the instance deletes the subscription
// (while the session still holds), then the browser ends it.
export async function forgetAlerts(send: Send, subscription: Pick<PushSubscription, 'endpoint' | 'unsubscribe'>): Promise<void> {
  await send(subscriptionPath, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  }).catch(() => undefined);
  await subscription.unsubscribe().catch(() => false);
}

// Series Onboarding, "Tell me when a new Volume is out" on: the permission is
// asked once per device, never where push cannot work. Resolves once the
// reader has answered (and the device has subscribed), at once when nothing
// is asked: a page that leaves before that closes the prompt.
export function offerAlerts(send: Send, publicKey: string | null, storage: Pick<Storage, 'getItem' | 'setItem'>): Promise<void> {
  if (!publicKey || storage.getItem(askedKey) || alertsSupport() !== 'available' || Notification.permission === 'denied') return Promise.resolve();
  storage.setItem(askedKey, 'yes');
  return turnOnAlerts(send, publicKey).then(
    () => undefined,
    () => undefined,
  );
}
