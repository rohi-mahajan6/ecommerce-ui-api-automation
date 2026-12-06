import { test, expect } from '../../src/fixtures/test';
import { checkoutSessionsSeenByBrowser } from '../../src/utils/stripeJsStub';
import { round2, sku } from '../../src/utils/data';

// The cotton t-shirt has three variants: Red/S, Blue/M, Black/L.
const tshirt = { slug: 'cotton-t-shirt', name: 'Cotton T-Shirt' };

test.describe('Checkout through the UI', () => {
  test('order placed in the browser matches the API and the database @smoke', async ({
    page, shopper, stripe, db, useSessionInBrowser, productPage, cartPage, ordersPage,
  }) => {
    await useSessionInBrowser(shopper);
    const v = await db.variant(sku.tshirtRed);

    await productPage.goto(tshirt.slug);
    await productPage.choose('Red');
    await expect(productPage.addToCart).toHaveText('Add to Cart');
    const added = page.waitForResponse((r) => r.url().endsWith('/api/v1/cart') && r.request().method() === 'POST');
    await productPage.addToCart.click();
    expect((await added).status()).toBe(200);

    await cartPage.goto();
    await expect(cartPage.rows).toHaveCount(1);
    expect(await cartPage.money('Subtotal')).toBe(v.price);

    const checkout = page.waitForResponse((r) => r.url().endsWith('/api/v1/checkout'));
    await cartPage.checkoutButton.click();
    const { sessionId } = await (await checkout).json();
    await expect.poll(() => checkoutSessionsSeenByBrowser(page)).toEqual([sessionId]);

    // Customer pays on "Stripe", Stripe calls the webhook.
    expect((await stripe.pay(sessionId)).webhook.status).toBe(200);

    // UI
    await ordersPage.goto();
    const card = ordersPage.card(sessionId);
    await expect(card).toBeVisible();
    await expect(card).toContainText(`$${v.price.toFixed(2)}`);
    await expect(card).toContainText('PENDING');

    // API
    const apiOrder = await shopper.orders.getOk(sessionId);
    expect(apiOrder.userId).toBe(shopper.session.userId);
    expect(apiOrder.amount).toBeCloseTo(v.price, 2);

    // DB
    const dbOrder = await db.order(sessionId);
    expect(dbOrder).toMatchObject({ userId: shopper.session.userId, status: 'PENDING' });
    expect(dbOrder.amount).toBeCloseTo(apiOrder.amount, 2);
    expect(await db.orderItems(sessionId)).toEqual([{ variantId: v.id, quantity: 1, price: v.price }]);
  });

  test('tampering with the checkout request in the browser does not change the price', async ({
    page, shopper, stripe, db, useSessionInBrowser, cartPage,
  }) => {
    await useSessionInBrowser(shopper);
    const v = await db.variant(sku.jeansBlue);
    await shopper.cart.add(v.id, 2);

    // Attacker rewrites the outgoing request to claim everything costs $1.
    await page.route('**/api/v1/checkout', async (route) => {
      await route.continue({
        postData: JSON.stringify({ amount: 1, total: 1, items: [{ variantId: v.id, quantity: 2, price: 0.5 }] }),
        headers: { ...route.request().headers(), 'content-type': 'application/json' },
      });
    });

    await cartPage.goto();
    const checkout = page.waitForResponse((r) => r.url().endsWith('/api/v1/checkout'));
    await cartPage.checkoutButton.click();
    const { sessionId } = await (await checkout).json();

    const session = await stripe.session(sessionId);
    expect(session.amount_total).toBe(Math.round(v.price * 100) * 2);
    expect((await stripe.pay(sessionId)).webhook.status).toBe(200);
    expect((await db.order(sessionId)).amount).toBeCloseTo(round2(v.price * 2), 2);
  });

  test('rewriting the cart response in the browser only fools the browser, not the server', async ({
    page, shopper, stripe, db, useSessionInBrowser, cartPage,
  }) => {
    await useSessionInBrowser(shopper);
    const v = await db.variant(sku.tshirtBlue);
    await shopper.cart.add(v.id, 1);

    await page.route('**/api/v1/cart', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const body = await res.json();
      for (const item of body.cart.cartItems) item.variant.price = 1;
      await route.fulfill({ response: res, json: body });
    });

    await cartPage.goto();
    expect(await cartPage.money('Subtotal')).toBe(1);

    const checkout = page.waitForResponse((r) => r.url().endsWith('/api/v1/checkout'));
    await cartPage.checkoutButton.click();
    const { sessionId } = await (await checkout).json();
    expect((await stripe.session(sessionId)).amount_total).toBe(Math.round(v.price * 100));
  });

  test('cart total shown to the customer should match what they are charged @known-defect', async ({
    page, shopper, stripe, db, useSessionInBrowser, cartPage,
  }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'The cart adds 1% "shipping" to the displayed total. The Stripe session has no shipping line, so the charged amount is lower than what the customer agreed to.',
    });
    test.fail();
    await useSessionInBrowser(shopper);
    const v = await db.variant(sku.jeansBlue);
    await shopper.cart.add(v.id, 1);
    await cartPage.goto();
    const shownTotal = await cartPage.money('Total');

    const checkout = page.waitForResponse((r) => r.url().endsWith('/api/v1/checkout'));
    await cartPage.checkoutButton.click();
    const { sessionId } = await (await checkout).json();
    expect((await stripe.session(sessionId)).amount_total / 100).toBe(shownTotal);
  });
});

