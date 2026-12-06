import type { Page } from '@playwright/test';

// The cart page loads Stripe.js and calls redirectToCheckout({ sessionId }).
// We replace Stripe.js with a stub that just remembers the session id, so the
// test can "pay" it through the fake Stripe and carry on. Without this the
// browser would try to reach the real checkout.stripe.com.
export async function stubStripeJs(page: Page) {
  await page.route('https://js.stripe.com/**', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
        window.Stripe = function () {
          return {
            redirectToCheckout: async function (opts) {
              window.__qaStripeSessions = (window.__qaStripeSessions || []).concat(opts.sessionId);
              return {};
            },
          };
        };
        window.Stripe.version = 3;
      `,
    }),
  );
}

export async function checkoutSessionsSeenByBrowser(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __qaStripeSessions?: string[] }).__qaStripeSessions ?? []);
}
