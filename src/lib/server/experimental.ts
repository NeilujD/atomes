// The Experimental group of Settings (ADR 0023), a choice of the Account that
// every device shares, in `library.sqlite` (`account_setting`), off by default.
// One switch: "Show Unconfirmed Release Reports", which also shows the
// Unconfirmed reports of other readers on New & upcoming and the Series page
// of a Followed Series, never with a push. Not a reader record: it stays out
// of the export; an Account delete forgets it.
// Always for the Account of the browser session: no request names an Account.
//   GET /api/experimental  { othersUnconfirmed }
//   PUT /api/experimental  { othersUnconfirmed: boolean }  200 the same; 400 InvalidSetting.
import type { DatabaseSync } from 'node:sqlite';
import type { AccountId } from './accounts';

export const experimentalPath = '/api/experimental';

const othersUnconfirmedName = 'others-unconfirmed';

export interface Experimental {
  othersUnconfirmed(account: AccountId): boolean;
  setOthersUnconfirmed(account: AccountId, on: boolean): void;
  // Account delete.
  forget(account: AccountId): void;
}

// `db` has run `librarySteps` (migrations.ts).
export function createExperimental(db: DatabaseSync): Experimental {
  return {
    othersUnconfirmed: (account) => db.prepare('select 1 from account_setting where account = ? and name = ?').get(account, othersUnconfirmedName) !== undefined,
    setOthersUnconfirmed(account, on) {
      db.prepare(on ? 'insert or ignore into account_setting (account, name) values (?, ?)' : 'delete from account_setting where account = ? and name = ?').run(
        account,
        othersUnconfirmedName,
      );
    },
    forget(account) {
      db.prepare('delete from account_setting where account = ?').run(account);
    },
  };
}

export interface ExperimentalDeps {
  account: AccountId;
  experimental: Experimental;
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function handleExperimentalRequest(request: Request, { account, experimental }: ExperimentalDeps): Promise<Response> {
  if (new URL(request.url).pathname !== experimentalPath) return reply(404, { error: 'NotFound', message: 'Not found' });
  if (request.method === 'PUT') {
    const body = (await request.json().catch(() => undefined)) as { othersUnconfirmed?: unknown } | undefined;
    if (typeof body?.othersUnconfirmed !== 'boolean') return reply(400, { error: 'InvalidSetting', message: 'Send othersUnconfirmed: true or false.' });
    experimental.setOthersUnconfirmed(account, body.othersUnconfirmed);
  } else if (request.method !== 'GET') return reply(405, { error: 'MethodNotAllowed', message: 'Use GET or PUT' });
  return reply(200, { othersUnconfirmed: experimental.othersUnconfirmed(account) });
}
