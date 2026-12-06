import { test, expect } from '../../src/fixtures/test';

test.describe('Sign-in form', () => {
  test('wrong password shows an error and stays on the sign-in page', async ({ page, signInPage, header }) => {
    await signInPage.goto();
    await signInPage.signIn('user@example.com', 'wrong-password');
    const res = await page.waitForResponse((r) => r.url().endsWith('/auth/sign-in'));
    expect(res.status()).toBe(400);
    await expect(page.getByText(/error/i).first()).toBeVisible();
    await expect(page).toHaveURL(/\/sign-in/);
    await expect(header.userMenu).toHaveCount(0);
  });

  test('wrong password should tell the user why @known-defect', async ({ page, signInPage }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'The API answers 400 "Email or password is incorrect." but the form shows "An unexpected error occurred", so the user cannot tell a typo from an outage.',
    });
    test.fail();
    await signInPage.goto();
    await signInPage.signIn('user@example.com', 'wrong-password');
    await expect(page.getByText('Email or password is incorrect.')).toBeVisible({ timeout: 5000 });
  });

  test('script in the email field is not executed', async ({ page, signInPage }) => {
    let dialog = false;
    page.on('dialog', async (d) => {
      dialog = true;
      await d.dismiss();
    });
    await signInPage.goto();
    await signInPage.signIn('<img src=x onerror=alert(1)>@x.com', 'x');
    await page.waitForTimeout(1500);
    expect(dialog).toBe(false);
    await expect(page).toHaveURL(/\/sign-in/);
  });

  test('double-clicking Sign In still ends with one signed-in session', async ({ page, signInPage, header }) => {
    const signIns: string[] = [];
    page.on('request', (r) => {
      if (r.url().endsWith('/auth/sign-in')) signIns.push(r.method());
    });
    await signInPage.goto();
    await signInPage.email.fill('user@example.com');
    await signInPage.password.fill('password123');
    await signInPage.submit.dblclick();
    await expect(header.userMenu).toBeVisible();
    test.info().annotations.push({ type: 'observed', description: `sign-in requests sent: ${signIns.length}` });
  });
});

test.describe('Protected pages without a session', () => {
  const pages: [string, RegExp][] = [
    ['/orders', /Your Orders/],
    ['/profile', /@example\.com/],
    ['/support', /Support|Chat/],
  ];
  for (const [path, privateText] of pages) {
    test(`${path} shows nothing private to an anonymous visitor`, async ({ page }) => {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(5000);
      await expect(page.locator('main').getByText(privateText)).toHaveCount(0);
    });
  }

  test('anonymous visitor on /dashboard never sees revenue', async ({ page }) => {
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(8000);
    await expect(page.getByText('Total Revenue')).toHaveCount(0);
  });

  test('anonymous visitor on a private page should be sent to sign-in @known-defect', async ({ page }) => {
    test.info().annotations.push({
      type: 'issue',
      description: '/orders, /profile, /support and /dashboard sit on the "getting everything ready" splash forever for a logged-out visitor. No redirect, no message. Checked for 30s+ during exploration.',
    });
    test.fail();
    await page.goto('/orders', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/sign-in/, { timeout: 15_000 });
  });

  test('cart page asks an anonymous visitor to sign in before checkout', async ({ cartPage }) => {
    await cartPage.goto();
    await expect(cartPage.checkoutButton).toHaveCount(0);
  });
});

test.describe('Sign-in before the app has loaded', () => {
  test('submitting the form should never put the password in the URL @known-defect', async ({ page }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'The sign-in <form> has no method="post". Until React hydrates (slow network, old phone), pressing Sign In does a native GET and the password lands in the URL, browser history and server logs. First seen when a double-click landed before hydration during a normal run.',
    });
    test.fail();
    // Hold back Next's client chunks: the server HTML is there, React isn't.
    let release = false;
    await page.route('**/_next/static/chunks/**', async (route) => {
      while (!release) await new Promise((r) => setTimeout(r, 100));
      await route.continue().catch(() => undefined);
    });
    await page.goto('/sign-in', { waitUntil: 'domcontentloaded' });

    // The form is still hidden behind the loading styles at this point, so
    // set the values the way an autofill would and submit.
    await page.evaluate(() => {
      (document.querySelector('input[placeholder="Email"]') as HTMLInputElement).value = 'user@example.com';
      (document.querySelector('input[placeholder="Password"]') as HTMLInputElement).value = 'password123';
    });
    await Promise.all([
      // 'commit', because 'load' never fires while the chunks are held.
      page.waitForURL(/sign-in\?/, { waitUntil: 'commit' }),
      page.getByRole('button', { name: 'Sign In', exact: true }).click({ force: true }),
    ]);
    release = true;
    expect(page.url()).not.toContain('password123');
  });
});
