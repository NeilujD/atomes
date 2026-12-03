import { expect, quickAdd, test } from './test';

// The Library shows the copy on this device at once, before the store
// answers, then the store's answer: a change made on another device shows
// after the sync (ADR 0002). The store is made 2 s late on purpose.

// One Piece 56, Glénat, and La Horde du Contrevent, Folio SF: recorded Catalog answers.
const onePiece56 = '9782723478991';
const horde = '9782072927515';

test('a second visit of the Library shows the books before the store answers, then a change from another device', async ({ page, context, browser, baseURL, signIn }) => {
  await signIn();
  await quickAdd(page, onePiece56);
  await page.getByRole('link', { name: 'Skip' }).click();
  await expect(page).toHaveURL(/\/book/);
  const books = page.getByRole('main').getByRole('list').getByRole('link');
  await page.goto('/library');
  await expect(books.filter({ hasText: 'One Piece' })).toBeVisible();

  // Another device of the same reader adds a book.
  const other = await browser.newContext({ baseURL });
  await other.addCookies(await context.cookies());
  const origin = new URL(baseURL!).origin;
  await other.route((url) => url.origin !== origin, (route) => route.abort('blockedbyclient'));
  const otherPage = await other.newPage();
  await quickAdd(otherPage, horde);
  await expect(otherPage.getByText(/is in your Library/)).toBeVisible();
  await other.close();

  // The store answers 2 s late. The books show before its answer comes.
  let answered = false;
  await context.route('**/api/library**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await route.continue();
    answered = true;
  });
  await page.goto('/library');
  await expect(books.filter({ hasText: 'One Piece' })).toBeVisible();
  expect(answered, 'the books showed before the store answered').toBe(false);
  await expect(books.filter({ hasText: 'Horde' })).toBeHidden();
  // The copy on this device is no sign of a lost connection.
  await expect(page.getByText('Offline', { exact: true }).filter({ visible: true })).toHaveCount(0);

  // After the sync, the book of the other device shows too.
  await expect(books.filter({ hasText: 'Horde' })).toBeVisible({ timeout: 10_000 });
  await expect(books.filter({ hasText: 'One Piece' })).toBeVisible();
  expect(answered).toBe(true);
});
