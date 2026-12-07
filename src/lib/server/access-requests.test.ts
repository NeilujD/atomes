// Access Requests (ADR 0025): the store over a temporary library.sqlite, and
// the form's request handler with the real store and the real limits.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { askForAccess, askLimit } from './access-request-api';
import { createAccessRequests, requestLifetimeMs, requestLimits, type AccessRequests } from './access-requests';
import { createAccounts, type AccountId, type Accounts } from './accounts';
import { createAdminStore } from './admin-store';
import { readLog } from './admin-log';
import { openDatabase } from './migrate';
import { authSteps, librarySteps } from './migrations';
import { createSignInCodes, type SignInCodes } from './sign-in-codes';

const now = Date.UTC(2026, 11, 7, 12);
const dayMs = 24 * 3600 * 1000;
const admin = 'admin-account';

let dir: string;
let db: DatabaseSync;
let accounts: Accounts;
let requests: AccessRequests;
let codes: SignInCodes;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'atomes-requests-'));
  const file = join(dir, 'library.sqlite');
  db = openDatabase(file, librarySteps);
  accounts = createAccounts(openDatabase(file, librarySteps));
  codes = createSignInCodes({ db: openDatabase(join(dir, 'auth.sqlite'), authSteps(accounts)) });
  requests = createAccessRequests(db);
});

