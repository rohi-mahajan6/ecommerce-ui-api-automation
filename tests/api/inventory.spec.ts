import { test, expect } from '../../src/fixtures/test';
import { inventorySku } from '../../src/utils/data';

// These tests set stock levels directly in the DB, so they run one at a time
// and only touch SKUs no other test uses.
test.describe.configure({ mode: 'serial' });

test.describe('Inventory', () => {
  test('buying the last unit takes stock to exactly 0', async ({ newShopper, stripe, db }) => {
    const target = inventorySku.lastItem;
    await db.setStock(target, 1);
    const v = await db.variant(target);
    const buyer = await newShopper();

    await buyer.cart.add(v.id, 1);
    const sessionId = await buyer.checkout.startOk();
    expect((await stripe.pay(sessionId)).webhook.status).toBe(200);

    expect((await db.variant(target)).stock).toBe(0);
    expect(await db.orderItems(sessionId)).toEqual([{ variantId: v.id, quantity: 1, price: v.price }]);
  });

  test('once the last unit is sold, a shopper who already had it in their cart cannot check out', async ({ newShopper, db }) => {
    const target = inventorySku.lastItem;
    await db.setStock(target, 1);
    const v = await db.variant(target);
    const late = await newShopper();
    expect((await late.cart.add(v.id, 1)).status()).toBe(200);

    // Someone else buys the last one while it sits in this cart.
    await db.setStock(target, 0);

    const res = await late.checkout.start();
    expect(res.status()).toBe(400);
    expect((await res.json()).message).toContain('Insufficient stock');
    expect((await db.variant(target)).stock).toBe(0);
  });

  test('a sold-out item cannot be added to the cart at all', async ({ newShopper, db }) => {
    const target = inventorySku.lastItem;
    await db.setStock(target, 0);
    const v = await db.variant(target);
    const buyer = await newShopper();
    const res = await buyer.cart.add(v.id, 1);
    expect(res.status()).toBeGreaterThanOrEqual(400);
    expect(await buyer.cart.items()).toHaveLength(0);
  });

  test('topping up a cart line past the stock level is refused', async ({ newShopper, db }) => {
    const target = inventorySku.overbuy;
    await db.setStock(target, 3);
    const v = await db.variant(target);
    const buyer = await newShopper();
    expect((await buyer.cart.add(v.id, 3)).status()).toBe(200);
    expect((await buyer.cart.add(v.id, 1)).status()).toBeGreaterThanOrEqual(400);
    expect((await buyer.cart.items())[0].quantity).toBe(3);
  });

  test('stock that drops below the cart quantity is caught at checkout', async ({ newShopper, db }) => {
    const target = inventorySku.overbuy;
    await db.setStock(target, 3);
    const v = await db.variant(target);
    const buyer = await newShopper();
    await buyer.cart.add(v.id, 3);
    await db.setStock(target, 2);
    const res = await buyer.checkout.start();
    expect(res.status()).toBe(400);
    expect((await res.json()).message).toContain('only 2 available');
  });

  test('stock that runs out after checkout started blocks the order at payment time', async ({ newShopper, stripe, db }) => {
    const target = inventorySku.overbuy;
    await db.setStock(target, 1);
    const v = await db.variant(target);
    const buyer = await newShopper();
    await buyer.cart.add(v.id, 1);
    const sessionId = await buyer.checkout.startOk();

    // Someone else buys it in the meantime.
    await db.setStock(target, 0);
    const { webhook } = await stripe.pay(sessionId);

    expect(webhook.status).toBe(400);
    expect(await db.orderCount(sessionId)).toBe(0);
    expect((await db.variant(target)).stock).toBe(0);
  });

  test('two shoppers paying for the last unit at the same moment: only one order @known-defect', async ({ newShopper, stripe, db }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'The webhook checks stock on a copy of the cart read before the transaction, then writes stock = (value read) - qty with no row lock or conditional update. Two webhooks landing together both pass the check and both create an order for one unit.',
    });
    test.fail();
    const target = inventorySku.race;
    await db.setStock(target, 1);
    const v = await db.variant(target);
    const a = await newShopper();
    const b = await newShopper();

    await a.cart.add(v.id, 1);
    await b.cart.add(v.id, 1);
    // Both pass the checkout stock check, since nothing is reserved yet.
    const [sa, sb] = await Promise.all([a.checkout.startOk(), b.checkout.startOk()]);

    // Both "pay" at the same time.
    await Promise.all([stripe.pay(sa), stripe.pay(sb)]);

    const orders = (await db.orderCount(sa)) + (await db.orderCount(sb));
    const stock = (await db.variant(target)).stock;
    test.info().annotations.push({ type: 'observed', description: `orders=${orders} stock=${stock}` });
    expect(stock).toBeGreaterThanOrEqual(0);
    expect(orders).toBe(1);
  });

  test('out-of-stock add should be a 400, not a 500 @known-defect', async ({ newShopper, db }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'The cart repository throws a plain Error("Insufficient stock...") instead of an AppError, so the global handler answers 500. The client shows a generic failure instead of "only N left".',
    });
    test.fail();
    const target = inventorySku.overbuy;
    await db.setStock(target, 2);
    const v = await db.variant(target);
    const buyer = await newShopper();
    const res = await buyer.cart.add(v.id, 5);
    expect(res.status()).toBe(400);
  });
});
