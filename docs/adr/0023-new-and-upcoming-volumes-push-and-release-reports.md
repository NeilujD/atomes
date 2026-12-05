# New and Upcoming Volumes: a nightly BnF watch, Web Push, and confirmed Release Reports

Status: accepted (2026-11-30). Amends ADR 0005 and ADR 0020. To be built in milestone "M16 · New & upcoming".

Series Onboarding already asks "Tell me when a new Volume is out", and a Followed Series exists to show New Volumes (GLOSSARY). Nothing sends them today: there is no release watcher, no push, and the sidebar item "New & upcoming" is hidden (CORE-68). ADR 0005 chose open book databases plus Release Reports, and an anonymous release watcher that matches on the device. Since then the Library moved to the instance (ADR 0012), and spike 0007 measured what open sources give. Decision (grilling of 2026-11-30, Q1–Q38): **one BnF call a night finds new records; the server matches them to each Account's Followed Series and sends at most one Web Push per device per night; readers fill the gap with Release Reports, which count for everyone only once BnF or the Admin confirms them.**

## What the sources give (spike 0007)

- BnF SRU is the only open source that helps. It gives the exact release day for about 1 Edition in 8 (210/214 `$d` as `DD/MM/YYYY`), and has its first record a median of 14 days after release. SUDOC, Inventaire, Open Library, Wikidata and data.bnf.fr give no day.
- BnF "Actualité" records often exist before release (7 of 10, median 8 days ahead), mostly with no day.
- One query, `bib.creationdate = "<day>"`, returns every record BnF made that day (761 records, 4 MB, 27 s). That is cheaper than one search per Edition Line.
- Days weeks ahead exist only in publisher calendars and paid trade feeds, which ADR 0005 still excludes.

## The nightly watch

- A scheduled task runs `node scripts/watch.ts` once a night (Coolify scheduled task; cron for other self-hosters, in the README). The script is in the Docker image and follows the rules of the scripts that Node runs.
- One run: ask BnF for the records made on each day since the last successful run (at most 7 days, so a failed night leaves no gap), store their Editions in the Catalog, confirm Release Reports, compute the New Volumes of each Account, send the pushes. The run is recorded; the admin panel shows the last run and warns after 48 h with no run.
- The Catalog keeps the release day when BnF gives one (`DD/MM/YYYY` in 210/214 `$d`), else only the year, as today. It never shows the record day as a release day.
- An Edition with a BnF record but a release day in the future, or an Actualité record with no day, is an **Upcoming Volume**; with no day it shows "date not known".
- The line fill (ADR 0010) stays for Series Onboarding and repair. The watch does not search each Edition Line.

## New Volumes

- A Volume of a Followed Series, in the reader's Edition Line, is New when the reader does not own it, has not read it, has not dismissed it, and its release day (else the day the Catalog learned of it) is on or after the day the reader followed the Series, and its release year is not before that year. The follow day is the new `since` of the follow record; a record with no `since` uses the M16 launch day, so existing readers get no backfill.
- It stops being New when the reader owns it, reads it, drops the Series, or dismisses it.
- The server computes New Volumes from the Library it already stores (ADR 0012), not the device. ADR 0005's anonymous watcher is dropped (amendment below).

## Web Push

- Only New Volumes send a push; Upcoming Volumes show on the screen only.
- At most one push per device per night, listing the New Volumes (Series title and Volume number). A tap opens New & upcoming. The payload is encrypted (RFC 8291).
- The app asks for permission when the reader turns on "Tell me when a new Volume is out" (once per device), and Settings has the switch "New Volume alerts on this device". On iOS, push needs the app on the Home Screen: a card explains "Add to Home Screen".
- A push subscription belongs to an Account and a device: endpoint, keys, device name, creation day. It is deleted when the switch is turned off, at sign-out on that device, when the Account is deleted, and when the push service answers 404 or 410.
- The keys are the optional settings `PUSH_PUBLIC_KEY` and `PUSH_PRIVATE_KEY`, made by `bun scripts/push-keys.ts`; `check-settings` checks the pair. With no keys, push is off and its switches are hidden; the screen still works.
- The Privacy notice gets a section on push subscriptions and the push services (Apple, Google, Mozilla) that carry them.

