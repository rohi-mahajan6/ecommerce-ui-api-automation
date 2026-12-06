import { test, expect } from '../../src/fixtures/test';
import { placeOrder } from '../../src/flows';
import { integritySku, round2, sku } from '../../src/utils/data';

// The stock assertions are exact, so nothing may buy these SKUs at the same
// time. Serial keeps this file's tests on one worker.
test.describe.configure({ mode: 'serial' });

// One order, checked in four places: the Stripe session, the API response,
// and the Order / OrderItem / Payment rows in Postgres. They must agree to the
// cent.

test('a multi-line order is consistent across Stripe, API and database', async ({ shopper, stripe, db }) => {
  // Own the starting state instead of depending on what earlier runs left.
  await db.setStock(integritySku.walletBlack, 20);
  await db.setStock(integritySku.walletBrown, 20);
  const black = await db.variant(integritySku.walletBlack);
  const brown = await db.variant(integritySku.walletBrown);
  const stockBefore = { black: black.stock, brown: brown.stock };

  const order = await placeOrder(shopper, stripe, [
    { variantId: black.id, quantity: 3 },
    { variantId: brown.id, quantity: 1 },
  ]);
  const expectedTotal = round2(black.price * 3 + brown.price);

  // Stripe
  const session = await stripe.session(order.id);
  expect(session.amount_total).toBe(Math.round(expectedTotal * 100));
  expect(session.metadata.userId).toBe(shopper.session.userId);

  // API
  expect(order.userId).toBe(shopper.session.userId);
  expect(order.amount).toBeCloseTo(expectedTotal, 2);
  expect(order.status).toBe('PENDING');
  expect(order.payment?.status).toBe('PAID');
  expect(order.orderItems).toHaveLength(2);

  // DB
  const dbOrder = await db.order(order.id);
  expect(dbOrder).toMatchObject({ userId: shopper.session.userId, status: 'PENDING' });
  expect(dbOrder.amount).toBeCloseTo(expectedTotal, 2);

  const items = await db.orderItems(order.id);
  expect(items).toEqual(
    expect.arrayContaining([
      { variantId: black.id, quantity: 3, price: black.price },
      { variantId: brown.id, quantity: 1, price: brown.price },
    ]),
  );
  const itemSum = round2(items.reduce((s, i) => s + i.price * i.quantity, 0));
  expect(itemSum).toBeCloseTo(dbOrder.amount, 2);

  const payment = await db.paymentForOrder(order.id);
  expect(payment.userId).toBe(shopper.session.userId);
  expect(payment.amount).toBeCloseTo(dbOrder.amount, 2);

  // Stock moved by exactly what was bought. Nothing else touches these SKUs.
  expect((await db.variant(integritySku.walletBlack)).stock).toBe(stockBefore.black - 3);
  expect((await db.variant(integritySku.walletBrown)).stock).toBe(stockBefore.brown - 1);
});

test('order price is frozen: a later price change does not rewrite history', async ({ shopper, stripe, db }) => {
  const target = integritySku.desk;
  await db.setStock(target, 10);
  const v = await db.variant(target);
  const order = await placeOrder(shopper, stripe, [{ variantId: v.id, quantity: 1 }]);
  try {
    await db.setPrice(target, round2(v.price + 50));
    const again = await shopper.orders.getOk(order.id);
    expect(again.amount).toBeCloseTo(v.price, 2);
    expect(again.orderItems[0].price).toBeCloseTo(v.price, 2);
  } finally {
    await db.setPrice(target, v.price);
  }
});

test('admin order list contains the customer\'s order with the same amount', async ({ shopper, admin, stripe, db }) => {
  const v = await db.variant(sku.tshirtRed);
  const order = await placeOrder(shopper, stripe, [{ variantId: v.id, quantity: 2 }]);
  const all = (await (await admin.orders.all()).json()).orders as { id: string; amount: number; userId: string }[];
  const seen = all.find((o) => o.id === order.id);
  expect(seen).toBeDefined();
  expect(seen!.amount).toBeCloseTo(order.amount, 2);
  expect(seen!.userId).toBe(shopper.session.userId);
});
