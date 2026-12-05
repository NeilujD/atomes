import { describe, expect, test } from 'vitest';
import type { AccountId } from './accounts';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { createPushSubscriptions } from './push';
import { handlePushRequest } from './push-api';
import { makePushKeys } from './web-push';

const reader = 'account-reader' as AccountId;
const other = 'account-other' as AccountId;
const vapid = makePushKeys();
const keys = { p256dh: makePushKeys().publicKey, auth: Buffer.alloc(16, 3).toString('base64url') };
const endpoint = 'https://fcm.googleapis.com/fcm/send/reader-phone';

// `on`: the instance has its PUSH_* keys.
function setup(on = true) {
  const publicKey = on ? vapid.publicKey : undefined;
  const subscriptions = createPushSubscriptions(openDatabase(':memory:', librarySteps));
  const ask = (account: AccountId, method: string, path: string, body?: unknown) =>
    handlePushRequest(new Request(`http://127.0.0.1:4321${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), {
      account,
      subscriptions,
      publicKey,
      now: () => new Date('2026-12-01T10:00:00Z'),
    });
  return { subscriptions, ask };
}

describe('GET /api/push', () => {
  test('gives the public key, for the browser to subscribe with', async () => {
    const { ask } = setup();

    expect(await (await ask(reader, 'GET', '/api/push')).json()).toEqual({ publicKey: vapid.publicKey });
  });

  test('with no keys, push is off', async () => {
    const { ask } = setup(false);

    expect(await (await ask(reader, 'GET', '/api/push')).json()).toEqual({ publicKey: null });
  });
});

describe('PUT /api/push/subscription', () => {
  test('keeps the subscription of this device for the Account of the session, with its name and language', async () => {
    const { ask, subscriptions } = setup();

    const response = await ask(reader, 'PUT', '/api/push/subscription', { endpoint, keys, device: 'Safari on iPhone', language: 'fr' });

    expect(response.status).toBe(204);
    expect(subscriptions.of(reader)).toEqual([{ endpoint, ...keys, device: 'Safari on iPhone', language: 'fr', createdDay: '2026-12-01' }]);
    expect(subscriptions.of(other)).toEqual([]);
  });

  test('the same device again changes nothing but its language', async () => {
    const { ask, subscriptions } = setup();
    await ask(reader, 'PUT', '/api/push/subscription', { endpoint, keys, device: 'Phone', language: 'fr' });

    await ask(reader, 'PUT', '/api/push/subscription', { endpoint, keys, device: 'Phone', language: 'en' });

    expect(subscriptions.of(reader)).toMatchObject([{ endpoint, language: 'en' }]);
  });

  test.each([
    ['an http endpoint', { endpoint: 'http://fcm.googleapis.com/fcm/send/x', keys }],
    ['an endpoint of no push service', { endpoint: 'https://169.254.169.254/latest/meta-data', keys }],
    ['a short device key', { endpoint, keys: { ...keys, p256dh: Buffer.alloc(33, 4).toString('base64url') } }],
    ['a short auth secret', { endpoint, keys: { ...keys, auth: Buffer.alloc(8, 1).toString('base64url') } }],
    ['no keys', { endpoint }],
  ])('refuses %s', async (_, body) => {
    const { ask, subscriptions } = setup();

    const response = await ask(reader, 'PUT', '/api/push/subscription', { ...body, device: 'Phone', language: 'en' });

    expect(response.status).toBe(400);
    expect(subscriptions.of(reader)).toEqual([]);
  });

  test('with no keys, the instance keeps no subscription', async () => {
    const { ask, subscriptions } = setup(false);

    expect((await ask(reader, 'PUT', '/api/push/subscription', { endpoint, keys, device: 'Phone', language: 'en' })).status).toBe(404);
    expect(subscriptions.of(reader)).toEqual([]);
  });
});

describe('DELETE /api/push/subscription', () => {
  test('the switch turned off, or a sign-out on the device, deletes its subscription', async () => {
    const { ask, subscriptions } = setup();
    await ask(reader, 'PUT', '/api/push/subscription', { endpoint, keys, device: 'Phone', language: 'en' });

    expect((await ask(reader, 'DELETE', '/api/push/subscription', { endpoint })).status).toBe(204);

    expect(subscriptions.of(reader)).toEqual([]);
  });

  test('deletes only a subscription of the Account of the session', async () => {
    const { ask, subscriptions } = setup();
    await ask(reader, 'PUT', '/api/push/subscription', { endpoint, keys, device: 'Phone', language: 'en' });

    await ask(other, 'DELETE', '/api/push/subscription', { endpoint });

    expect(subscriptions.of(reader)).toHaveLength(1);
  });
});

describe('the subscriptions of an Account', () => {
  test('an Account delete deletes every subscription of the Account, and no other', async () => {
    const { ask, subscriptions } = setup();
    await ask(reader, 'PUT', '/api/push/subscription', { endpoint, keys, device: 'Phone', language: 'en' });
    await ask(other, 'PUT', '/api/push/subscription', { endpoint: `${endpoint}-2`, keys, device: 'Phone', language: 'en' });

    subscriptions.forget(reader);

    expect(subscriptions.of(reader)).toEqual([]);
    expect(subscriptions.of(other)).toHaveLength(1);
  });
});
