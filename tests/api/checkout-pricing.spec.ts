import { test, expect } from '../../src/fixtures/test';
import { placeOrder } from '../../src/flows';
import { round2, sku } from '../../src/utils/data';

// The shop never takes a price from the client: checkout reads the cart from
// the DB and builds Stripe line items from ProductVariant.price. These tests
// try every place a price could sneak in and check the server holds the line.

test.describe('Price tampering', () => {
  test('extra price fields in the checkout request are ignored', async ({ shopper, stripe, db }) => {
    const v = await db.variant(sku.jeansBlue);
    await shopper.cart.add(v.id, 2);

    const res = await shopper.checkout.start({
      amount: 1,
      total: 1,
      items: [{ variantId: v.id, quantity: 2, price: 0.01 }],
      line_items: [{ price_data: { unit_amount: 1 }, quantity: 2 }],
    });
    expect(res.status()).toBe(200);
    const { sessionId } = await res.json();

    const session = await stripe.session(sessionId);
    expect(session.amount_total).toBe(Math.round(v.price * 100) * 2);
    expect(session.line_items.data[0].price.unit_amount).toBe(Math.round(v.price * 100));
  });

  test('a price sent when adding to the cart is ignored', async ({ shopper, stripe, db }) => {
    const v = await db.variant(sku.tshirtRed);
    await shopper.cart.add(v.id, 1, { price: 0.01, unitPrice: 0.01, amount: 0.01 });
    const sessionId = await shopper.checkout.startOk();
    expect((await stripe.session(sessionId)).amount_total).toBe(Math.round(v.price * 100));
  });

  test('webhook is rejected when Stripe charged less than the cart total', async ({ shopper, stripe, db }) => {
    const v = await db.variant(sku.jeansBlue);
    await shopper.cart.add(v.id, 1);
    const sessionId = await shopper.checkout.startOk();

    // Pretend the session was tampered with and only $1 was collected.
    const { webhook } = await stripe.pay(sessionId, { amountTotal: 100 });

    expect(webhook.status).toBe(400);
    expect(JSON.stringify(webhook.body)).toContain('Amount mismatch');
    expect(await db.orderCount(sessionId)).toBe(0);
    // Stock must not move for an order that wasn't created.
    expect((await db.variant(sku.jeansBlue)).stock).toBe(v.stock);
  });

  test('webhook is rejected if the price went up between checkout and payment', async ({ shopper, stripe, db }) => {
    // Cart is re-read at webhook time, so a price change in between makes the
    // amounts disagree. Safer than charging the old price silently. Note the
    // customer has already paid at this point; see README.
    const target = sku.tshirtBlue;
    const v = await db.variant(target);
    await shopper.cart.add(v.id, 1);
    const sessionId = await shopper.checkout.startOk();
    try {
      await db.setPrice(target, round2(v.price + 10));
      const { webhook } = await stripe.pay(sessionId);
      expect(webhook.status).toBe(400);
      expect(await db.orderCount(sessionId)).toBe(0);
    } finally {
      await db.setPrice(target, v.price);
    }
  });

  test('checkout total shown in the cart should equal what Stripe charges @known-defect', async ({ shopper, stripe, db }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'CartSummary adds 1% shipping to the total the customer sees. The server builds the Stripe session from item prices only, so the customer is shown $X and charged less. Either the UI or the server is wrong.',
    });
    test.fail();
    const v = await db.variant(sku.jeansBlue);
    await shopper.cart.add(v.id, 1);
    const shownToCustomer = round2(v.price * 1.01); // same math as CartSummary.tsx
    const sessionId = await shopper.checkout.startOk();
    expect((await stripe.session(sessionId)).amount_total / 100).toBe(shownToCustomer);
  });
});

