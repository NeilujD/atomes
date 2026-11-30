# Release data from open databases and Release Reports, watched without knowing the reader

Status: accepted. Amended by ADR 0023 (2026-11-30).

New and Upcoming Volumes come from polling open book databases for the next Volume of each watched Edition Line, plus Release Reports from readers. We do not scrape commercial release calendars: their coverage is better, but scraping is fragile and likely against their terms. Paid trade feeds are excluded because they don't fit an open-source, self-hostable project. As a result, New Volumes are reliable but Upcoming Volumes are partial. The release watcher stores only watched Edition Lines and an anonymous push subscription for each, never the reader's identity or Library. Matching against the reader's Private data happens on their device.

## Amendment 2026-11-30: matching on the instance, one nightly BnF call, confirmed Release Reports

ADR 0023 replaces the anonymous release watcher. The Library already lives on the instance (ADR 0012), and Web Push must show a notification for each push, so the device cannot drop a Volume the reader already owns. The server now matches new Catalog records to each Account's Followed Series, and a push subscription belongs to an Account and a device. The watch is one BnF call a night for the records made that day, not a poll of each Edition Line (spike 0007). Release Reports stay, but count for every follower only once a BnF record or the Admin confirms them. Commercial release calendars and paid trade feeds stay excluded.
