// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { offerAlerts } from './device';

const key = 'BOr7t9YqHkYbgvkcqmz7xGdbDcwJbsjq4hFQ7oZ4mOOPa1YBm9tS1T8qzWb0rd8D_Lxv7S3ndfZpOGxXcY2kBcU';
const send = () => Promise.resolve(new Response(null, { status: 204 }));

// A browser where push works: the permission answer comes when `answer` is called.
function browser(permission: NotificationPermission = 'default') {
  let answer: (permission: NotificationPermission) => void = () => undefined;
  const requestPermission = vi.fn(() => new Promise<NotificationPermission>((resolve) => (answer = resolve)));
  vi.stubGlobal('Notification', { permission, requestPermission });
  vi.stubGlobal('PushManager', class {});
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: () => Promise.resolve(undefined) } });
  return { requestPermission, answer: (given: NotificationPermission) => answer(given) };
}

function storage(asked = false) {
  const kept = new Map<string, string>(asked ? [['atomes.alerts-asked', 'yes']] : []);
  return { getItem: (name: string) => kept.get(name) ?? null, setItem: (name: string, value: string) => void kept.set(name, value) };
}

// Whether the promise has settled once the queued work has run.
async function settled(promise: Promise<unknown>) {
  let done = false;
  void promise.then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve, 0));
  return done;
}

beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: false })));
afterEach(() => vi.unstubAllGlobals());

describe('offerAlerts', () => {
  test('resolves only once the reader has answered the permission prompt', async () => {
    const shown = browser();
    const asking = offerAlerts(send, key, storage());

    expect(shown.requestPermission).toHaveBeenCalledOnce();
    expect(await settled(asking)).toBe(false);
    shown.answer('denied');
    expect(await settled(asking)).toBe(true);
  });

  test('also resolves when the reader allows and the device cannot subscribe', async () => {
    const shown = browser();
    const asking = offerAlerts(send, key, storage());
    shown.answer('granted');
    await expect(asking).resolves.toBeUndefined();
  });

  test.each([
    ['the device was asked already', () => offerAlerts(send, key, storage(true))],
    ['the instance sends no push', () => offerAlerts(send, null, storage())],
  ])('asks nothing and resolves at once when %s', async (_, offer) => {
    const shown = browser();
    const asking = offer();
    expect(shown.requestPermission).not.toHaveBeenCalled();
    expect(await settled(asking)).toBe(true);
  });

  test('asks nothing and resolves at once when the reader blocked notifications', async () => {
    const shown = browser('denied');
    const asking = offerAlerts(send, key, storage());
    expect(shown.requestPermission).not.toHaveBeenCalled();
    expect(await settled(asking)).toBe(true);
  });

  test('asks nothing and resolves at once when the browser has no push', async () => {
    const shown = browser();
    vi.stubGlobal('PushManager', undefined);
    Reflect.deleteProperty(window, 'PushManager');
    const asking = offerAlerts(send, key, storage());
    expect(shown.requestPermission).not.toHaveBeenCalled();
    expect(await settled(asking)).toBe(true);
  });
});
