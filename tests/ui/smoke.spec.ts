import { test, expect } from '../../src/fixtures/test';

test('customer signs in through the form and lands on the home page @smoke', async ({ page, signInPage, header }) => {
  await signInPage.goto();
  await signInPage.signIn('user@example.com', 'password123');
  await expect(page).not.toHaveURL(/sign-in/);
  await expect(header.userMenu).toBeVisible();
});
