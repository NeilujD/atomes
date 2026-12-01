// Web Push (ADR 0023) with node:crypto alone: the message encryption of RFC
// 8291 (aes128gcm, RFC 8188), the VAPID token of RFC 8292 (ES256 JWT), and
// the one POST to the push service of a subscription. The nightly watch sends
// with it (push.ts, scripts/watch.ts).
// Node runs it in the Docker image with type stripping alone: no import
// outside `node:` and relative `.ts` files that follow the same rule.
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto';

// What the browser gives for a subscription (PushSubscription.toJSON()), base64url.
export interface PushKeys {
  // The device's P-256 public key, uncompressed: 65 bytes.
  p256dh: string;
  // The authentication secret: 16 bytes.
  auth: string;
}

const fromBase64url = (text: string) => Buffer.from(text, 'base64url');
const isBase64url = (text: string) => /^[A-Za-z0-9_-]+={0,2}$/.test(text);

// A P-256 public key in uncompressed form (0x04, x, y).
export function isPublicKey(text: string): boolean {
  if (!isBase64url(text)) return false;
  const bytes = fromBase64url(text);
  return bytes.length === 65 && bytes[0] === 4;
}

export function isPushKeys(value: unknown): value is PushKeys {
  if (typeof value !== 'object' || value === null) return false;
  const { p256dh, auth } = value as Record<string, unknown>;
  return typeof p256dh === 'string' && isPublicKey(p256dh) && typeof auth === 'string' && isBase64url(auth) && fromBase64url(auth).length === 16;
}

// RFC 5869 expand, for one block (every length here is at most 32 bytes).
const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, length: number) => Buffer.from(hkdfSync('sha256', ikm, salt, info, length));

// The body of one push message: header (salt, record size, sender key) and
// one record. `options` fixes the salt and the sender key, for the example of
// the RFC only; each message gets new ones.
export function encryptPush(keys: PushKeys, plaintext: Uint8Array, options: { salt?: Buffer; senderPrivateKey?: Buffer } = {}): Uint8Array<ArrayBuffer> {
  const receiverPublic = fromBase64url(keys.p256dh);
  const sender = createECDH('prime256v1');
  if (options.senderPrivateKey) sender.setPrivateKey(options.senderPrivateKey);
  else sender.generateKeys();
  const senderPublic = sender.getPublicKey();
  const salt = options.salt ?? randomBytes(16);

  // RFC 8291, section 3.4: the auth secret and both public keys go into the key.
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), receiverPublic, senderPublic]);
  const ikm = hkdf(fromBase64url(keys.auth), sender.computeSecret(receiverPublic), keyInfo, 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);

  // One record, ended by the 0x02 delimiter of the last record (RFC 8188).
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);

  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096);
  return Buffer.concat([salt, recordSize, Buffer.from([senderPublic.length]), senderPublic, ciphertext]);
}

// The VAPID key pair of the instance (PUSH_PUBLIC_KEY, PUSH_PRIVATE_KEY),
// base64url: the uncompressed public key (65 bytes) and the private scalar
// (32 bytes), the form browsers take as `applicationServerKey`.
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

export function makePushKeys(): VapidKeys {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  // getPrivateKey drops leading zero bytes (about 1 key in 256): pad it to the 32 bytes of a P-256 scalar.
  const scalar = ecdh.getPrivateKey();
  const privateKey = Buffer.concat([Buffer.alloc(32 - scalar.length), scalar]);
  return { publicKey: ecdh.getPublicKey().toString('base64url'), privateKey: privateKey.toString('base64url') };
}

// Whether the private key is a P-256 scalar whose public key is `publicKey`.
export function isVapidPair(publicKey: string, privateKey: string): boolean {
  if (!isPublicKey(publicKey) || !isBase64url(privateKey) || fromBase64url(privateKey).length !== 32) return false;
  try {
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(fromBase64url(privateKey));
    return ecdh.getPublicKey().equals(fromBase64url(publicKey));
  } catch {
    return false;
  }
}

function signingKey({ publicKey, privateKey }: VapidKeys) {
  const point = fromBase64url(publicKey);
  return createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url'), d: privateKey },
    format: 'jwk',
  });
}

// How long a token lives: RFC 8292 allows 24 hours at most.
const tokenSeconds = 12 * 3600;

// The Authorization header of RFC 8292: a JWT for the origin of the push
// service, signed ES256, and the public key. `subject`: a contact of the
// instance, an https URL (never an email: spike 0002).
export function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, now: Date): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({ aud: new URL(endpoint).origin, exp: Math.floor(now.getTime() / 1000) + tokenSeconds, sub: subject })}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key: signingKey(keys), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${signature.toString('base64url')}, k=${keys.publicKey}`;
}

// The push services of the browsers (checked 2026-12): Chrome, Opera, Samsung
// Internet and Edge on Android use FCM; Firefox, Mozilla's; Safari, Apple's;
// Edge on Windows, WNS. The browser gives the endpoint, so the server POSTs
// only there: https, the default port, no user name.
const pushHosts = ['fcm.googleapis.com', 'updates.push.services.mozilla.com'];
const pushDomains = ['.push.apple.com', '.notify.windows.com'];

export function isPushEndpoint(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return false;
  return pushHosts.includes(url.hostname) || pushDomains.some((domain) => url.hostname.endsWith(domain));
}

export interface PushSubscriptionKeys extends PushKeys {
  endpoint: string;
}

export interface PushSender {
  vapid: VapidKeys;
  subject: string;
  // Only a fake push service in tests: they never call a real host.
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now: () => Date;
}

// A push service that does not answer within this is a failure for tonight.
const sendTimeoutMs = 10_000;
// How long the push service keeps a message for a device that is off: a day,
// until the next nightly run.
const ttlSeconds = 24 * 3600;

// One push. `gone`: the push service no longer knows the subscription (404,
// 410), or it names no known push service: delete it. `failed`: any other
// answer, or none; the subscription stays.
export async function sendPush(subscription: PushSubscriptionKeys, payload: string, sender: PushSender): Promise<'sent' | 'gone' | 'failed'> {
  if (!isPushEndpoint(subscription.endpoint) || !isPushKeys(subscription)) return 'gone';
  let response: Response;
  try {
    response = await sender.fetch(subscription.endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'content-encoding': 'aes128gcm',
        ttl: String(ttlSeconds),
        authorization: vapidAuthorization(subscription.endpoint, sender.vapid, sender.subject, sender.now()),
      },
      body: encryptPush(subscription, Buffer.from(payload)),
      redirect: 'manual',
      signal: AbortSignal.timeout(sendTimeoutMs),
    });
  } catch {
    return 'failed';
  }
  if (response.status === 404 || response.status === 410) return 'gone';
  return response.ok ? 'sent' : 'failed';
}
