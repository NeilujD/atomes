// The device side of Release Reports (ADR 0023): src/lib/server/release-reports-api.ts.
import type { ReportKind, ShownReport } from '../catalog/release-reports';

const reportsPath = '/api/reports';

// What the reader sends: `line` is an Edition of the Edition Line.
export interface ReportSent {
  line: string;
  kind: ReportKind;
  volume: number;
  isbn: string | null;
  day: string;
}

// `inShops`: the Edition Line already holds this Volume, in shops (409).
export type ReportAnswer = { report: ShownReport } | { signedOut: true } | { inShops: true } | { failed: true };

export interface ReportSources {
  // The reports of the Edition Line the reader may see; undefined when the server cannot say.
  list(line: string): Promise<ShownReport[] | undefined>;
  send(report: ReportSent): Promise<ReportAnswer>;
  // False when the server refused or could not be reached.
  withdraw(id: number): Promise<boolean>;
}

export const liveReports: ReportSources = {
  async list(line) {
    const response = await fetch(`${reportsPath}?${new URLSearchParams({ line })}`, { cache: 'no-store', credentials: 'same-origin' }).catch(() => undefined);
    return response?.ok ? ((await response.json()) as { reports: ShownReport[] }).reports : undefined;
  },
  async send(report) {
    const response = await fetch(reportsPath, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report) });
    if (response.ok) return (await response.json()) as { report: ShownReport };
    if (response.status === 401) return { signedOut: true };
    return response.status === 409 ? { inShops: true } : { failed: true };
  },
  async withdraw(id) {
    const response = await fetch(`${reportsPath}/${id}`, { method: 'DELETE' }).catch(() => undefined);
    return response?.ok ?? false;
  },
};
