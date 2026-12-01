// The nightly watch (ADR 0023): asks BnF for the records it made on each day
// since the last successful run (at most 7 days), stores in the Catalog the
// Editions that join an Edition Line it has, confirms the Release Reports
// they match, deletes the Unconfirmed ones after 60 days, and logs the run in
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
import packageJson from '../package.json' with { type: 'json' };
import { createCatalog } from '../src/lib/catalog/catalog.ts';
import { catalogSteps } from '../src/lib/catalog/migrations.ts';
import { politeFetch } from '../src/lib/catalog/sources.ts';
import { createWatchLog, runWatch } from '../src/lib/catalog/watch.ts';
import { openFile } from '../src/lib/server/migrate.ts';
import { readSettings, SettingsError } from '../src/lib/server/settings.ts';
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
if (day !== undefined && !(/^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day)))
  stop(`--day takes a day as YYYY-MM-DD, for example --day 2026-11-27. Found: ${day ?? 'nothing'}`);

const file = join(dataDir, 'catalog.sqlite');
const db = existsSync(file) ? openFile(file) : undefined;
// Every step has run, so the Catalog runs none here and reads no Account of library.sqlite.
const { user_version: done } = (db?.prepare('pragma user_version').get() as { user_version: number } | undefined) ?? { user_version: 0 };
if (!db || done < catalogSteps({ findDid: () => undefined }).length)
  stop(`${file} has not run the steps of this version yet: start the server and wait for its first health check (GET /health), then run this again.`);

// Sources ask for a contact URL, never an email (spike 0002). One BnF day takes about 30 s (spike 0007).
const fetch = politeFetch(`Atomes/${packageJson.version} (+${appOrigin ?? sourceCodeUrl})`, 1100, 120_000);
const catalog = createCatalog({
  file,
  fetch,
  host: appOrigin ? new URL(appOrigin).host : 'localhost',
  accounts: { findDid: () => undefined },
});
const run = await runWatch({ catalog, log: createWatchLog(db!), fetch, now: () => new Date() }, { day });
catalog.close();
db!.close();

const days = run.days.length ? run.days.join(', ') : 'none (the last run asked them)';
const summary = `days ${days}; ${run.records} BnF records; ${run.editions.length} Editions stored or updated; ${run.confirmed} Release Reports confirmed, ${run.expired} deleted after 60 days`;
if (run.error) stop(`Watch run failed: ${run.error} (${summary}). The next nightly run asks these days again.`);
console.log(`Watch run done: ${summary}.`);
