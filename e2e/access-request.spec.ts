import { adminRole } from './admins';
import { readerDid } from './readers';
import { expect, test } from './test';

// Access Requests (ADR 0025): a visitor asks for access from the Landing page;
// an Admin approves one request and declines another. Chromium and WebKit run
// this journey at the same time on one server: each names its own addresses,
// and each sends its requests from its own IP (the limit is 5 an hour per IP).
test('A visitor asks for access from the Landing page; an Admin approves one request and declines another', async ({ page, browserName, signIn }, testInfo) => {
  const stamp = `${browserName}-${Date.now()}`;
  const approved = `ask-${stamp}@example.org`;
  const declined = `no-${stamp}@example.org`;
  // A new IP for each try, so a retry does not meet the limit.
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `198.51.100.${1 + Math.floor(Math.random() * 250)}` });

  // A visitor: "Ask for access" leads, "Sign in" comes next.
  await page.goto('/welcome');
  const hero = page.locator('section.hero');
  await expect(hero.getByRole('link').first()).toHaveText('Ask for access');
  await expect(hero.getByRole('link').nth(1)).toHaveText('Sign in');
  await hero.getByRole('link', { name: 'Ask for access' }).click();
  await expect(page).toHaveURL(/\/request-access$/);
  await expect(page.getByRole('heading', { name: 'Ask for access to Atomes' })).toBeVisible();

  async function ask(email: string, message: string) {
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('A word for the Admin (optional)').fill(message);
    await page.getByRole('button', { name: 'Send the request' }).click();
    await expect(page.getByText('Thank you. Your request is with the Admins of this server.')).toBeVisible();
  }
  await ask(approved, 'I read manga.');
  await page.goto('/request-access');
  await ask(declined, 'Spam?');

  // The Admin sees the number of requests in Settings, then answers them in the panel.
  await signIn();
  await adminRole(page.request, 'grant', readerDid(testInfo.project.name, testInfo.file));
  await page.goto('/settings');
  await expect(page.getByText(/\d+ Access Requests? to answer/)).toBeVisible();
  await page.goto('/admin?part=requests');
  await expect(page.getByRole('heading', { name: 'Pending Access Requests' })).toBeVisible();
  const row = (email: string) => page.locator('.rows.requests tbody', { hasText: email });
  await expect(row(approved)).toContainText('I read manga.');

  await row(approved).getByRole('button', { name: `Approve the Access Request of ${approved}` }).click();
  await expect(page.getByText(/Account A-[A-Z2-7]{6,8} added\. The mail went\./)).toBeVisible();
  await expect(row(approved)).toHaveCount(0);

  await row(declined).getByRole('button', { name: `Decline the Access Request of ${declined}` }).click();
  const dialog = page.getByRole('dialog', { name: `Decline the request of ${declined}?` });
  await dialog.getByRole('button', { name: 'Decline', exact: true }).click();
  await expect(page.getByText('Request declined.')).toBeVisible();
  await expect(row(declined)).toHaveCount(0);

  // The added Account shows where it came from; the Admin Log names no address.
  await page.goto('/admin?part=accounts');
  await expect(page.getByText('Access Request', { exact: true }).first()).toBeVisible();
  await page.goto('/admin?part=log');
  await expect(page.locator('.rows.log tbody', { hasText: 'Approved an Access Request' }).first()).toBeVisible();
  await expect(page.locator('.rows.log')).not.toContainText(approved);

  await adminRole(page.request, 'revoke', readerDid(testInfo.project.name, testInfo.file));
});
