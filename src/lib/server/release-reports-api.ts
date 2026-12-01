// Release Reports (ADR 0023), always for the Account of the browser session:
//   GET    /api/reports?line=<ISBN>  200 { reports: ShownReport[] }: the
//          reports of the Edition Line of that Edition the reader may see:
//          with the Experimental switch on, and `line` the anchor of a
//          Followed Series, the Unconfirmed reports of other readers too.
//   POST   /api/reports  { line, kind, volume, isbn?, day }  201 { report },
//          400 InvalidReport, 404 UnknownLine, 429 TooManyRequests (the write
//          limit per Account of Series Corrections, shared). `line`: an Edition
//          of the line; `kind`: "out" (needs `isbn`) or "announced"; `day`: YYYY-MM-DD.
//   DELETE /api/reports/<id>  204; 404 when the reader has no report with
//          this id (another reader's report gets the same answer).
// No answer holds the Account of a report (ADR 0017).
import type { IpLimit } from '../catalog/access';
import type { NewReport, ReleaseReports, ReportKind } from '../catalog/release-reports';
import { isIsbn13 } from '../library/ids';
import type { AccountId } from './accounts';
import type { LibraryStore } from './library-store';

export const reportsPath = '/api/reports';

export interface ReportDeps {
  account: AccountId;
  reports: Pick<ReleaseReports, 'report' | 'withdraw' | 'visible'>;
  // For the follows of the reader.
  library: Pick<LibraryStore, 'list'>;
  // The Experimental switch of Settings (experimental.ts).
  othersUnconfirmed: boolean;
  // The write limit per Account of Series Corrections (catalog/access.ts):
  // a report also writes to the Catalog every reader of the instance reads.
  writes: IpLimit;
}

const reply = (status: number, body?: unknown) =>
  body === undefined ? new Response(null, { status, headers: { 'cache-control': 'no-store' } }) : Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const notFound = () => reply(404, { error: 'NotFound', message: 'You have no Release Report with this id.' });

// The follow record keys a Followed Series by the ISBN of its anchor, which the Series page sends as `line`.
const follows = (library: ReportDeps['library'], account: AccountId, anchor: string) =>
  library.list(account, 'app.atomes.follow').some(({ value }) => {
    const follow = value as { anchorIsbn?: unknown; status?: unknown };
    return follow.status === 'following' && follow.anchorIsbn === anchor;
  });

export async function handleReportRequest(request: Request, { account, reports, library, othersUnconfirmed, writes }: ReportDeps): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === reportsPath) {
    if (request.method === 'GET') {
      const line = url.searchParams.get('line') ?? '';
      if (!isIsbn13(line)) return reply(400, { error: 'InvalidIsbn', message: 'Send the ISBN-13 of an Edition of the Edition Line.' });
      return reply(200, { reports: reports.visible(line, { account, othersUnconfirmed: othersUnconfirmed && follows(library, account, line) }) });
    }
    if (request.method === 'POST') {
      const wait = writes.take(account);
      if (wait !== undefined)
        return Response.json(
          { error: 'TooManyRequests', message: 'Too many Release Reports. Try again later.' },
          { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': String(wait) } },
        );
      const report = readReport(await request.json().catch(() => undefined));
      if (!report)
        return reply(400, {
          error: 'InvalidReport',
          message: 'Send line (an ISBN-13), kind ("out" or "announced"), volume (a number from 1 to 9999), day (YYYY-MM-DD) and, for "out", isbn (an ISBN-13).',
        });
      const made = reports.report(account, report);
      if ('unknownLine' in made) return reply(404, { error: 'UnknownLine', message: 'This Catalog has no Edition Line for this ISBN.' });
      return reply(201, made);
    }
    return reply(405, { error: 'MethodNotAllowed', message: 'Use GET or POST' });
  }
  const id = url.pathname.startsWith(`${reportsPath}/`) ? url.pathname.slice(reportsPath.length + 1) : undefined;
  if (id === undefined) return notFound();
  if (request.method !== 'DELETE') return reply(405, { error: 'MethodNotAllowed', message: 'Use DELETE' });
  if (!/^[1-9]\d{0,15}$/.test(id)) return notFound();
  return reports.withdraw(account, Number(id)) ? reply(204) : notFound();
}

// A calendar day that exists, as YYYY-MM-DD.
const isDay = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

// The report of the body, or undefined when it is not one.
function readReport(body: unknown): NewReport | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { line, kind, volume, isbn, day } = body as Record<string, unknown>;
  if (typeof line !== 'string' || !isIsbn13(line)) return undefined;
  if (kind !== 'out' && kind !== 'announced') return undefined;
  if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 1 || volume >= 10_000) return undefined;
  if (!(isbn === undefined || isbn === null || (typeof isbn === 'string' && isIsbn13(isbn)))) return undefined;
  if (kind === 'out' && typeof isbn !== 'string') return undefined;
  if (!isDay(day)) return undefined;
  return { anchor: line, kind: kind satisfies ReportKind, volume, isbn: typeof isbn === 'string' ? isbn : null, day };
}
