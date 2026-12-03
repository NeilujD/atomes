import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// The glow of the Series page stops and is not drawn once it is far off the
// screen (src/lib/glow.ts): its moving layers kept an Android phone's graphics
// busy, and a fast scroll showed rows of spines not drawn yet. Back at the
// top, it moves again.

const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

// How the first blob and the halo of the page stand: drawn and moving, or not.
const glow = (page: Page) =>
  page.evaluate(() =>
    ['.series-glow .glow-blob', '.series-stage .glow-halo'].map((part) => {
      const element = document.querySelector(part);
      if (!element) return 'none';
      const { visibility, animationPlayState } = getComputedStyle(element);
      return `${visibility} ${animationPlayState}`;
    }),
  );

test('the glow of a Series page stops far down the page and moves again at the top', async ({ page, signIn }) => {
  test.slow();
  await signIn();
  // One Piece 1 to 56: a Series page with many rows of spines.
  await quickAdd(page, '9782723478991');
  await page.getByRole('button', { name: 'Yes' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/series/);
  await islandsLoaded(page);

  await expect.poll(() => glow(page)).toEqual(['visible running', 'visible running']);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => glow(page)).toEqual(['hidden paused', 'hidden paused']);
  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(() => glow(page)).toEqual(['visible running', 'visible running']);
});
