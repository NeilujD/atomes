import { DatabaseSync } from 'node:sqlite';
import { expect, quickAdd, test } from './test';

// Rappa (Crunchyroll): Volume 1 is recorded, and no other spec uses this
// Edition Line, so the Volume 2 this spec puts in the Catalog shows to no
// other journey.
const rappa1 = '9782820355751';
const rappa2 = '9782820355997';

// The nightly watch (ADR 0023) stores Rappa 2 today, as `scripts/watch.ts`
// does after BnF records it: in the Edition Line of Volume 1, the day the
// Catalog learned of it, this year. Written in the Catalog of the E2E server,
// as e2e/admins.ts writes library.sqlite.
function watchFindsRappa2() {
  const today = new Date().toISOString().slice(0, 10);
  // The other browser's journey may be writing to the file at this moment.
  const db = new DatabaseSync('data-e2e/catalog.sqlite', { timeout: 5_000 });
  try {
    db.prepare(
      `insert or replace into edition (isbn, title, volume_title, authors, publisher, language, format, cover, work_id, work_title,
        series, volume, volumes, edition_line, year, bnf_id, pages, sources, fetched_at, release_day, known_at, announced)
       select ?, title, null, authors, publisher, language, format, null, ?, work_title,
        series, 2, '[2]', edition_line, ?, bnf_id, pages, sources, fetched_at, null, ?, null
       from edition where isbn = ?`,
    ).run(rappa2, `isbn:${rappa2}`, Number(today.slice(0, 4)), today, rappa1);
  } finally {
    db.close();
  }
}

test('a followed Series gets a New Volume: New & upcoming lists it, Home and To Buy mark it, offline it shows "As of", and Dismiss takes it away', async ({
  page,
  context,
  signIn,
}) => {
  await signIn();
  await quickAdd(page, rappa1);
  await expect(page.getByRole('heading', { name: /Which Volumes of Rappa/i })).toBeVisible();
  await expect(page.getByRole('switch', { name: /Tell me when a new Volume is out/ })).toBeChecked();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/series/);

  watchFindsRappa2();

  // The sidebar item (desktop) or the Home section (phone) leads there.
  await page.goto('/new');
  const fresh = page.getByRole('region', { name: 'New' });
  await expect(fresh.getByRole('listitem')).toHaveCount(1);
  await expect(fresh.getByRole('link', { name: /Rappa.*Volume 2/ })).toBeVisible();

  await page.goto('/');
  const home = page.getByRole('region', { name: 'New Volumes' });
  await expect(home.getByRole('link', { name: /1 New Volume/ })).toHaveAttribute('href', '/new');

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'To Buy' }).click();
  await page.getByRole('button', { name: /^Rappa · 1 Volume \(2\)/ }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Volume 2' }).getByText('New', { exact: true })).toBeVisible();

  // No connection to the server: the list kept on the device, with its day.
  await context.route('**/api/new', (route) => route.abort('internetdisconnected'));
  await page.goto('/new');
  await expect(page.getByText(/^As of /)).toBeVisible();
  await expect(fresh.getByRole('link', { name: /Rappa.*Volume 2/ })).toBeVisible();
  await context.unroute('**/api/new');

  // The row opens the Book page of a Volume the reader does not have.
  await page.goto('/new');
  await expect(page.getByText(/^As of /)).toBeHidden();
  await fresh.getByRole('link', { name: /Rappa.*Volume 2/ }).click();
  await expect(page).toHaveURL(new RegExp(`/book\\?work=isbn%3A${rappa2}&isbn=${rappa2}`));
  await expect(page.getByRole('link', { name: 'Add a Copy' })).toBeVisible();

  await page.goto('/new');
  await fresh.getByRole('button', { name: 'Dismiss' }).click();
  await expect(fresh).toBeHidden();
  await expect(page.getByText(/No New or Upcoming Volume/)).toBeVisible();
  // The server no longer lists it: the follow record says it is dismissed.
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Owned, not read yet' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'New Volumes' })).toHaveCount(0);
});
