// The pushes of the nightly watch (ADR 0023): a fake push service, the real
// New rule over the Library the instance stores, and the devices' own keys
// to read what each push says.
import { createDecipheriv, createECDH, hkdfSync, type ECDH } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import type { Edition } from '../catalog/catalog';
import type { ShownReport } from '../catalog/release-reports';
import type { Follow } from '../library/follow';
import type { AccountId } from './accounts';
import { createLibraryStore } from './library-store';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import { newAndUpcomingOf } from './new-volumes-api';
import { createPushSubscriptions, sendNightPushes } from './push';
import { makePushKeys } from './web-push';

const reader = 'account-reader' as AccountId;
const blacksad = { id: 'wd:Q1000001', title: 'Blacksad', sameAs: [] };
const isbns = ['9791099999016', '9791099999023', '9791099999030', '9791099999047', '9791099999054'];
const volume = (n: number, change: Partial<Edition> = {}): Edition => ({
  isbn: isbns[n - 1],
  title: 'Blacksad',
  volumeTitle: null,
  authors: [],
  publisher: 'Dargaud',
  language: 'fre',
  format: null,
  cover: null,
  work: { id: `wd:Q200000${n}`, title: `Blacksad ${n}` },
  series: blacksad,
  volumes: [n],
  volume: n,
  year: 2026,
  sources: ['BnF'],
  fetchedAt: '2026-11-06T10:00:00.000Z',
  ...change,
});
const follow: Follow = { series: blacksad.id, anchorIsbn: isbns[0], status: 'following', updatedAt: '2026-11-20T09:00:00.000Z', since: '2026-11-20T09:00:00.000Z' };

// A device that turned alerts on: its keys, as the browser makes them.
function device(name: string, language: 'en' | 'fr' = 'en') {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = Buffer.alloc(16, name.length);
  return {
    ecdh,
    auth,
    subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url'), device: name, language },
  };
}

// What the device reads: the receiver side of RFC 8291.
function read(body: Uint8Array, ecdh: ECDH, auth: Buffer): { title: string; body: string; url: string } {
  const message = Buffer.from(body);
  const salt = message.subarray(0, 16);
  const senderPublic = message.subarray(21, 21 + message[20]);
  const sealed = message.subarray(21 + message[20]);
  const hkdf = (key: Buffer, ikm: Buffer, info: Buffer, length: number) => Buffer.from(hkdfSync('sha256', ikm, key, info, length));
  const ikm = hkdf(auth, ecdh.computeSecret(senderPublic), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), senderPublic]), 32);
  const decipher = createDecipheriv('aes-128-gcm', hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12));
  decipher.setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
  return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString()) as { title: string; body: string; url: string };
}

function setup() {
  const db = openDatabase(':memory:', librarySteps);
  const library = createLibraryStore(db);
  const subscriptions = createPushSubscriptions(db);
  library.put(reader, 'app.atomes.follow', blacksad.id, { $type: 'app.atomes.follow', ...follow });
  // The Edition Line of the follow, as the Catalog stores it each night.
  let line: Edition[] = [volume(1)];
  const reports: ShownReport[] = [];
  const catalog = {
    stored: (isbn: string) => line.find((each) => each.isbn === isbn),
    volumes: () => Promise.resolve({ volumes: line, fillFailed: false }),
    reports: { visible: () => reports },
  };
  // The push service: one answer per endpoint, 201 by default.
  const answers = new Map<string, number>();
  const pushes: { url: string; body: Uint8Array }[] = [];
  const fetch = (url: string, init: RequestInit) => {
    pushes.push({ url, body: init.body as Uint8Array });
    return Promise.resolve(new Response(null, { status: answers.get(url) ?? 201 }));
  };
  // `manual`: a run of `scripts/watch.ts --day`, not the nightly one.
  const night = (day: string, { manual = false } = {}) =>
    sendNightPushes({
      subscriptions,
      newAndUpcoming: (account, language) =>
        newAndUpcomingOf({ account, library, catalog, launchDay: '2026-11-01', now: () => new Date(`${day}T03:00:00Z`) }, language),
      sender: { vapid: makePushKeys(), subject: 'https://atomes.example.org', fetch, now: () => new Date(`${day}T03:00:00Z`) },
      today: day,
      manual,
    });
  return { subscriptions, library, reports, answers, pushes, night, setLine: (editions: Edition[]) => (line = editions) };
}

