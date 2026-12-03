import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// On a 390 px phone, a finger that slides along the A to Z rail of the List
// jumps to each letter it passes, as in a contacts app, and stays on the
// last one: the end of the slide does not jump back to where it started.

// Leave a page only once its islands have loaded: an island whose load the
// navigation stops is an unhandled rejection in WebKit.
const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

test('a slide along the letters of the List jumps to the last letter under the finger', async ({ page, signIn }) => {
  test.slow();
  await signIn();
  // One Piece 1 to 56, with Series Onboarding: their Volume titles start with many letters.
  await quickAdd(page, '9782723478991');
  await page.getByRole('button', { name: 'Yes' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/series/);
  await islandsLoaded(page);

  await page.goto('/library');
  await page.getByRole('combobox', { name: 'View' }).selectOption('List');
  const letters = page.getByRole('navigation', { name: 'Jump to a letter' }).getByRole('button');
  await expect(letters.nth(2)).toBeVisible();

  // From the first letter to the last one, in one slide.
  const from = (await letters.first().boundingBox())!;
  const to = (await letters.last().boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  // The heading of the last letter shows; the first one is far above.
  const heading = (letter: string) => page.getByRole('main').getByRole('heading', { name: letter, exact: true, level: 2 });
  await expect(heading((await letters.last().textContent())!)).toBeInViewport();
  await expect(heading((await letters.first().textContent())!)).not.toBeInViewport();
});
