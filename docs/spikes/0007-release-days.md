# Spike: Release days of New and Upcoming Volumes from open sources

Researched 2026-11-30. All web sources were opened on that date. All API calls were real `curl` calls with the User-Agent `atomes-spike (+https://github.com/NeilujD/atomes)` and at least 1.2 s between two calls to the same host. Publisher pages were opened only to get the real release day of each sample book (ground truth), never as a candidate source (ADR 0005).

## TL;DR

- **Only BnF has useful data, and only sometimes the day.** BnF knew **18 of 26** sample Editions. **3 of 26** (12 %) carried a day-precise release date, and the 3 days were right. Across 658 recent BnF records of the 9 publishers, **52 (7.9 %)** carry a day; **9 of 9** that I could check match the publisher day.
- **SUDOC, Inventaire, Open Library, Wikidata, data.bnf.fr: no day, and late or absent.** SUDOC knew 10 of 26 (year only, median **+16.5 days** after release). Inventaire 3 of 26 (year only). Open Library 0 of 26. Wikidata 0 of 26. data.bnf.fr 0 of 26.
- **BnF has two record families.** "Actualité de l'édition" records (ids `FRBNF500…`, field 930) come early: **7 of 10** were created before release, median **8 days ahead**. Legal-deposit records (ids `FRBNF488…`) came **13 to 42 days after** release in all 11 cases.
- **Lead time of the first BnF record: median +14 days after release** (16 released Editions found, range −15 to +39). Only **5 of 19** released Editions (26 %) had a BnF record on or before release day. 3 of 19 still had none on 2026-11-30.
- **Upcoming Volumes: BnF sees only a few, a few days ahead, mostly without the day.** **2 of 7** announced Editions are in BnF (6 and 10 days ahead), neither with a day. One Piece 114 comes out in 2 days and is in no open source.
- **Record creation date is a poor proxy for "in shops".** Median error **15 days** (absolute), 0 of 16 within 1 day, 3 of 16 within 7 days. It can say "this Volume exists", not "it came out yesterday".
- **A nightly check can be 1 BnF call instead of ~500.** `bib.creationdate = "<yesterday>"` returns every record BnF made that day: **761 records, 4 MB, 27 s, one call** (2026-11-27). It already included Rai Rai Rai 4, due 2026-12-03. A per-line search of 500 Edition Lines costs about 15 to 60 minutes a night.
- **Honest limit:** with open sources, a New Volume alert "within a day of release" works for about **1 in 4** Volumes. The others arrive about **2 weeks late**. Upcoming Volumes with a day must come from Release Reports.

## 1. Where a day can hide in BnF

### Fields