test.describe('Checkout when things go wrong', () => {
  test('network drop on checkout shows an error and creates no Stripe session', async ({
    page, shopper, stripe, db, useSessionInBrowser, cartPage,
  }) => {
    await useSessionInBrowser(shopper);
    const v = await db.variant(sku.tshirtRed);
    await shopper.cart.add(v.id, 1);
    await page.route('**/api/v1/checkout', (route) => route.abort('internetdisconnected'));

    await cartPage.goto();
    await cartPage.checkoutButton.click();

    await expect(page.getByText('Failed to initiate checkout')).toBeVisible();
    await expect(cartPage.checkoutButton).toBeEnabled();
    expect(await stripe.sessions(shopper.session.userId)).toHaveLength(0);
    expect(await checkoutSessionsSeenByBrowser(page)).toEqual([]);
  });

  test('a 500 from checkout shows an error and the cart is left intact', async ({
    page, shopper, useSessionInBrowser, cartPage, db,
  }) => {
    await useSessionInBrowser(shopper);
    const v = await db.variant(sku.tshirtRed);
    await shopper.cart.add(v.id, 1);
    await page.route('**/api/v1/checkout', (route) =>
      route.fulfill({ status: 500, json: { success: false, message: 'Internal server error' } }),
    );

    await cartPage.goto();
    await cartPage.checkoutButton.click();
    await expect(page.getByText('Failed to initiate checkout')).toBeVisible();
    await expect(cartPage.rows).toHaveCount(1);
    expect(await shopper.cart.items()).toHaveLength(1);
  });

  test('a 500 when loading the cart does not crash the page', async ({ page, shopper, useSessionInBrowser, cartPage }) => {
    await useSessionInBrowser(shopper);
    const crashes: string[] = [];
    page.on('pageerror', (e) => crashes.push(e.message));
    await page.route('**/api/v1/cart', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { message: 'boom' } }) : route.continue(),
    );
    await page.goto('/cart', { waitUntil: 'domcontentloaded' });
    await expect(cartPage.heading).toBeVisible();
    await expect(cartPage.checkoutButton).toHaveCount(0);
    expect(crashes).toEqual([]);
  });

  test('double-clicking Proceed to Checkout opens one Stripe session', async ({
    page, shopper, stripe, db, useSessionInBrowser, cartPage,
  }) => {
    await useSessionInBrowser(shopper);
    const v = await db.variant(sku.tshirtRed);
    await shopper.cart.add(v.id, 1);
    // Slow the API a little so the second click lands while the first is in flight.
    await page.route('**/api/v1/checkout', async (route) => {
      await new Promise((r) => setTimeout(r, 500));
      await route.continue();
    });
    await cartPage.goto();
    await cartPage.checkoutButton.dblclick();
    await expect.poll(() => checkoutSessionsSeenByBrowser(page)).toHaveLength(1);
    await page.waitForTimeout(1000);
    expect(await stripe.sessions(shopper.session.userId)).toHaveLength(1);
  });

  test('removing an item in one tab and checking out from a stale second tab charges for the current cart only', async ({
    context, page, shopper, stripe, db, useSessionInBrowser, cartPage,
  }) => {
    await useSessionInBrowser(shopper);
    const red = await db.variant(sku.tshirtRed);
    const jeans = await db.variant(sku.jeansBlue);
    await shopper.cart.add(red.id, 1);
    await shopper.cart.add(jeans.id, 1);

    await cartPage.goto(); // tab 1 shows both items
    await expect(cartPage.rows).toHaveCount(2);

    const tab2 = await context.newPage();
    await tab2.goto('/cart', { waitUntil: 'domcontentloaded' });
    await tab2.getByText('Denim Jeans').first().waitFor();
    // Remove the jeans in tab 2.
    const jeansItem = (await shopper.cart.items()).find((i) => i.variantId === jeans.id)!;
    await shopper.cart.removeItem(jeansItem.id);

    // Tab 1 is stale and still shows the jeans. Check out from it.
    await expect(cartPage.rows).toHaveCount(2);
    const checkout = page.waitForResponse((r) => r.url().endsWith('/api/v1/checkout'));
    await cartPage.checkoutButton.click();
    const { sessionId } = await (await checkout).json();
    expect((await stripe.session(sessionId)).amount_total).toBe(Math.round(red.price * 100));
  });
});
