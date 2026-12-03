# Web-only, offline-first app built with Astro

Status: accepted

The app is a website installable on the phone (PWA), built with Astro. There is no native app. Shelf Check must work in a shop with no signal, so the app keeps a local copy of the reader's Library on the device. We accepted the web platform's weaker camera and push-notification support (especially on iOS) in exchange for one codebase, no app store, and something anyone can self-host.

## Considered Options

- Native iOS/Android app: better camera and notifications, rejected because it means app stores, two platforms, and a much harder path for self-hosters.
- Next.js: rejected in favour of Astro, which the author wants to invest in.

## Amendment 2026-12-03: the device keeps the Editions of the Library

Besides the local copy of the Library, the device keeps the Catalog Editions of the Library in IndexedDB (`atomes-editions`, `src/lib/catalog/device.ts`), each with the time the device got it. A screen reads them in one transaction and shows the books at once. It asks the Catalog only for the missing ones, and asks again in the background for those older than 7 days, in one `POST /api/catalog/editions` per 500 ISBNs. Shelf Check offline reads the same Editions. With 1000 books, a screen sent 1000 requests before it showed anything.

- Book data only, never Library data. Sign-out deletes it, with the local copy and the Catalog cache of the service worker.
- The batch request is for signed-in readers only: the instance already keeps their Library (ADR 0012), so the list of ISBNs tells it nothing new. It logs nothing and keeps nothing of who asked. An ISBN lookup with no session stays one `GET` per ISBN, with the limit per IP address (ADR 0010).
- An Edition can be up to 7 days older on the device than in the Catalog. A Series Correction made on this device asks its Edition again at once.