## Release Reports

- A signed-in reader reports, on the Series page of an Edition Line:
  - **It's out**: Volume number, ISBN (scanned or typed), day (today by default);
  - **Announced**: Volume number and day, ISBN optional.
  The "Report a Volume" tile sits after the last Volume of the line; an Upcoming Volume tile has "It's out".
- A Release Report is **Unconfirmed** until a nightly BnF record matches it (by ISBN, else by Edition Line and Volume number), or until the Admin approves it. "It's out" needs a matching record and a reported day that is today or earlier, because an Actualité record can come before release. "Announced" needs a matching record. A confirmed report sends its push in the next nightly run.
- The BnF release day wins over a reported day; with no BnF day, the latest report wins. The reporter can withdraw their report. An Unconfirmed report is deleted after 60 days.
- Who sees an Unconfirmed report: the reporter (with an "Unconfirmed" mark) and the Admin, in the admin panel. Another follower sees it, never with a push, only when they turn on the per-reader switch in Settings, "Experimental".
- The Catalog stores each report with the Account and the day, as a Series Correction (ADR 0017). The Account never shows to other readers and never leaves the instance.
- Unlike a Series Correction, a report waits for a confirmation: a wrong report would send a push to every follower, and BnF can check it within weeks.

## Records

- `app.atomes.follow` gets two optional fields, backward compatible (ADR 0010): `since` (datetime, set when the reader starts to follow) and `dismissed` (the Volume numbers the reader dismissed). A dismiss is Private and the same on every device.
- Release Reports and push subscriptions are not reader records: they stay out of the Library export. `since` and `dismissed` go with the follow record.

## Screens

- **New & upcoming** (the sidebar item comes back): a "New" section, newest first, with Dismiss on each row, and an "Upcoming" section in day order, "date not known" last. Each row shows a cover, the Series, the Volume and the day, and opens the Book page. The device keeps the last list, so the screen opens offline with "As of <day>".
- **Home**: "New Volumes", with the count and up to 3 covers, linked to New & upcoming; hidden when there are none (CORE-101).
- **To Buy**: a "New" mark on New Volumes.
- **Admin panel**: a "Release Reports" part, Unconfirmed first, with Approve and Delete, each in the Admin Log; a count on the Admin link in Settings; the last watch run.

## Rejected

- **The anonymous watcher of ADR 0005**: Web Push must show a notification for each push (`userVisibleOnly`; Safari ends a subscription after silent pushes), so the device cannot drop a Volume the reader already owns. The instance already holds the Library (ADR 0012).
- **A nightly fill of each followed Edition Line**: 15 to 60 minutes of BnF searches a night, against one call.
- **The record day as a release day**: a median error of 15 days, 0 of 16 within a day.
- **One report is enough, as for a Series Correction**: a wrong report reaches every follower as a push.
- **A timer inside the server**: the owner prefers a scheduled task that can be run, watched and stopped on its own.
- **Email alerts**: not in M16; push and the screen cover the need.

## Consequences

- Most New Volumes arrive about 2 weeks after release; Release Reports approved by the Admin are the fast path. An exact day shows for about 1 Volume in 8.
- Upcoming Volumes are partial: a few days of notice for some publishers, mostly with no day.
- The instance learns which device of which Account wants alerts. The push services see that the device gets a message, not its content.
- A wrong Admin approval reaches every follower; the Admin Log shows who approved it.
- The BnF nightly call has no published limit; if BnF throttles it, the watch catches up over the next nights (up to 7 days).
- The lexicon change must be published after it merges (`bun scripts/publish-lexicons.ts`).

## Amendment 2026-12-01: the 2 days before are asked again

Each run asks again the 2 days before the last successful day, because BnF adds records to a day after it ends (80 records of a day at noon the next day, 761 a day later). Still at most 7 days a run; storing a day twice changes nothing.

## Amendment 2026-12-01: an announcement with no day ends after 90 days

A BnF announcement with no release day stays an Upcoming Volume for at most 90 days after the Catalog learned of it. Then it shows as in shops (To Buy, Series page), but it is not a New Volume: it becomes New only when a BnF record gives it a release day, so no push comes months after the fact.
