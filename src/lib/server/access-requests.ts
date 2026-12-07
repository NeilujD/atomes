// Access Requests (ADR 0025): a person with no Account asks for one from
// /request-access, and an Admin approves or declines it in the admin panel.
// One row for each address in `library.sqlite`, next to the Accounts, so an
// approval adds the Account and removes the request in one transaction.
// A request older than 30 days is deleted first by every call that reads or
// adds one: no background job.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Language } from '../i18n/i18n';
import { newAccountId } from './accounts';
import { writeLog } from './admin-log';
import { inTransaction } from './migrate';

export const requestLimits = { maxMessage: 500, maxPending: 200 } as const;
export const requestLifetimeMs = 30 * 24 * 3600 * 1000;

export interface AccessRequest {
  id: string;
  email: string;
  message: string | null;
  language: Language;
  createdAt: number;
}

export type Approval =
  // The Account is added: the caller sends the mail.
  | { account: string; email: string; language: Language }
  // The address has an Account by now: no Account is added and no mail goes.
  | { exists: string };

export interface AccessRequests {
  // `email` is trimmed and lower-cased already. The answer never tells
  // whether the address has an Account: `kept` when the request is stored,
  // when it replaces the pending request of the address, and when the
  // address has an Account (nothing is stored). `full` for every address once
  // 200 requests wait.
  ask(email: string, message: string | null, language: Language, now?: number): 'kept' | 'full';
  // Oldest first.
  pending(now?: number): AccessRequest[];
  count(now?: number): number;
  // Removes the request and adds the Account, with one Admin Log line, in one
  // transaction. Undefined when no such request waits: nothing changes.
  approve(admin: string, id: string, now?: number): Approval | undefined;
  // Removes the request with one Admin Log line that names no one. False when no such request waits.
  decline(admin: string, id: string, now?: number): boolean;
}

// `db` has run `librarySteps`. Does not close it.
export function createAccessRequests(db: DatabaseSync): AccessRequests {
  const purge = (now: number) => db.prepare('delete from access_request where created_at <= ?').run(now - requestLifetimeMs);
  const accountOf = (email: string) =>
    (db.prepare("select account from identity where kind = 'email' and value = ?").get(email) as { account: string } | undefined)?.account;
  const count = () => (db.prepare('select count(*) as n from access_request').get() as { n: number }).n;
  const take = (id: string) =>
    db.prepare('delete from access_request where id = ? returning email, language').get(id) as { email: string; language: Language } | undefined;

  return {
    ask(email, message, language, now = Date.now()) {
      return inTransaction(db, () => {
        purge(now);
        if (count() >= requestLimits.maxPending) return 'full';
        if (accountOf(email) !== undefined) return 'kept';
        db.prepare(
          `insert into access_request (id, email, message, language, created_at) values (?, ?, ?, ?, ?)
           on conflict (email) do update set message = excluded.message, language = excluded.language, created_at = excluded.created_at`,
        ).run(randomUUID(), email, message, language, now);
        return 'kept';
      });
    },
    pending(now = Date.now()) {
      purge(now);
      return db
        .prepare('select id, email, message, language, created_at as createdAt from access_request order by created_at, rowid')
        .all() as unknown as AccessRequest[];
    },
    count(now = Date.now()) {
      purge(now);
      return count();
    },
    approve(admin, id, now = Date.now()) {
      return inTransaction(db, () => {
        purge(now);
        const request = take(id);
        if (!request) return undefined;
        const existing = accountOf(request.email);
        if (existing !== undefined) {
          writeLog(db, { admin, action: 'request.approve-exists', target: existing, detail: null }, now);
          return { exists: existing };
        }
        const account = newAccountId();
        db.prepare('insert into account (id, created_at, added_by_admin, added_from_request) values (?, ?, 1, 1)').run(account, new Date(now).toISOString());
        db.prepare("insert into identity (account, kind, value) values (?, 'email', ?)").run(account, request.email);
        writeLog(db, { admin, action: 'request.approve', target: account, detail: null }, now);
        return { account, email: request.email, language: request.language };
      });
    },
    decline(admin, id, now = Date.now()) {
      return inTransaction(db, () => {
        purge(now);
        if (!take(id)) return false;
        writeLog(db, { admin, action: 'request.decline', target: null, detail: null }, now);
        return true;
      });
    },
  };
}