describe('sendNightPushes', () => {
  test('two New Volumes the same night: one push to each device of the Account, listing both; none the next night with nothing new', async () => {
    const { subscriptions, pushes, night, setLine } = setup();
    const phone = device('phone');
    const tablet = device('tablet', 'fr');
    subscriptions.save(reader, phone.subscription, '2026-11-25');
    subscriptions.save(reader, tablet.subscription, '2026-11-25');
    setLine([volume(1), volume(2, { releaseDay: '2026-11-27', knownAt: '2026-11-30' }), volume(3, { knownAt: '2026-11-30' })]);

    expect(await night('2026-12-01')).toBe(2);

    expect(pushes.map(({ url }) => url).sort()).toEqual([phone.subscription.endpoint, tablet.subscription.endpoint]);
    const onPhone = read(pushes.find(({ url }) => url === phone.subscription.endpoint)!.body, phone.ecdh, phone.auth);
    expect(onPhone).toEqual({ title: '2 New Volumes', body: 'Blacksad · Volume 3\nBlacksad · Volume 2', url: '/new' });
    const onTablet = read(pushes.find(({ url }) => url === tablet.subscription.endpoint)!.body, tablet.ecdh, tablet.auth);
    expect(onTablet.title).toBe('2 nouveaux tomes');
    expect(onTablet.body).toContain('Blacksad · Tome 2');

    expect(await night('2026-12-02')).toBe(0);
    expect(pushes).toHaveLength(2);
  });

  test('a later night lists only what became New since the last push', async () => {
    const { subscriptions, pushes, night, setLine } = setup();
    const phone = device('phone');
    subscriptions.save(reader, phone.subscription, '2026-11-25');
    setLine([volume(1), volume(2, { knownAt: '2026-11-30' })]);
    await night('2026-12-01');

    setLine([volume(1), volume(2, { knownAt: '2026-11-30' }), volume(3, { knownAt: '2026-12-02' })]);
    expect(await night('2026-12-03')).toBe(1);

    expect(read(pushes[1].body, phone.ecdh, phone.auth)).toMatchObject({ title: 'New Volume', body: 'Blacksad · Volume 3' });
  });

  test('at most one push a night: a second run the same night sends nothing, and the next night lists it', async () => {
    const { subscriptions, pushes, night, setLine } = setup();
    subscriptions.save(reader, device('phone').subscription, '2026-11-25');
    setLine([volume(1), volume(2, { knownAt: '2026-11-30' })]);
    await night('2026-12-01');

    setLine([volume(1), volume(2, { knownAt: '2026-11-30' }), volume(3, { knownAt: '2026-12-01' })]);
    expect(await night('2026-12-01')).toBe(0);
    expect(await night('2026-12-02')).toBe(1);
    expect(pushes).toHaveLength(2);
  });

  test('a manual run after the nightly push the same day sends what no push listed yet (an Admin approval)', async () => {
    const { subscriptions, pushes, night, setLine } = setup();
    const phone = device('phone');
    subscriptions.save(reader, phone.subscription, '2026-11-25');
    setLine([volume(1), volume(2, { knownAt: '2026-11-30' })]);
    await night('2026-12-01');

    setLine([volume(1), volume(2, { knownAt: '2026-11-30' }), volume(3, { knownAt: '2026-12-01' })]);
    expect(await night('2026-12-01', { manual: true })).toBe(1);
    expect(await night('2026-12-01', { manual: true })).toBe(0);

    expect(read(pushes[1].body, phone.ecdh, phone.auth)).toMatchObject({ title: 'New Volume', body: 'Blacksad · Volume 3' });
  });

  test('a manual run does not count as the push of the night: the nightly run later that day still sends', async () => {
    const { subscriptions, pushes, night, setLine } = setup();
    subscriptions.save(reader, device('phone').subscription, '2026-11-25');
    setLine([volume(1), volume(2, { knownAt: '2026-11-30' })]);
    expect(await night('2026-12-01', { manual: true })).toBe(1);

    setLine([volume(1), volume(2, { knownAt: '2026-11-30' }), volume(3, { knownAt: '2026-12-01' })]);
    expect(await night('2026-12-01')).toBe(1);
    expect(pushes).toHaveLength(2);
  });

  test('an Upcoming Volume never sends a push, nor an Unconfirmed Release Report', async () => {
    const { subscriptions, reports, pushes, night, setLine } = setup();
    subscriptions.save(reader, device('phone').subscription, '2026-11-25');
    setLine([volume(1), volume(2, { releaseDay: '2027-01-20', knownAt: '2026-11-30' }), volume(3, { announced: true, knownAt: '2026-11-30' })]);
    reports.push({ id: 1, kind: 'out', volume: 4, isbn: isbns[3], day: '2026-11-30', state: 'unconfirmed', reportedAt: '2026-11-30T10:00:00.000Z', mine: true });

    expect(await night('2026-12-01')).toBe(0);
    expect(pushes).toEqual([]);
  });

  test('a 410 or 404 answer deletes the subscription; another failure keeps it, and the Volumes wait for the next night', async () => {
    const { subscriptions, answers, night, setLine, pushes } = setup();
    const gone = device('gone');
    const unknown = device('unknown');
    const down = device('down');
    for (const each of [gone, unknown, down]) subscriptions.save(reader, each.subscription, '2026-11-25');
    answers.set(gone.subscription.endpoint, 410);
    answers.set(unknown.subscription.endpoint, 404);
    answers.set(down.subscription.endpoint, 503);
    setLine([volume(1), volume(2, { knownAt: '2026-11-30' })]);

    expect(await night('2026-12-01')).toBe(0);

    expect(subscriptions.of(reader).map(({ device: name }) => name)).toEqual(['down']);
    answers.delete(down.subscription.endpoint);
    expect(await night('2026-12-02')).toBe(1);
    expect(pushes.at(-1)!.url).toBe(down.subscription.endpoint);
  });
});