| Field | Format | What it holds | Day? |
|---|---|---|---|
| UNIMARC 100 `$a` pos 0–7 | `YYYYMMDD` | Date the record was entered | Record day, not release day |
| UNIMARC 801 `$c` | `YYYYMMDD` | Date of the cataloguing agency's transaction | Same as 100 `$a` in all 26 records |
| SRU `extraRecordData` `CreationDate` | `YYYYMMDD` | Same as 100 `$a` | Record day |
| UNIMARC 210 / 214 `$d` | free text | Publication date as printed | **Sometimes `DD/MM/YYYY`** on "Actualité" records (e.g. One Piece 113: `23/09/2026`). Usually `2026` or `DL 2026` |
| Intermarc 044 `$c` | nature code + `YYYY` or `YYYYMMDD` | Dates of publication. Code `d` = "diffusion commerciale" (commercial release), `z` = other ([Intermarc B zone 044](https://multimedia-ext.bnf.fr/pdf/pb-RIMB14_044.pdf)) | **Sometimes**: `z2026,z20261021` on legal-deposit records; `d20260408` on the One Piece 112 record of April 2026 |
| Intermarc 044 `$g` | code + `YYYYMMDD` | Legal deposit date (same doc) | Empty in all 658 records |
| Intermarc 938 `$d` | `DD/MM/YYYY` | Local BnF date. Usually equal to the record day; on the 2 Folio records of the sample it is earlier (likely the day the copy arrived) | Record day |
| Intermarc 008 pos 0–5 | `YYMMDD` | Record entered | Record day |

Intermarc needs `recordSchema=intermarcxchange`. The Catalog reads UNIMARC today (`src/lib/catalog/unimarc.ts`). The day in 210/214 `$d` is in UNIMARC too. The `z…` day of 044 `$c` is only in Intermarc.

`publishedYear()` reads the first 4 digits of 214 `$d`, else 210 `$d`. It already returns 2026 for `23/09/2026`, so it keeps working. The day is dropped today.

### The two record families

| | "Actualité de l'édition" | Legal deposit |
|---|---|---|
| Record ids seen | `FRBNF500…` (and `FRBNF487…` in April) | `FRBNF488…` |
| UNIMARC leader / clue | `nam`, field 930 "Salle I - Actualité de l'édition" (BnF's own copy for the reading room) | `a`, no 930, uniform title 500, ISNI on authors |
| Title | Publisher form: "One Piece - Édition originale - Tome 113" | Library form: 200 `$a` One Piece `$h` 113 |
| Matches `bib.LegalDepositType all "DLE"` | No (One Piece 112) | Yes |
| Created vs release, this sample | 7 of 10 before (−6 to −15 days), 3 after (+6 to +15) | 11 of 11 after (+13 to +42) |
| Day-precise, 658 recent records | 26 of 152 (17 %), in 210 `$d` | 26 of 506 (5 %), in Intermarc 044 `$c` |
| Share per publisher (records since 2026-09-01) | Ki-oon 32/65, Dargaud 45/81, Gallimard 44/95, Dupuis 8/33, Glénat 10/100, Kurokawa 4/34, Pika 4/100, Kana 3/50, Folio 2/100 | the rest |

The publisher deposit is due "[au plus tard le jour de leur mise en circulation](https://www.bnf.fr/fr/qui-depose#:~:text=au%20plus%20tard%20le%20jour%20de%20leur%20mise%20en%20circulation)" (no later than release day, Code du patrimoine R.132-4). The record is made later: the legal-deposit record never came before release in this sample.

The [SRU explain](https://catalogue.bnf.fr/api/SRU?version=1.2&operation=explain) lists the indexes `bib.creationdate` (`YYYYMMDD`, `>=`, `<=`), `bib.lastmodificationdate`, `bib.LegalDepositDate` (with `bib.LegalDepositType`, "available from the day of document arrival at BnF") and `bib.FrenchNationalBibliography`. `bib.publicationdate` is year only.

## 2. Sample: 26 Editions

19 released (18 in the last 60 days; One Piece 113 is 68 days old), 7 announced after today. 8 publishers. Ground truth is the publisher page. Lead = record day − release day (negative = before release).

| # | ISBN | Edition | Publisher | Release day (source) | BnF first record (family, created, lead) | BnF day field | SUDOC (100 `$a`, lead) | Inventaire | OL | Wikidata |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 9782344071120 | One Piece 113 | Glénat | 2026-09-23 ([planning](https://www.glenat.com/manga/planning-des-sorties/2026-09/)) | Actualité, 09-16, **−7** | 210 `$d` 23/09/2026 ✓ | 09-25, +2 | ✗ | ✗ | ✗ |
| 2 | 9782344068656 | Sakamoto Days 23 | Glénat | 2026-10-07 ([planning](https://www.glenat.com/manga/planning-des-sorties/2026-10/)) | DL, 10-22, +15 | year | 10-28, +21 | ✗ | ✗ | ✗ |
| 3 | 9782344077306 | Le Dernier écrivain 3 | Glénat | 2026-10-21 ([planning](https://www.glenat.com/manga/planning-des-sorties/2026-10/)) | DL, 11-10, +20 | 044 `$c` z20261021 ✓ | 10-28, +7 | ✗ | ✗ | ✗ |
| 4 | 9782505140535 | Gamaran 30 | Kana | 2026-10-02 ([page](https://www.kana.fr/produit/gamaran-le-tournoi-ultime-t30/)) | DL, 11-02, +31 | year | ✗ | ✗ | ✗ | ✗ |
| 5 | 9782505144656 | Kagurabachi 11 | Kana | 2026-11-06 ([page](https://www.kana.fr/produit/kagurabachi-t11/)) | none (+24 so far) | — | ✗ | ✗ | ✗ | ✗ |
| 6 | 9791042021672 | One-Punch Man 35 | Kurokawa | 2026-10-15 ([page](https://www.lisez.com/livres/one-punch-man-tome-35/9791042021672)) | DL, 11-05, +21 | year | 11-03, +19 | year, +3 | ✗ | ✗ |
| 7 | 9791042021870 | Spy x Family 17 | Kurokawa | 2026-11-12 ([page](https://www.lisez.com/livres/spy-x-family-tome-17/9791042021870)) | none (+18 so far) | — | 11-27, +15 | ✗ | ✗ | ✗ |
| 8 | 9791032723425 | Akane-banashi 16 | Ki-oon | 2026-10-01 ([page](https://www.ki-oon.com/9791032723425)) | Actualité, 10-16, +15 | 210 `$d` 01/10/2026 ✓ | 10-20, +19 | ✗ | ✗ | ✗ |
| 9 | 9791032723357 | Lili-Men 10 | Ki-oon | 2026-11-05 ([page](https://www.ki-oon.com/9791032723357)) | Actualité, 11-13, +8 | year | ✗ | ✗ | ✗ | ✗ |
| 10 | 9791032723531 | Les Carnets de l'apothicaire 17 | Ki-oon | 2026-11-19 ([page](https://www.ki-oon.com/9791032723531)) | Actualité, 11-13, **−6** | year | 11-24, +5 | ✗ | ✗ | ✗ |
| 11 | 9791043311154 | Wind Breaker 24 | Pika | 2026-10-21 ([planning](https://www.pika.fr/planning-sorties/2026-10/)) | DL, 11-09, +19 | year | ✗ | ✗ | ✗ | ✗ |
| 12 | 9791043311093 | Wistoria 14 | Pika | 2026-11-04 ([planning](https://www.pika.fr/planning-sorties/)) | DL, 11-20, +16 | year | ✗ | ✗ | ✗ | ✗ |
| 13 | 9782505127444 | Murena 14 | Dargaud | 2026-11-06 ([page](https://www.dargaud.com/bd/murena/murena/murena-tome-14-lombre-de-mithra-bda5580750)) | Actualité, 10-29, **−8** | year | 11-24, +18 | ✗ | ✗ | ✗ |
| 14 | 9782505142676 | Les Vieux Fourneaux 9 | Dargaud | 2026-11-13 ([page](https://www.dargaud.com/bd/les-vieux-fourneaux/les-vieux-fourneaux/les-vieux-fourneaux-tome-9-les-affreux-de-la-passion)) | Actualité, 10-29, **−15** | year | 11-27, +14 | year, +3 | ✗ | ✗ |
| 15 | 9782205215861 | Garfield 82 | Dargaud | 2026-11-27 ([page](https://www.dargaud.com/bd/garfield/garfield/garfield-tome-82-la-therapie-anti-lundi-bda5635560)) | none (+3 so far) | — | ✗ | ✗ | ✗ | ✗ |
| 16 | 9782808511377 | Cédric 37 | Dupuis | 2026-10-23 ([page](https://www.dupuis.com/cedric/bd/cedric-tome-37-chaud-devant/138729)) | Actualité, 10-29, +6 | year | ✗ | ✗ | ✗ | ✗ |
| 17 | 9782808514590 | Petit Poilu 34 | Dupuis | 2026-11-06 ([page](https://www.dupuis.com/petit-poilu/bd/petit-poilu-tome-34-neige-a-gogo/140914)) | Actualité, 10-29, **−8** | year | ✗ | ✗ | ✗ | ✗ |
| 18 | 9782073144812 | Police (Jo Nesbø), Folio Policier | Folio | 2026-11-05 ([page](https://www.gallimard.fr/catalogue/police/9782073144812)) | DL, 11-18, +13 (938 `$d` 11-03, −2) | year | ✗ | ✗ | ✗ | ✗ |
| 19 | 9782073143167 | Ta promesse (Camille Laurens) | Folio | 2026-10-01 ([page](https://www.gallimard.fr/catalogue/ta-promesse/9782073143167)) | DL, 11-09, +39 (938 `$d` 10-05, +4) | year | 11-18, +48 | year, +48 | ✗ | ✗ |
| 20 | 9782344071137 | One Piece 114 | Glénat | **2026-12-02** ([planning](https://www.glenat.com/manga/planning-des-sorties/2026-12/)) | none | — | ✗ | ✗ | ✗ | ✗ |
| 21 | 9782344071625 | Sakamoto Days 24 | Glénat | **2027-01-06** ([planning](https://www.glenat.com/manga/planning-des-sorties/2027-01/)) | none | — | ✗ | ✗ | ✗ | ✗ |
| 22 | 9782505140023 | Hunter x Hunter 39 | Kana | **2026-12-04** ([page](https://www.kana.fr/produit/hunter-x-hunter-t39/)) | none | — | ✗ | ✗ | ✗ | ✗ |
| 23 | 9791032723173 | Rai Rai Rai 4 | Ki-oon | **2026-12-03** ([page](https://www.ki-oon.com/9791032723173)) | Actualité, 11-27, **−6** | year | ✗ | ✗ | ✗ | ✗ |
| 24 | 9791043311277 | Blue Lock 36 | Pika | **2026-12-02** ([planning](https://www.pika.fr/planning-sorties/2026-12/)) | none | — | ✗ | ✗ | ✗ | ✗ |
| 25 | 9782205084733 | Blueberry: Les hommes de non-justice | Dargaud | **2026-12-04** ([page](https://www.dargaud.com/bd/blueberry/une-aventure-du-lieutenant-blueberry/une-aventure-du-lieutenant-blueberry-les-hommes)) | Actualité, 11-24, **−10** | year | ✗ | ✗ | ✗ | ✗ |
| 26 | 9782073141323 | Grindadráp (Caryl Férey) | Folio | **2027-02-11** ([page](https://www.gallimard.fr/catalogue/grindadrap/9782073141323)) | none | — | ✗ | ✗ | ✗ | ✗ |

Ki-oon, Kana, Glénat, Pika, Dargaud, Dupuis and Gallimard pages were read with `curl`. lisez.com (Kurokawa) answered HTTP 202 (a bot challenge) to `curl`, so I read its two pages in a browser.

### Coverage and lead (out of 26)

| Source | Knows the Edition | Day-precise date | First seen vs release (released Editions found) | Before release |
|---|---|---|---|---|
| BnF SRU | 18 / 26 | **3 / 26**, all correct | median **+14 d** (n = 16, −15 to +39) | 5 / 19 released, 2 / 7 announced |
| SUDOC | 10 / 26 | 0 (`DL 2026`) | median +16.5 d (n = 10, +2 to +48) | 0 |
| Inventaire | 3 / 26 | 0 (`wdt:P577` "2026") | +3, +3, +48 d (entity `created`) | 0 |
| Open Library | 0 / 26 (`/isbn/<isbn>.json` 404) | — | — | 0 |
| Wikidata | 0 / 26 (P212 lookup) | — | — | 0 |
| data.bnf.fr SPARQL | 0 / 26; One Piece 112 (April 2026) not there either | year only (`dcterms:date`) | months | 0 |
| Google Books (comparison only, licence excluded) | HTTP 429 without a key, 2 of 2 calls | not measured | — | — |

Wikidata holds only **37** Editions in total with an ISBN prefix of Glénat, Ki-oon, Kana or Kurokawa (`978-2-344`, `979-10-327`, `978-2-505`, `979-10-420`); 5 have a day-precise P577. It is not a release source for French manga.

### Is the day right when BnF has it?

Of the 658 distinct records BnF created since 2026-09-01 for the 9 publisher queries, 52 hold a day (26 in 210 `$d`, 26 in Intermarc 044 `$c`). For the 9 whose release day I had from a publisher page, **9 of 9 match** (e.g. Le Dernier écrivain 3, L'Art de Berserk, Mountain Lines, Overgeared 7, Dreamland artbook, Akane-banashi 16).

For those 52, the record came **after** the day it states: median +8 days (Actualité, n = 25) and +18 days (legal deposit, n = 26). Only 4 of 51 were made on or before that day. So when BnF knows the day, it mostly learns it after release.

Before release, only **1 of 7** early records held the day (One Piece 113). The One Piece 112 recorded answer (`src/lib/catalog/fixtures/bnf-9782344068922.xml`, made 2026-04-03) has Intermarc 044 `$c` `d20260408`; I could not confirm 8 April on Glénat's site (its April planning page does not list it).

## 3. Record date as a proxy for "in shops"

On the 16 released Editions BnF found, record day − release day:

- Median absolute error: **15 days**. 0 of 16 within 1 day; 3 of 16 within 7 days.
- Early "Actualité" records are 6 to 15 days **before** release. Treating them as "in shops" would announce a Volume up to 2 weeks early.
- Legal-deposit records are 13 to 42 days **after** release.

So the record day says "this Volume exists". It is not a release day. A usable rule: if the record has a day, use it. Otherwise, use the record day as "known since", and show the Volume as new without claiming a release day.

## 4. Cost of a nightly check of ~500 Edition Lines

| Source | Published rate limit | Observed (this spike) | Nightly cost, 500 Edition Lines | Usable for release watching |
|---|---|---|---|---|
| BnF SRU, per-line search (today's `bnfSearch`) | None published (spike 0002) | 79 calls, no error; 0.03–27 s per call | ≥ 500 calls × (1.1 s gap + 1–6 s answer) ≈ **15–60 min**, more for lines over 50 records | Yes, but costly |
| BnF SRU, **delta by `bib.creationdate`** | same | `= "20261127"`: **761 records in 1 call, 4 MB, 27 s**; about 630–760 records a day, 3741 a week | **1–2 calls a night** (max 1000 records per call), matched to watched lines on our server | **Yes** |
| SUDOC `isbn2ppn` + record | None found | 36 calls, no error | Needs the ISBN of the next Volume first: cannot discover it | No |
| Inventaire | Asks for a User-Agent; answers 429, no figure (spike 0002) | 26 calls, no error | 1 batch call, but 3 / 26 known | No |
| Open Library | [1 request/s anonymous](https://openlibrary.org/developers/api#:~:text=Default%20(non-identified%20requests)%3A%201%20request%20per%20second) | 26 × 404 | 500 calls ≈ 9 min for nothing | No |
| Wikidata SPARQL | [60 s of processing per minute](https://www.mediawiki.org/wiki/Wikidata_Query_Service/User_Manual#:~:text=One%20client%20(user%20agent%20%2B%20IP)%20is%20allowed%2060%20seconds%20of%20processing%20time) | 2 queries | 1 query | No (no data) |
| data.bnf.fr SPARQL | — | 2 queries | 1 query | No (lags months, year only) |
| BnF `bib.FrenchNationalBibliography` | same as BnF | 96 "Books" records created in November; 0 of the sample | — | No (validated records only, weeks later) |

The delta query returns records of both families, in UNIMARC, with 200, 210/214, 225 and 461 when present. It included Rai Rai Rai 4 (Ki-oon, due 2026-12-03) six days early. Matching a record to an Edition Line uses what the Catalog already reads: the title before "- Tome N" or 200 `$a` + `$h`, the publisher in 210/214 `$c`, and 461 when BnF has added it.

## Recommendation

- **New Volumes: BnF SRU, one delta query a night** (`bib.creationdate = "<yesterday>"`, UNIMARC), matched on our server to the watched Edition Lines. Keep the per-ISBN and per-line calls for Onboarding and repair, not for the nightly watch.
- **Release day: read it when BnF has it.** Take a `DD/MM/YYYY` from 210/214 `$d` (UNIMARC). Optionally fetch the Intermarc record of a matched Edition (one more call) and read 044 `$c` `[dz]YYYYMMDD`. Expect a day on about 8–12 % of Editions.
- **No day: say less.** Show the Volume as new from the BnF record day. Do not show a release day. Expect the alert about 2 weeks after release for half the Volumes, and before release for about 1 in 4.
- **Upcoming Volumes: Release Reports first.** BnF "Actualité" records give 6 to 15 days of notice for some publishers (Ki-oon, Dargaud, Dupuis, Gallimard), mostly without a day. Show them as "announced, date not known". Days weeks ahead exist only in publisher calendars and trade feeds, which ADR 0005 excludes (Electre, Dilicom and distributor ONIX are paid feeds).

## Risks and open questions

| # | Item | Impact | Next step |
|---|---|---|---|
| 1 | Bulk queries were capped at 100 records: Glénat (234), Pika (110) and Gallimard (442) were only partly read | Per-publisher shares in section 1 are rough | Page through all results in the implementation ticket |
| 2 | Sample is 26 Editions over 3 months; publishers behave differently (Kana: no early record) | Lead numbers may move | Log record day vs Release Report day in production |
| 3 | Record families are inferred from ids, leader and field 930, not from BnF documentation | A change at BnF could break the reading | Test on recorded answers of both families |
| 4 | The day moved from Intermarc 044 `$c d…` (April) to UNIMARC 210 `$d` (September) | Field may change again | Parse both; keep the year fallback |
| 5 | One Piece 112 day (`d20260408`) not confirmed on Glénat's site | One unverified data point | None needed for the decision |
| 6 | The delta query takes ~27 s and 4 MB; BnF publishes no limit | Could be throttled | Run it once a night, cache it, retry next night on failure |
| 7 | Matching by title and publisher can miss renamed lines or catch spin-offs | Wrong or missing New Volume | Match by 461 when present, by Edition Line rules of ADR 0010 otherwise |

## Method

- Code and docs read: ADR 0005, spike 0002, `src/lib/catalog/unimarc.ts`, `sources.ts`, `catalog.ts` (`fillTtlMs` = 7 days) and the recorded BnF answers for One Piece 112 and Spy x Family 16.
- BnF: SRU explain; 8 queries `bib.publisher all "<publisher>" and bib.creationdate >= "20260901"` (Intermarc, 100 records each) plus one for Folio; per-ISBN queries in Intermarc and UNIMARC for the 26; count queries for the delta. Intermarc zone 044 read from the BnF PDF.
- Other sources: SUDOC `isbn2ppn` then `<ppn>.xml`; Inventaire `entities?action=by-uris&uris=isbn:…`; Open Library `/isbn/<isbn>.json`; Wikidata SPARQL on P212 with BnF's hyphenation; data.bnf.fr SPARQL on `bnf-onto:isbn`; Google Books `volumes?q=isbn:` (2 calls).
- In total 229 HTTP calls with `curl` (79 to BnF), plus 9 page views in a headless browser where `curl` got no content (Kana search and planning, Pika search, lisez.com ×3, Dargaud search, Dupuis home and planning). Raw answers were kept outside the repository and not committed. No source code, test or fixture was changed.
