import { createPublicKey, verify } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { encryptPush, isPushEndpoint, isVapidPair, makePushKeys, sendPush, vapidAuthorization } from './web-push';

const fromBase64url = (text: string) => Buffer.from(text.replace(/\s+/g, ''), 'base64url');

// RFC 8291, section 5 and Appendix A: fixed keys and salt give this exact message.
const rfc = {
  plaintext: 'When I grow up, I want to be a watermelon',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  receiverPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  senderPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  message: `DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
    mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT
    pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN`,
};

describe('encryptPush (RFC 8291, aes128gcm)', () => {
  test('the example of RFC 8291 gives its exact message', () => {
    const body = encryptPush(
      { p256dh: rfc.receiverPublic, auth: rfc.auth },
      Buffer.from(rfc.plaintext),
      { senderPrivateKey: fromBase64url(rfc.senderPrivate), salt: fromBase64url(rfc.salt) },
    );

    expect(Buffer.from(body).toString('base64url')).toBe(rfc.message.replace(/\s+/g, ''));
  });

  test('each message gets its own salt and sender key', () => {
    const subscription = { p256dh: rfc.receiverPublic, auth: rfc.auth };

    const first = Buffer.from(encryptPush(subscription, Buffer.from('One Piece 113')));
    const second = Buffer.from(encryptPush(subscription, Buffer.from('One Piece 113')));

    expect(first.subarray(0, 16).equals(second.subarray(0, 16))).toBe(false);
    expect(first.subarray(21, 86).equals(second.subarray(21, 86))).toBe(false);
  });
});

describe('vapidAuthorization (RFC 8292)', () => {
  const keys = makePushKeys();
  const now = new Date('2026-12-01T03:00:00Z');

  test('a JWT signed with the private key, for the origin of the push service, that the public key verifies', () => {
    const header = vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', keys, 'https://atomes.example.org', now);

    const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
    expect(key).toBe(keys.publicKey);
    const [head, body, signature] = token.split('.');
    expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString()) as { aud: string; exp: number; sub: string };
    expect(claims.aud).toBe('https://fcm.googleapis.com');
    expect(claims.sub).toBe('https://atomes.example.org');
    expect(claims.exp).toBeGreaterThan(now.getTime() / 1000);
    expect(claims.exp).toBeLessThanOrEqual(now.getTime() / 1000 + 24 * 3600);
    const raw = Buffer.from(keys.publicKey, 'base64url');
    const publicKey = createPublicKey({
      key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') },
      format: 'jwk',
    });
    const signed = Buffer.from(`${head}.${body}`);
    expect(verify('sha256', signed, { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))).toBe(true);
    expect(verify('sha256', Buffer.from(`${head}.${body}x`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))).toBe(false);
  });
});

describe('isPushEndpoint: the server POSTs only to a known push service', () => {
  test.each([
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
    'https://web.push.apple.com/QGh2b0l1',
    'https://wns2-par02p.notify.windows.com/w/?token=BQYAAA',
  ])('accepts %s', (endpoint) => {
    expect(isPushEndpoint(endpoint)).toBe(true);
  });

  test.each([
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com.evil.example/fcm/send/abc',
    'https://evilpush.apple.com.example/x',
    'https://push.apple.com.evil.example/x',
    'https://127.0.0.1/push',
    'https://169.254.169.254/latest/meta-data',
    'https://user:pass@fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'not a url',
    'https://evilnotify.windows.com/x',
  ])('refuses %s', (endpoint) => {
    expect(isPushEndpoint(endpoint)).toBe(false);
  });
});

describe('sendPush', () => {
  const vapid = makePushKeys();
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/device-1', p256dh: rfc.receiverPublic, auth: rfc.auth };
  const answering = (status: number) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(null, { status }));
    };
    return { fetch, calls };
  };
  const deps = (fetch: (url: string, init: RequestInit) => Promise<Response>) => ({ vapid, subject: 'https://atomes.example.org', fetch, now: () => new Date() });

  test('POSTs the encrypted message with its VAPID token, follows no redirect and gives up after a while', async () => {
    const { fetch, calls } = answering(201);

    expect(await sendPush(subscription, '{"title":"New Volume"}', deps(fetch))).toBe('sent');

    expect(calls).toHaveLength(1);
    const [{ url, init }] = calls;
    expect(url).toBe(subscription.endpoint);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const headers = new Headers(init.headers);
    expect(headers.get('content-encoding')).toBe('aes128gcm');
    expect(headers.get('ttl')).toMatch(/^\d+$/);
    expect(headers.get('authorization')).toMatch(/^vapid t=.+, k=/);
    expect(Buffer.from(init.body as Uint8Array).includes(Buffer.from('New Volume'))).toBe(false);
  });

  test.each([404, 410])('a %i answer says the subscription is gone', async (status) => {
    expect(await sendPush(subscription, '{}', deps(answering(status).fetch))).toBe('gone');
  });

  test('a redirect or a server error is a failure, and the subscription stays', async () => {
    expect(await sendPush(subscription, '{}', deps(answering(302).fetch))).toBe('failed');
    expect(await sendPush(subscription, '{}', deps(answering(503).fetch))).toBe('failed');
  });

  test('a push service that does not answer is a failure', async () => {
    const fetch = () => Promise.reject(new TypeError('fetch failed'));

    expect(await sendPush(subscription, '{}', deps(fetch))).toBe('failed');
  });

  test('an endpoint of no known push service is never asked, and goes', async () => {
    const { fetch, calls } = answering(201);

    expect(await sendPush({ ...subscription, endpoint: 'https://169.254.169.254/latest' }, '{}', deps(fetch))).toBe('gone');
    expect(calls).toHaveLength(0);
  });
});

test('every pair makePushKeys gives is a valid VAPID pair, also a private key with leading zero bytes', () => {
  for (let i = 0; i < 2000; i++) {
    const { publicKey, privateKey } = makePushKeys();
    expect(isVapidPair(publicKey, privateKey)).toBe(true);
  }
});
