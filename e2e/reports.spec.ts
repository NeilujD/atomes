import type { Page } from '@playwright/test';
import { expect, quickAdd, test } from './test';

// Shiba Inu Rooms 1 (Bamboo): recorded, and no other spec uses its Edition
// Line. Volume 2 is reported with an ISBN no source knows: the server checks
// only that it is an ISBN-13.
const shibaInuRooms1 = '9791041115341';
const reportedIsbn = '9791099999993';

// Follows Shiba Inu Rooms through Series Onboarding; lands on its Series page.
async function followShibaInuRooms(page: Page) {
  await quickAdd(page, shibaInuRooms1);
  await expect(page.getByRole('switch', { name: /Tell me when a new Volume is out/ })).toBeChecked();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/series/);
}

const reported = (page: Page) => page.getByRole('list', { name: 'Upcoming and reported Volumes' }).getByRole('listitem').filter({ hasText: 'Volume 2' });

test('a reader reports "It\'s out": they see it Unconfirmed on the Series page and on New & upcoming; another follower does not', async ({ page, signIn }) => {
  await signIn();
  await followShibaInuRooms(page);

  await page.getByRole('button', { name: 'Report a Volume' }).click();
  const sheet = page.getByRole('dialog', { name: 'Report a Volume' });
  await expect(sheet.getByLabel('Volume number')).toHaveValue('2');
  await sheet.getByLabel('ISBN', { exact: true }).fill(reportedIsbn);
  await sheet.getByRole('button', { name: 'Send the report' }).click();
  await expect(sheet).toBeHidden();
  await expect(reported(page).getByText('Unconfirmed')).toBeVisible();

  await page.goto('/new');
  const fresh = page.getByRole('region', { name: 'New' });
  await expect(fresh.getByRole('listitem')).toHaveCount(1);
  await expect(fresh.getByRole('link', { name: /Shiba inu rooms.*Volume 2.*Unconfirmed/i })).toBeVisible();

  // Another reader who follows the same Edition Line sees none of it.
  await signIn('other');
  await followShibaInuRooms(page);
  await expect(page.getByRole('button', { name: 'Report a Volume' })).toBeVisible();
  await expect(reported(page)).toHaveCount(0);
  await page.goto('/new');
  await expect(page.getByText(/No New or Upcoming Volume/)).toBeVisible();
});
