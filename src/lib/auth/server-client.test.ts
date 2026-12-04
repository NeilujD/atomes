// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { memoryLocalCopy } from '../space/local-copy.fake';
import { openOwnSpace, serverAuthClient } from './server-client';
import { gate } from './session';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('an open that failed is tried again on the next ask; once open, the page shares one store', async () => {
  // The session check fails once (the server is restarting), then answers.
  const answers = [new Response(null, { status: 500 }), Response.json({ id: 'account-reader', handle: 'reader.example' })];
  vi.stubGlobal('fetch', () => Promise.resolve(answers.shift()));

  await expect(openOwnSpace()).rejects.toThrow('HTTP 500');

  const own = await openOwnSpace();

  expect(own?.account).toEqual({ id: 'account-reader', handle: 'reader.example' });
  expect(await openOwnSpace()).toBe(own);
});

describe('a session check the server never answers', () => {
  // The time limit is already over; the browser then rejects the fetch
  // (WebKit with an AbortError, others with a TimeoutError).
  function clientWith(saved: string | null) {
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort(new DOMException('Timed out', 'TimeoutError')));
    const storage = { getItem: () => saved, setItem: () => {}, removeItem: () => {} };
    const fetch = () => Promise.reject(new DOMException('Fetch is aborted', 'AbortError'));
    return serverAuthClient({ fetch, storage, submitSignIn: () => {}, localCopy: memoryLocalCopy() });
  }

  test('sends a visitor with no saved account to the sign-in screen', async () => {
    expect(await gate(clientWith(null), '/library')).toBe('/sign-in?next=%2Flibrary');
  });

  test('opens the account the device saw last, as offline', async () => {
    const account = { id: 'account-reader', handle: 'reader.example' };
    expect(await clientWith(JSON.stringify(account)).init()).toEqual(account);
  });
});

// WebKit cuts the requests of a page that leaves for another one. The status
// of the session check can have come by then, and its body not ("GET
// /api/session -> 200, Load request cancelled" in the E2E traces).
test('a session answer cut after its status keeps a reader with a saved account on the screen', async () => {
  const account = { id: 'account-reader', handle: 'reader.example' };
  const storage = { getItem: () => JSON.stringify(account), setItem: () => {}, removeItem: () => {} };
  // What WebKit gives; the Response of happy-dom would wrap the error in a DOMException.
  const cut = { ok: true, status: 200, json: () => Promise.reject(new TypeError('Load failed')) } as Response;
  const client = serverAuthClient({ fetch: () => Promise.resolve(cut), storage, submitSignIn: () => {}, localCopy: memoryLocalCopy() });

  expect(await gate(client, '/book?work=inv%3Ac2867d73')).toBeUndefined();
});

// New Volume alerts (ADR 0023): no push reaches a device the reader signed out of.
describe('sign-out on a device with New Volume alerts on', () => {
  function clientWith(subscription: { endpoint: string; unsubscribe(): Promise<boolean> } | null) {
    const calls: string[] = [];
    const fetch = (input: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${input} ${typeof init?.body === 'string' ? init.body : ''}`.trim());
      return Promise.resolve(new Response(null, { status: input === '/oauth/sign-out' ? 200 : 204 }));
    };
    const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    const client = serverAuthClient({ fetch, storage, submitSignIn: () => {}, localCopy: memoryLocalCopy(), pushSubscription: () => Promise.resolve(subscription) });
    return { client, calls };
  }

  test('the device deletes its push subscription on the server before the session ends, then in the browser', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/phone';
    let unsubscribed = false;
    const { client, calls } = clientWith({ endpoint, unsubscribe: () => Promise.resolve((unsubscribed = true)) });

    await client.signOut();

    expect(calls).toEqual([`DELETE /api/push/subscription ${JSON.stringify({ endpoint })}`, 'POST /oauth/sign-out']);
    expect(unsubscribed).toBe(true);
  });

  test('a device with no subscription only ends the session', async () => {
    const { client, calls } = clientWith(null);

    await client.signOut();

    expect(calls).toEqual(['POST /oauth/sign-out']);
  });
});
