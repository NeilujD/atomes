import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// On a Book page, Previous and Next go to the Volumes before and after it in
// its Series, among the books of the Library; a gap is skipped. They replace
// the page in the history, so Back still leaves the Volumes.

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

test('Next and Previous step through the Volumes of the Series in the Library, with no new history entry', async ({ page, signIn }) => {
  test.slow();
  await signIn();
  // One Piece 56 and 112 (Glénat): nothing in between in the Library.
  await quickAdd(page, '9782723478991');
  await page.getByRole('link', { name: 'Skip' }).click();
  await expect(page).toHaveURL(/\/book/);
  await islandsLoaded(page);
  await quickAdd(page, '9782344068922');
  await expect(page).toHaveURL(/\/book/);
  await islandsLoaded(page);

  const steps = page.getByRole('navigation', { name: 'Other Volumes in your Library' });
  await expect(steps.getByRole('link', { name: 'Previous: Volume 56' })).toBeVisible();
  await expect(steps.getByRole('link', { name: /^Next/ })).toBeHidden();
  const entries = await page.evaluate(() => history.length);

  await steps.getByRole('link', { name: 'Previous: Volume 56' }).click();
  await expect(page.getByRole('main').getByText('Volume 56', { exact: true }).first()).toBeVisible();
  await expect(steps.getByRole('link', { name: 'Next: Volume 112' })).toBeVisible();
  await expect(steps.getByRole('link', { name: /^Previous/ })).toBeHidden();
  await islandsLoaded(page);

  await steps.getByRole('link', { name: 'Next: Volume 112' }).click();
  await expect(steps.getByRole('link', { name: 'Previous: Volume 56' })).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(entries);
});
