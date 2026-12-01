// Web Push subscriptions (ADR 0023), in `library.sqlite`: one per device and
// Account that turned New Volume alerts on (push-api.ts), and the New Volumes
// a push already listed, so each push lists only what became New since; and
// the pushes of the nightly watch (sendNightPushes).
// Node runs it in the Docker image with type stripping alone (scripts/watch.ts):
// no import outside `node:` and relative `.ts` files that follow the same rule.
import type { DatabaseSync } from 'node:sqlite';
import { translator, type Language } from '../i18n/i18n.ts';
import { pushed, type ListedVolume, type NewAndUpcoming } from '../library/new-volumes.ts';
import type { AccountId } from './accounts.ts';
import { inTransaction } from './migrate.ts';
import { sendPush, type PushSender, type PushSubscriptionKeys } from './web-push.ts';

export interface StoredSubscription extends PushSubscriptionKeys {
  // A name for the device, made by the browser ("Safari on iPhone").
  device: string;
  // The language of the push text: the device's, as the instance keeps no Account language.
  language: 'en' | 'fr';
  createdDay: string;
}

export interface PushSubscriptions {
  save(account: AccountId, subscription: Omit<StoredSubscription, 'createdDay'>, day: string): void;
  // Only a subscription of this Account: the switch turned off, a sign-out on the device.
  remove(account: AccountId, endpoint: string): void;
  // The push service no longer knows it (404, 410): for every Account.
  gone(endpoint: string): void;
  // Account delete.
  forget(account: AccountId): void;
  // The Accounts with at least one subscription.
  accounts(): AccountId[];
  of(account: AccountId): StoredSubscription[];
  // The New Volumes a push listed, and the day of the last push of a nightly run.
  sent(account: AccountId): { volumes: Set<string>; lastNight?: string };
  // After a run: `volumes` are the New Volumes of tonight, listed by this push
  // or an earlier one (each keeps the day of its first push, and whether a
  // nightly run sent it); a Volume no longer New is dropped.
  markSent(account: AccountId, volumes: string[], day: string, nightly: boolean): void;
}

export function createPushSubscriptions(db: DatabaseSync): PushSubscriptions {
  return {
    save(account, { endpoint, p256dh, auth, device, language }, day) {
      db.prepare(
        `insert into push_subscription (account, endpoint, p256dh, auth, device, language, created_day) values (?, ?, ?, ?, ?, ?, ?)
         on conflict (account, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device, language = excluded.language`,
      ).run(account, endpoint, p256dh, auth, device, language, day);
    },
    remove(account, endpoint) {
      db.prepare('delete from push_subscription where account = ? and endpoint = ?').run(account, endpoint);
    },
    gone(endpoint) {
      db.prepare('delete from push_subscription where endpoint = ?').run(endpoint);
    },
    forget(account) {
      db.prepare('delete from push_subscription where account = ?').run(account);
      db.prepare('delete from push_sent where account = ?').run(account);
    },
    accounts() {
      return (db.prepare('select distinct account from push_subscription order by account').all() as { account: AccountId }[]).map(({ account }) => account);
    },
    of(account) {
      const rows = db.prepare('select * from push_subscription where account = ? order by created_day, endpoint').all(account) as {
        endpoint: string;
        p256dh: string;
        auth: string;
        device: string;
        language: 'en' | 'fr';
        created_day: string;
      }[];
      return rows.map(({ endpoint, p256dh, auth, device, language, created_day }) => ({ endpoint, p256dh, auth, device, language, createdDay: created_day }));
    },
    sent(account) {
      const rows = db.prepare('select volume from push_sent where account = ?').all(account) as { volume: string }[];
      const { lastNight } = db.prepare('select max(day) as lastNight from push_sent where account = ? and nightly = 1').get(account) as { lastNight: string | null };
      return { volumes: new Set(rows.map(({ volume }) => volume)), ...(lastNight ? { lastNight } : {}) };
    },
    markSent(account, volumes, day, nightly) {
      inTransaction(db, () => {
        db.prepare("delete from push_sent where account = ? and volume not in (select value from json_each(?))").run(account, JSON.stringify(volumes));
        const insert = db.prepare('insert or ignore into push_sent (account, volume, day, nightly) values (?, ?, ?, ?)');
        for (const volume of volumes) insert.run(account, volume, day, Number(nightly));
      });
    },
  };
}

// A push lists this many New Volumes at most, then says how many more: the
// message stays far under the 4 kB a push service takes.
const listed = 5;

// What a device shows: the service worker (public/sw.js) reads it.
export function pushText(volumes: ListedVolume[], language: Language): { title: string; body: string; url: string } {
  const t = translator(language);
  const lines = volumes.slice(0, listed).map(({ series, volume }) => t('push.volume', series, volume));
  if (volumes.length > listed) lines.push(t('push.more', volumes.length - listed));
  return { title: t('push.title', volumes.length), body: lines.join('\n'), url: '/new' };
}

// A New Volume, as push_sent keeps it: its ISBN, else (an "Announced" Release
// Report with no ISBN) its follow and number.
const keyOf = ({ isbn, follow, volume }: ListedVolume) => isbn ?? `${follow}|${volume}`;

export interface NightDeps {
  subscriptions: PushSubscriptions;
  // The New and Upcoming Volumes of the Account (new-volumes-api.ts).
  newAndUpcoming: (account: AccountId, language: Language) => Promise<NewAndUpcoming>;
  sender: PushSender;
  // `YYYY-MM-DD`: the night of this run.
  today: string;
  // A run of `scripts/watch.ts --day`: it sends what no push listed yet, even
  // after the push of the night, and does not count as that push.
  manual?: boolean;
}

// The push step of the nightly watch (ADR 0023): for each Account with a
// subscription, at most one push per device a night, listing the New Volumes
// no push listed yet (never an Upcoming Volume, never an Unconfirmed Release
// Report: `pushed`). Gives the number of pushes sent. When no device got it,
// the Volumes wait for the next night.
export async function sendNightPushes({ subscriptions, newAndUpcoming, sender, today, manual = false }: NightDeps): Promise<number> {
  let count = 0;
  for (const account of subscriptions.accounts()) {
    const devices = subscriptions.of(account);
    const sent = subscriptions.sent(account);
    if (devices.length === 0 || (!manual && sent.lastNight === today)) continue;
    const volumes = pushed(await newAndUpcoming(account, devices[0].language));
    const fresh = volumes.filter((each) => !sent.volumes.has(keyOf(each)));
    let delivered = fresh.length === 0;
    for (const subscription of fresh.length > 0 ? devices : []) {
      const result = await sendPush(subscription, JSON.stringify(pushText(fresh, subscription.language)), sender);
      if (result === 'gone') subscriptions.gone(subscription.endpoint);
      if (result === 'sent') {
        count += 1;
        delivered = true;
      }
    }
    if (delivered) subscriptions.markSent(account, volumes.map(keyOf), today, !manual);
  }
  return count;
}