afterEach(() => {
  codes.close();
  accounts.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const emails = () => requests.pending(now).map(({ email }) => email);

describe('the store', () => {
  test('keeps a request with its message and language, the oldest first', () => {
    expect(requests.ask('ada@example.org', 'I read manga', 'fr', now - 1000)).toBe('kept');
    expect(requests.ask('bob@example.org', null, 'en', now)).toBe('kept');
    expect(requests.pending(now)).toEqual([
      expect.objectContaining({ email: 'ada@example.org', message: 'I read manga', language: 'fr', createdAt: now - 1000 }),
      expect.objectContaining({ email: 'bob@example.org', message: null, language: 'en', createdAt: now }),
    ]);
  });

  test('a second request of an address replaces its message and language, and its 30 days start again', () => {
    requests.ask('ada@example.org', 'first', 'en', now - 20 * dayMs);
    requests.ask('ada@example.org', 'second', 'fr', now);
    expect(requests.pending(now)).toEqual([expect.objectContaining({ email: 'ada@example.org', message: 'second', language: 'fr', createdAt: now })]);
  });

  test('an address with an Account stores nothing, with the same answer', () => {
    accounts.ofEmail('ada@example.org');
    expect(requests.ask('ada@example.org', 'hello', 'en', now)).toBe('kept');
    expect(requests.count(now)).toBe(0);
  });

  test('past 200 pending requests, every address gets `full`, a pending one too', () => {
    for (let n = 0; n < requestLimits.maxPending; n += 1) requests.ask(`reader${n}@example.org`, null, 'en', now);
    expect(requests.ask('new@example.org', null, 'en', now)).toBe('full');
    expect(requests.ask('reader0@example.org', 'again', 'en', now)).toBe('full');
    expect(requests.count(now)).toBe(requestLimits.maxPending);
  });

  test('a request goes after 30 days, at the next read or request', () => {
    requests.ask('old@example.org', null, 'en', now - requestLifetimeMs);
    requests.ask('young@example.org', null, 'en', now - requestLifetimeMs + 1);
    expect(emails()).toEqual(['young@example.org']);
    expect(requests.count(now)).toBe(1);
  });

  test('approve adds the Account, from an Access Request, removes the request and logs no address', () => {
    requests.ask('ada@example.org', null, 'fr', now);
    const [{ id }] = requests.pending(now);
    const approval = requests.approve(admin, id, now);
    if (!approval || 'exists' in approval) throw new Error('no Account added');
    expect(approval).toMatchObject({ email: 'ada@example.org', language: 'fr' });
    const account = approval.account;
    expect(accounts.identitiesOf(account as AccountId)).toEqual({ email: 'ada@example.org' });
    expect(requests.count(now)).toBe(0);
    expect(readLog(db, now)).toEqual([{ at: now, admin, action: 'request.approve', target: account, detail: null }]);
    // The Accounts part shows where it came from.
    expect(createAdminStore(db).accountFacts(now).find((each) => each.account === account)?.start).toEqual({ kind: 'request' });
  });

  test('approve of an address that has an Account by now adds nothing and removes the request', () => {
    requests.ask('ada@example.org', null, 'en', now);
    const [{ id }] = requests.pending(now);
    const existing = accounts.ofEmail('ada@example.org');
    expect(requests.approve(admin, id, now)).toEqual({ exists: existing });
    expect(requests.count(now)).toBe(0);
    expect(readLog(db, now)).toEqual([{ at: now, admin, action: 'request.approve-exists', target: existing, detail: null }]);
  });

  test('decline removes the request and logs a line that names no one', () => {
    requests.ask('ada@example.org', 'hello', 'en', now);
    const [{ id }] = requests.pending(now);
    expect(requests.decline(admin, id, now)).toBe(true);
    expect(requests.count(now)).toBe(0);
    expect(readLog(db, now)).toEqual([{ at: now, admin, action: 'request.decline', target: null, detail: null }]);
    expect(JSON.stringify(db.prepare('select * from admin_action').all())).not.toContain('ada@');
  });

  test('approve and decline of a request that is gone change nothing', () => {
    expect(requests.approve(admin, 'nope', now)).toBeUndefined();
    expect(requests.decline(admin, 'nope', now)).toBe(false);
    expect(readLog(db, now)).toEqual([]);
  });
});

describe('POST /api/access-request', () => {
  const app = 'https://atomes.test';
  const ask = (body: unknown, { on = true, ip = '203.0.113.1', language = 'en' } = {}) =>
    askForAccess(
      new Request(`${app}/api/access-request`, {
        method: 'POST',
        headers: { origin: app, 'x-forwarded-for': ip, 'accept-language': language },
        body: JSON.stringify(body),
      }),
      { on, requests, limits: codes },
      undefined,
    );

  test('404 on an instance that takes no Access Request, and nothing is stored', async () => {
    expect((await ask({ email: 'ada@example.org' }, { on: false })).status).toBe(404);
    expect(requests.count()).toBe(0);
  });

  test('the same answer for a new address, a pending one and one with an Account', async () => {
    accounts.ofEmail('reader@example.org');
    const answers = await Promise.all([
      ask({ email: 'new@example.org', message: 'hi' }, { ip: '203.0.113.1' }),
      ask({ email: 'new@example.org', message: 'again' }, { ip: '203.0.113.2' }),
      ask({ email: 'Reader@Example.org ' }, { ip: '203.0.113.3' }),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([204, 204, 204]);
    expect(emails()).toEqual(['new@example.org']);
  });

  test('keeps the trimmed message and the language of the page', async () => {
    await ask({ email: 'ada@example.org', message: '  I read comics  ' }, { language: 'fr-FR,fr;q=0.9' });
    await ask({ email: 'bob@example.org', message: '   ' }, { ip: '203.0.113.9' });
    expect(requests.pending()).toEqual([
      expect.objectContaining({ email: 'ada@example.org', message: 'I read comics', language: 'fr' }),
      expect.objectContaining({ email: 'bob@example.org', message: null, language: 'en' }),
    ]);
  });

  test('refuses a value that is not an address, and a message over 500 characters', async () => {
    expect(await (await ask({ email: 'not an address' })).json()).toEqual({ error: 'BadAddress' });
    const long = await ask({ email: 'ada@example.org', message: 'x'.repeat(requestLimits.maxMessage + 1) }, { ip: '203.0.113.5' });
    expect([long.status, await long.json()]).toEqual([400, { error: 'TooLong' }]);
    expect((await ask({ email: 'ada@example.org', message: 'x'.repeat(requestLimits.maxMessage) }, { ip: '203.0.113.6' })).status).toBe(204);
  });

  test('a filled hidden field gets the normal answer, and nothing is stored', async () => {
    expect((await ask({ email: 'bot@example.org', website: 'https://spam.example' })).status).toBe(204);
    expect(requests.count()).toBe(0);
  });

  test('5 requests an hour for each IP', async () => {
    for (let n = 0; n < askLimit.max; n += 1) expect((await ask({ email: `r${n}@example.org` })).status).toBe(204);
    const sixth = await ask({ email: 'r6@example.org' });
    expect([sixth.status, await sixth.json()]).toEqual([429, { error: 'TooMany' }]);
    expect((await ask({ email: 'r6@example.org' }, { ip: '198.51.100.7' })).status).toBe(204);
  });

  test('409 Full past 200 pending requests', async () => {
    for (let n = 0; n < requestLimits.maxPending; n += 1) requests.ask(`reader${n}@example.org`, null, 'en');
    const answer = await ask({ email: 'new@example.org' });
    expect([answer.status, await answer.json()]).toEqual([409, { error: 'Full' }]);
  });
});
