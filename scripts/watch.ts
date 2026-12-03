// The nightly watch (ADR 0023): asks BnF for the records it made on each day
// since the last successful run, and again on the 2 days before, since BnF
// adds records to a day after it ends (at most 7 days), stores in the Catalog the
// Editions that join an Edition Line it has, confirms the Release Reports
// they match, deletes the Unconfirmed ones after 60 days, sends each device
// with New Volume alerts on one push that lists its new New Volumes (when the
// instance has PUSH_* keys; src/lib/server/push.ts), and logs the run in
// catalog.sqlite (src/lib/catalog/watch.ts). A scheduled task runs it once a
// night: a Coolify Scheduled Task (docs/staging-coolify.md), cron elsewhere
// (README). `node scripts/watch.ts` in the Docker image, which has Node and
// no Bun; `bun scripts/watch.ts` on a laptop. The server must have started
// once with this version: its first health check runs the Catalog steps.
// Exits with 1 when the run fails, so the scheduler reports it; the next
// nightly run asks the same days again.
//
// Usage: node scripts/watch.ts [--day YYYY-MM-DD]
// `--day` asks only that day (a check, or a repair) and leaves the days of
// the next nightly run unchanged.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import packageJson from '../package.json' with { type: 'json' };
import { createCatalog } from '../src/lib/catalog/catalog.ts';
import { catalogSteps } from '../src/lib/catalog/migrations.ts';
import { politeFetch } from '../src/lib/catalog/sources.ts';
import { createWatchLog, runWatch } from '../src/lib/catalog/watch.ts';
import { isDay } from '../src/lib/library/day.ts';
import { createLibraryStore } from '../src/lib/server/library-store.ts';
import { openFile } from '../src/lib/server/migrate.ts';
import { launchDay, newAndUpcomingOf } from '../src/lib/server/new-volumes-api.ts';
import { createPushSubscriptions, sendNightPushes } from '../src/lib/server/push.ts';
import { push, readSettings, SettingsError } from '../src/lib/server/settings.ts';
import { sourceCodeUrl } from '../src/lib/source-code.ts';

const stop = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const settings = (() => {
  try {
    return readSettings(process.env, { sendsMail: false });
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    return stop(error.message);
  }
})();
const { dataDir, appOrigin } = settings;

const dayArg = process.argv.indexOf('--day');
const day = dayArg === -1 ? undefined : process.argv[dayArg + 1];
if (dayArg !== -1 && !isDay(day))
  stop(`--day takes a day as YYYY-MM-DD, for example --day 2026-11-27. Found: ${day ?? 'nothing'}`);

// A file of DATA_DIR, once the server ran the steps of this version: this script runs none.
const opened = (name: string, ready: (db: DatabaseSync) => boolean) => {
  const path = join(dataDir, name);
  const db = existsSync(path) ? openFile(path) : undefined;
  if (!db || !ready(db)) stop(`${path} has not run the steps of this version yet: start the server and wait for its first health check (GET /health), then run this again.`);
  return db!;
};
const file = join(dataDir, 'catalog.sqlite');
// Every step has run, so the Catalog runs none here and reads no Account of library.sqlite.
const db = opened('catalog.sqlite', (each) => (each.prepare('pragma user_version').get() as { user_version: number }).user_version >= catalogSteps({ findDid: () => undefined }).length);
// The steps of library.sqlite import modules Node cannot load here: its newest column says they ran.
const libraryDb = opened('library.sqlite', (each) => each.prepare("select 1 from pragma_table_info('push_sent') where name = 'nightly'").get() !== undefined);

// Sources ask for a contact URL, never an email (spike 0002). One BnF day takes about 30 s (spike 0007).
// No reader waits for the nightly run, so its queue has no limit (CORE-281).
const fetch = politeFetch(`Atomes/${packageJson.version} (+${appOrigin ?? sourceCodeUrl})`, { timeoutMs: 120_000, maxWaitMs: Infinity });
const catalog = createCatalog({
  file,
  fetch,
  host: appOrigin ? new URL(appOrigin).host : 'localhost',
  accounts: { findDid: () => undefined },
});
// Web Push (ADR 0023): only with the PUSH_* keys. The New Volumes of each
// Account come from the Library this instance stores, as GET /api/new.
const vapid = push(process.env);
const library = createLibraryStore(libraryDb);
const subscriptions = createPushSubscriptions(libraryDb);
const sendPushes = vapid
  ? (today: string, manual: boolean) =>
      sendNightPushes({
        subscriptions,
        newAndUpcoming: (account, language) => newAndUpcomingOf({ account, library, catalog, launchDay: launchDay(libraryDb, new Date()) }, language),
        sender: { vapid, subject: appOrigin ?? sourceCodeUrl, fetch: (url, init) => globalThis.fetch(url, init), now: () => new Date() },
        today,
        manual,
      })
  : undefined;
const run = await runWatch({ catalog, log: createWatchLog(db), fetch, now: () => new Date(), push: sendPushes }, { day });
catalog.close();
db.close();
libraryDb.close();

const days = run.days.length ? run.days.join(', ') : 'none (the last run asked them)';
const pushes = vapid ? `${run.pushes} pushes sent` : 'no push (no PUSH_* keys)';
const summary = `days ${days}; ${run.records} BnF records; ${run.editions.length} Editions stored or updated; ${run.confirmed} Release Reports confirmed, ${run.expired} deleted after 60 days; ${pushes}`;
if (run.error) stop(`Watch run failed: ${run.error} (${summary}). The next nightly run asks these days again.`);
console.log(`Watch run done: ${summary}.`);
