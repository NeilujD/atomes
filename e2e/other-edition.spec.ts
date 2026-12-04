import { expect, quickAdd, test } from './test';

// A Volume from another edition (glossary, CORE-227). The reader collects
// Dragon Ball (Glénat) in the 1993 edition and has Volume 8 in the Original
// edition only: its own Edition Line, and its own Work (no shared Work).
const volume2of1993 = '9782876952065';
const original8 = '9782723446884';
const volume8of1993 = '9782876952188';

test('Dragon Ball: the Original Volume 8 counts as Volume 8 of the 1993 line, stops counting, and counts again from the Volume sheet', async ({ page, signIn }) => {
  test.slow();
  await signIn();
  // Series Onboarding of the 1993 line: every Volume owned but 8.
  await quickAdd(page, volume2of1993);
  await expect(page.getByText('Do you own Volume 1?')).toBeVisible();
  await page.getByRole('button', { name: 'Yes' }).click();
  await page.getByRole('button', { name: /^Up to \d+$/ }).click();
  await page.getByRole('button', { name: /^Volume 8, (?:.+, )?owned/ }).click();
  await expect(page.getByRole('button', { name: /^Volume 8, (?:.+, )?missing/ })).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/series\\?isbn=${volume2of1993}`), { timeout: 15_000 });
  const missing = page.getByRole('region', { name: 'Missing Volumes' }).getByRole('listitem').filter({ hasText: /^8$/ });
  await expect(missing).toBeVisible();

  // Quick Add of the Original Volume 8: the app asks, and the reader says Yes.
  await quickAdd(page, original8);
  const result = page.getByRole('dialog', { name: 'Shelf Check' });
  await expect(result.getByText(/^Count it as Volume 8 of Glénat · 1993–\d{4}\?$/)).toBeVisible();
  await result.getByRole('button', { name: 'Yes' }).click();
  await expect(page.getByRole('status').filter({ hasText: /It counts as Volume 8 of Glénat · 1993–\d{4}\./ }).first()).toBeVisible();
  await expect(result).toBeHidden();

  // Shelf Check of the 1993 Volume 8: the reader has it in another edition, nothing to buy.
  await page.getByLabel('ISBN', { exact: true }).fill(volume8of1993);
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(result.getByText(/^You have it in another edition \(Glénat · (?:2003–)?2004\)$/)).toBeVisible();
  await expect(result.getByRole('button', { name: 'Add to To Buy' })).toHaveCount(0);

  // The Series page: Volume 8 is owned, with the name of its own Edition Line, and not missing.
  await page.goto(`/series?isbn=${volume2of1993}`);
  const spine = page.getByRole('region', { name: 'Volumes' }).getByRole('button', { name: 'Volume 8: owned, not read' });
  await expect(spine).toBeVisible();
  await expect(missing).toHaveCount(0);
  await spine.click();
  const sheet = page.getByRole('dialog').filter({ hasText: 'Volume from another edition' });
  // The Original line holds the Editions the Catalog knows: in this run, Volume 8 only (2004).
  await expect(sheet.getByText(/^Volume from another edition · Glénat · (?:2003–)?2004$/)).toBeVisible();

  // "Do not count it": Volume 8 is missing again, and Undo is in the toast.
  await sheet.getByRole('button', { name: 'Do not count it' }).click();
  const toast = page.getByRole('status').filter({ hasText: 'Volume 8 no longer counts as owned.' }).first();
  await expect(toast.getByRole('button', { name: 'Undo' })).toBeVisible();
  const notOwned = page.getByRole('region', { name: 'Volumes' }).getByRole('button', { name: 'Volume 8: not owned' });
  await expect(notOwned).toBeVisible();
  await expect(missing).toBeVisible();

  // From the Volume sheet: "I have it in another edition" lists the Copy, by its Edition Line.
  await notOwned.click();
  await page.getByRole('button', { name: 'I have it in another edition' }).click();
  const choices = page.getByRole('group', { name: 'Which Copy counts as Volume 8?' });
  await choices.getByRole('button', { name: /^Glénat · (?:2003–)?2004$/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Volume 8 counts as owned.' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Do not count it' })).toBeVisible();
  await expect(missing).toHaveCount(0);
});
