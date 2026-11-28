# No AppView in v1: the app reads and writes the reader's PDS directly

Status: accepted. Amended by ADR 0022 (2026-11-28).

Version 1 has no AppView: it does not consume the firehose and does not index other readers' records. The app reads and writes the signed-in reader's PDS directly, including their Space for Private records (ADR 0003). The Catalog and the release watcher are not AppViews either, because they hold no reader records (ADR 0001, ADR 0005). We design records so that an indexer can be added later without migrating data.

## Consequences

- No features that span readers in v1: no feed, no "who else reads this", no search across public Libraries.
- Records must stay indexable as they are: stable `app.atomes.*` record types, references to Editions by ISBN and to Series by Catalog identifier (ADR 0004), and no field whose meaning depends on state held only by the app.

## Considered Options

- Build an AppView now: rejected, because it adds infrastructure and an index of readers' data, which conflicts with the server knowing only books (ADR 0001), for little value in v1.

## Amendment 2026-11-28: readers see Profiles on their own instance

ADR 0022 lets readers of one instance see each other's Profiles and find them by display name. This is not an AppView: the instance reads its own store, not the firehose or other PDSes. Readers of other instances and an index of the network are still out of scope. Records must still stay indexable as they are.
