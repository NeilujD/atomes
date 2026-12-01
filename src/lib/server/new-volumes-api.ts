// New & upcoming (ADR 0023), always for the Account of the browser session:
//   GET /api/new   NewAndUpcoming (src/lib/library/new-volumes.ts)
// The instance computes it from the Library it stores (ADR 0012), the
// Edition Lines of the Catalog and the Release Reports the reader may see,
// with no source asked. The nightly watch computes the same list for its
// pushes (push.ts).
// Node runs it in the Docker image with type stripping alone (scripts/watch.ts):
// no import outside `node:` and relative `.ts` files that follow the same rule.
import type { DatabaseSync } from 'node:sqlite';
import type { Catalog, Edition } from '../catalog/catalog';
import type { ReleaseReports } from '../catalog/release-reports';
import { requestLanguage, type Language } from '../i18n/i18n.ts';
import type { Copy } from '../library/copy';
import type { Follow } from '../library/follow';
import { isIsbn13 } from '../library/ids.ts';
import type { Library } from '../library/model';
import { newAndUpcoming, type NewAndUpcoming } from '../library/new-volumes.ts';
import { withReports } from '../library/release-reports.ts';
import type { ReadingStatus } from '../library/reading-status';
import type { Saved } from '../library/records';
import type { AccountId } from './accounts';
import type { LibraryStore } from './library-store';

export const newPath = '/api/new';

// The collections it reads: Node cannot load library/*.ts records modules,
// which read the lexicons with import.meta.glob.
const followCollection = 'app.atomes.follow';

export interface NewVolumesDeps {
  account: AccountId;
  library: LibraryStore;
  catalog: Pick<Catalog, 'stored' | 'volumes'> & { reports: Pick<ReleaseReports, 'visible'> };
  // `YYYY-MM-DD`: launchDay below.
  launchDay: string;
  // The Experimental switch of Settings (experimental.ts): also the
  // Unconfirmed Release Reports of other readers. Never for a push.
  othersUnconfirmed?: boolean;
  now?: () => Date;
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function handleNewRequest(request: Request, deps: NewVolumesDeps): Promise<Response> {
  if (request.method !== 'GET') return reply(405, { error: 'MethodNotAllowed', message: 'Use GET' });
  return reply(200, await newAndUpcomingOf(deps, requestLanguage(request)));
}

// The New and Upcoming Volumes of the Account, from what the instance stores.
export async function newAndUpcomingOf(deps: NewVolumesDeps, language: Language): Promise<NewAndUpcoming> {
  const list = <T>(collection: string) => deps.library.list(deps.account, collection) as Saved<T>[];
  const library: Library = {
    copies: list<Copy>('app.atomes.copy'),
    readingStatuses: list<ReadingStatus>('app.atomes.readingStatus'),
    follows: list<Follow>(followCollection),
    loans: [],
    toBuy: [],
  };
  const lines = new Map<string, Edition[]>();
  for (const { value } of library.follows.filter(({ value: each }) => each.status === 'following')) {
    // Only what the Catalog stores: a GET never makes a source call.
    const anchor = isIsbn13(value.anchorIsbn) ? deps.catalog.stored(value.anchorIsbn) : undefined;
    if (!anchor) continue;
    const { volumes } = await deps.catalog.volumes(anchor, { fill: false });
    lines.set(value.anchorIsbn, withReports(volumes, deps.catalog.reports.visible(value.anchorIsbn, { account: deps.account, othersUnconfirmed: deps.othersUnconfirmed })));
  }
  const now = deps.now?.() ?? new Date();
  return newAndUpcoming(library, lines, { launchDay: deps.launchDay, now, language });
}

// The day this instance started to compute New Volumes (`YYYY-MM-DD`): a
// follow with no `since`, saved before, counts from it, so existing readers get
// no flood of old Volumes. The migration step writes the day this version
// first started; after a reset emptied the file, the first day asked.
// `db`: library.sqlite, after its steps ran.
export function launchDay(db: DatabaseSync, now: Date): string {
  db.prepare("insert or ignore into launch_day (feature, day) values ('new-volumes', ?)").run(now.toISOString().slice(0, 10));
  return (db.prepare("select day from launch_day where feature = 'new-volumes'").get() as { day: string }).day;
}
