import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// A long Library draws only the books near the screen (src/islands/book-window.tsx),
// and Back from a Book still lands on the same book, at the same place (CORE-96),
// in Grid and in List.

// Leave a Book page only once its islands have loaded: an island whose load the
// navigation stops is an unhandled rejection in WebKit.
const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

// The book link in the middle of the screen, and where its top is.
const middleBook = (page: Page) =>
  page.evaluate(() => {
    const link = document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('a');
    return { href: link?.getAttribute('href'), top: Math.round(link?.getBoundingClientRect().top ?? 0) };
  });

test('a long Library draws only the books near the screen, and Back from a Book lands on the same book, in Grid and List', async ({ page, signIn }) => {
  test.slow();
  await signIn();
  // One Piece 56, Glénat: Series Onboarding adds Volumes 1 to 56 once the
  // reader answers that they own Volumes 1 to 55.
  await quickAdd(page, '9782723478991');
  await page.getByRole('button', { name: 'Yes' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/series/);
  await islandsLoaded(page);

  await page.goto('/library');
  const books = page.getByRole('main').getByRole('list').getByRole('link');
  // 56 books: the first rows are drawn, not all of them.
  await expect(books.first()).toBeVisible();
  expect(await books.count()).toBeLessThan(56);

  for (const mode of ['Grid', 'List']) {
    await page.getByRole('combobox', { name: 'View' }).selectOption(mode);
    // Far down: these books were not drawn at the top.
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight - 2 * innerHeight));
    await expect.poll(() => middleBook(page).then(({ href }) => href)).toMatch(/\/book\?work=/);
    const left = await middleBook(page);
    const scrolled = await page.evaluate(() => Math.round(scrollY));

    for (const back of ['arrow', 'browser']) {
      await page.locator(`a[href="${left.href}"]`).click();
      await expect(page).toHaveURL(/\/book\?work=/);
      await expect(page.getByRole('heading', { name: 'Reading Status' })).toBeVisible();
      await islandsLoaded(page);
      if (back === 'arrow') await page.getByRole('link', { name: 'Back' }).click();
      else await page.goBack();
      await expect(page).toHaveURL(/\/library$/);
      await expect.poll(() => page.evaluate(() => Math.round(scrollY)), `${mode}, ${back}`).toBe(scrolled);
      await expect.poll(() => middleBook(page), `${mode}, ${back}`).toEqual(left);
    }
    await page.evaluate(() => scrollTo(0, 0));
  }
});
