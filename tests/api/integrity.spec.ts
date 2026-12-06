import { test, expect } from '../../src/fixtures/test';
import { placeOrder } from '../../src/flows';
import { round2, sku } from '../../src/utils/data';

// One order, checked in four places: the Stripe session, the API response,
// and the Order / OrderItem / Payment rows in Postgres. They must agree to the
// cent.

test('a multi-line order is consistent across Stripe, API and database', async ({ shopper, stripe, db }) => {
  const red = await db.variant(sku.tshirtRed);
  const jeans = await db.variant(sku.jeansBlue);
  const stockBefore = { red: red.stock, jeans: jeans.stock };

  const order = await placeOrder(shopper, stripe, [
    { variantId: red.id, quantity: 3 },
    { variantId: jeans.id, quantity: 1 },
  ]);
  const expectedTotal = round2(red.price * 3 + jeans.price);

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
      { variantId: red.id, quantity: 3, price: red.price },
      { variantId: jeans.id, quantity: 1, price: jeans.price },
    ]),
  );
  const itemSum = round2(items.reduce((s, i) => s + i.price * i.quantity, 0));
  expect(itemSum).toBeCloseTo(dbOrder.amount, 2);

  const payment = await db.paymentForOrder(order.id);
  expect(payment.userId).toBe(shopper.session.userId);
  expect(payment.amount).toBeCloseTo(dbOrder.amount, 2);

  // Stock moved by exactly what was bought. Other tests buy these SKUs in
  // parallel, so check "at least" rather than an exact figure.
  expect((await db.variant(sku.tshirtRed)).stock).toBeLessThanOrEqual(stockBefore.red - 3);
  expect((await db.variant(sku.jeansBlue)).stock).toBeLessThanOrEqual(stockBefore.jeans - 1);
});

test('order price is frozen: a later price change does not rewrite history', async ({ shopper, stripe, db }) => {
  const target = sku.tshirtBlue;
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
