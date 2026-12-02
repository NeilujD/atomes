// `app.atomes.follow`: a Followed or Dropped Series, in one Edition Line (ADR 0010).
// The record key is the Series identifier: one record per Series. The Catalog
// derives the Edition Line from the anchor Edition.
import type { Space, WriteState } from '../space/queued-store';
import { isIsbn13, isSeriesId } from './ids';
import { listRecords, putRecord } from './records';

export const followCollection = 'app.atomes.follow';

// The `maxLength` of `otherEditions` in the lexicon.
export const mostOtherEditions = 500;

export const followStatuses = ['following', 'dropped'] as const;

export interface Follow {
  series: string;
  // An Edition in the Edition Line the reader collects.
  anchorIsbn: string;
  // Set when the reader switched Edition Line from this Volume onward.
  fromVolume?: string;
  // Volumes from another edition (glossary): ISBN-13s of the reader's Copies
  // from another Edition Line of the Series, or from no line, that count as
  // Volumes of this line. At most one per Volume number. Never Shared.
  otherEditions?: string[];
  status: (typeof followStatuses)[number];
  updatedAt: string;
  // When the reader started to follow (ADR 0023): only Volumes out from that
  // day are New. A record of before has none: the instance's launch day counts.
  since?: string;
  // The Volumes the reader dismissed (glossary: Dismiss): no longer New for
  // them. Private: never published (src/lib/server/sharing.ts).
  dismissed?: string[];
}

export async function saveFollow(space: Space, follow: Follow): Promise<WriteState> {
  if (!isSeriesId(follow.series)) throw new Error(`Not a Series identifier: ${follow.series}`);
  if (!isIsbn13(follow.anchorIsbn)) throw new Error(`Not an ISBN-13: ${follow.anchorIsbn}`);
  const others = follow.otherEditions ?? [];
  if (others.length > mostOtherEditions) throw new Error(`More than ${mostOtherEditions} Volumes from another edition`);
  for (const isbn of others) if (!isIsbn13(isbn)) throw new Error(`Not an ISBN-13: ${isbn}`);
  // The lexicon leaves `status` open (knownValues) so it can grow; this app writes only these.
  if (!followStatuses.includes(follow.status)) throw new Error(`Not a follow status: ${follow.status}`);
  return putRecord(space, followCollection, follow.series, follow);
}

export function listFollows(space: Space) {
  return listRecords<Follow>(space, followCollection);
}