test.describe('Webhook trust', () => {
  test('a webhook with no Stripe signature is rejected and creates nothing', async ({ shopper, stripe, db }) => {
    const v = await db.variant(sku.tshirtRed);
    await shopper.cart.add(v.id, 1);
    const sessionId = await shopper.checkout.startOk();
    const { webhook } = await stripe.pay(sessionId, { signature: 'none' });
    expect(webhook.status).toBe(400);
    expect(await db.orderCount(sessionId)).toBe(0);
  });

  test('a webhook signed with the wrong secret creates no order', async ({ shopper, stripe, db }) => {
    const v = await db.variant(sku.tshirtRed);
    await shopper.cart.add(v.id, 1);
    const sessionId = await shopper.checkout.startOk();
    const { webhook } = await stripe.pay(sessionId, { signature: 'bad' });
    expect(webhook.status).toBeGreaterThanOrEqual(400);
    expect(await db.orderCount(sessionId)).toBe(0);
  });

  test('a forged signature should get a 400, not a 500 @known-defect', async ({ shopper, stripe }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'constructEvent throws on a bad signature and nothing catches it, so the global handler turns it into a 500. Stripe retries 5xx responses, and monitoring sees an outage instead of a rejected request.',
    });
    test.fail();
    const v = await shopper.products.variantBySku(sku.tshirtRed);
    await shopper.cart.add(v.id, 1);
    const sessionId = await shopper.checkout.startOk();
    const { webhook } = await stripe.pay(sessionId, { signature: 'bad' });
    expect(webhook.status).toBe(400);
  });

  test('a correctly signed but stale webhook (outside the 5 min window) is rejected', async ({ shopper, stripe, db }) => {
    const v = await db.variant(sku.tshirtRed);
    await shopper.cart.add(v.id, 1);
    const sessionId = await shopper.checkout.startOk();
    const anHourAgo = Math.floor(Date.now() / 1000) - 3600;
    const { webhook } = await stripe.pay(sessionId, { timestamp: anHourAgo });
    expect(webhook.status).toBeGreaterThanOrEqual(400);
    expect(await db.orderCount(sessionId)).toBe(0);
  });

  test('replaying the same webhook does not create a second order or take stock twice', async ({ shopper, stripe, db }) => {
    const v = await db.variant(sku.tshirtBlue);
    await shopper.cart.add(v.id, 2);
    const sessionId = await shopper.checkout.startOk();

    expect((await stripe.pay(sessionId)).webhook.status).toBe(200);
    const stockAfterFirst = (await db.variant(sku.tshirtBlue)).stock;
    expect((await stripe.pay(sessionId)).webhook.status).toBe(200);

    expect(await db.orderCount(sessionId)).toBe(1);
    expect((await db.variant(sku.tshirtBlue)).stock).toBe(stockAfterFirst);
  });
});

test.describe('Cart input validation', () => {
  test('zero, negative, string and null quantities are rejected', async ({ shopper, db }) => {
    const v = await db.variant(sku.tshirtRed);
    for (const q of [0, -1, -999, '2', 'abc', null]) {
      const res = await shopper.cart.add(v.id, q);
      expect(res.status(), `quantity ${JSON.stringify(q)}`).toBe(400);
    }
    expect(await shopper.cart.items()).toHaveLength(0);
  });

  test('checkout with an empty cart is a 400', async ({ shopper }) => {
    const res = await shopper.checkout.start();
    expect(res.status()).toBe(400);
    expect((await res.json()).message).toBe('Cart is empty');
  });

  test('anonymous checkout is a 401', async ({ anon }) => {
    expect((await anon.checkout.start()).status()).toBe(401);
  });

  test('fractional and boolean quantities should be rejected @known-defect', async ({ shopper, db }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'addToCart only checks quantity <= 0. 1.5 and true both come back 200.',
    });
    test.fail();
    const v = await db.variant(sku.tshirtRed);
    expect((await shopper.cart.add(v.id, 1.5)).status()).toBe(400);
    expect((await shopper.cart.add(v.id, true)).status()).toBe(400);
  });

  test('unknown variant id should be a 4xx, not a 500 @known-defect', async ({ shopper }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'A foreign key failure from Prisma bubbles up as a 500.',
    });
    test.fail();
    const res = await shopper.cart.add('00000000-0000-0000-0000-000000000000', 1);
    expect(res.status()).toBeLessThan(500);
  });

  test('a quantity far beyond stock should be a 4xx, not a 500 @known-defect', async ({ shopper, db }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'quantity 1,000,000 gives a 500. The stock check throws a plain Error, which the global handler turns into a 500 (same root cause as the out-of-stock test in inventory.spec.ts).',
    });
    test.fail();
    const v = await db.variant(sku.tshirtRed);
    const res = await shopper.cart.add(v.id, 1_000_000);
    expect(res.status()).toBeLessThan(500);
  });
});

test('a shopper\'s cart is emptied and marked CONVERTED after a paid order', async ({ shopper, stripe, db }) => {
  const v = await db.variant(sku.tshirtRed);
  const before = await shopper.cart.get();
  const cartId = (await before.json()).cart.id;
  await placeOrder(shopper, stripe, [{ variantId: v.id, quantity: 1 }]);
  expect(await shopper.cart.items()).toHaveLength(0);
  expect(await db.cartStatus(cartId)).toBe('CONVERTED');
});
