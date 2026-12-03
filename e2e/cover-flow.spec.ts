import type { Page } from '@playwright/test';
import { dragFlow, expect, quickAdd, test } from './test';

// Cover flow on the phone (CORE-106): the reader drags the covers, with no
// Previous or Next; the slider thumb under them goes far fast. On release they come to rest on a cover, which
// comes to the front; a tap on a side cover brings it to the front, a tap on
// the front one opens its Book page. The turn of the side covers and the
// feel of a flick are checked by hand.

// Leave a Book page only once its islands have loaded: an island whose load
// the navigation stops is an unhandled rejection in WebKit.
const islandsLoaded = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0);

test('drag the covers: they come to rest on a cover, which comes to the front', async ({ page, signIn }) => {
  test.slow();
  await signIn();
  // Spy x Family 16, Kurokawa: Series Onboarding adds Volumes 1 to 16 once the
  // reader answers that they own Volumes 1 to 15.
  await quickAdd(page, '9791042021030');
  await page.getByRole('button', { name: 'Yes' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/series/);
  await islandsLoaded(page);

  await page.goto('/library');
  await page.getByRole('combobox', { name: 'View' }).selectOption('Cover flow');
  await expect(page.getByText('1 of 16', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Next' })).toHaveCount(0);
  const slider = page.getByRole('slider', { name: 'Browse your Library' });
  await expect(slider).toHaveValue('1');

  // A drag a little past half a cover to the left: the flow comes to rest on the next cover.
  const covers = page.locator('.library-flow-cover');
  await dragFlow(page, 0.6);
  await expect(page.getByText('2 of 16', { exact: true })).toBeVisible();
  await expect(covers.nth(1)).toHaveAttribute('aria-current', 'true');
  // At rest: the cover in front stands in the middle of the screen.
  await expect
    .poll(async () => {
      const box = (await covers.nth(1).boundingBox())!;
      return Math.abs(box.x + box.width / 2 - page.viewportSize()!.width / 2);
    })
    .toBeLessThanOrEqual(1);
  // The drag opened nothing.
  await expect(page).toHaveURL(/\/library$/);

  // A tap on the cover on the left side brings it to the front, and keeps the Library page.
  // The face of a side cover turns and stacks; the reader taps what they see.
  await covers.nth(0).locator('.library-flow-face').click();
  await expect(page.getByText('1 of 16', { exact: true })).toBeVisible();
  await expect(covers.nth(0)).toHaveAttribute('aria-current', 'true');
  await expect(page).toHaveURL(/\/library$/);

  // The thumb of the slider, dragged to the end of its track: the last book comes to the front.
  const track = (await slider.boundingBox())!;
  const y = track.y + track.height / 2;
  await page.mouse.move(track.x + 4, y);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width - 1, y, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByText('16 of 16', { exact: true })).toBeVisible();
  await expect(covers.nth(15)).toHaveAttribute('aria-current', 'true');

  // A tap on the cover in front opens its Book page.
  const href = await covers.nth(15).getAttribute('href');
  await covers.nth(15).click();
  await expect(page).toHaveURL(href!);
});
