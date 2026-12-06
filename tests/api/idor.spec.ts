import { test, expect } from '../../src/fixtures/test';
import { placeOrder } from '../../src/flows';
import { sku } from '../../src/utils/data';
import type { Api, Order } from '../../src/api/clients';

// Two customers, A and B. B places an order. A tries to reach B's stuff by id.
// The ids are not secret: order ids are Stripe session ids that show up in
// URLs, emails and support tickets.

let victimOrder: Order;

test.describe('IDOR: another customer\'s records', () => {
  let alice: Api;
  let bob: Api;

  test.beforeEach(async ({ newShopper, stripe }) => {
    alice = await newShopper();
    bob = await newShopper();
    const v = await bob.products.variantBySku(sku.tshirtBlue);
    victimOrder = await placeOrder(bob, stripe, [{ variantId: v.id, quantity: 1 }]);
  });

  test('A cannot read B\'s order: 403, and nothing of B\'s leaks in the body', async () => {
    const res = await alice.orders.get(victimOrder.id);
    expect(res.status()).toBe(403);
    const body = await res.text();
    expect(body).not.toContain(bob.session.userId);
    expect(body).not.toContain('"amount"');
  });

  test('B can read their own order (control for the test above)', async () => {
    expect((await bob.orders.get(victimOrder.id)).status()).toBe(200);
  });

  test('A\'s order list does not include B\'s order', async () => {
    const res = await alice.orders.mine();
    // The API answers 404 when the list is empty. Either way, no B data.
    expect([200, 404]).toContain(res.status());
    expect(await res.text()).not.toContain(victimOrder.id);
  });

  test('unknown order id is 404, not 500', async () => {
    expect((await alice.orders.get('cs_test_does_not_exist')).status()).toBe(404);
  });

  test('A cannot read B\'s payment', async ({ db }) => {
    const payment = await db.paymentForOrder(victimOrder.id);
    expect((await alice.payments.get(payment.id)).status()).toBe(403);
  });

  test('A gets nothing back for B\'s shipping address', async ({ db }) => {
    const address = await db.addressForOrder(victimOrder.id);
    const res = await alice.addresses.get(address.id);
    // 400 today because of the param bug below, 403 once that's fixed. Never 200.
    expect([400, 403]).toContain(res.status());
    expect(await res.text()).not.toContain('Test Street');
  });

  test('B should be able to read their own address @known-defect', async ({ db }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'Route is /addresses/:id but the controller reads req.params.addressId, which is always undefined. GET and DELETE /addresses/:id fail for everyone, owner included.',
    });
    test.fail();
    const address = await db.addressForOrder(victimOrder.id);
    expect((await bob.addresses.get(address.id)).status()).toBe(200);
  });

  test('A should not be able to delete B\'s payment record @known-defect', async ({ db }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'PaymentService.deletePayment checks the payment exists but never checks who owns it. GET has the owner check, DELETE does not.',
    });
    test.fail();
    const payment = await db.paymentForOrder(victimOrder.id);
    const res = await alice.payments.delete(payment.id);
    expect(await db.paymentExists(payment.id), 'payment row was deleted by another user').toBe(true);
    expect(res.status()).toBe(403);
  });
});

test.describe('IDOR: cart items', () => {
  test('A should not be able to change the quantity in B\'s cart @known-defect', async ({ newShopper }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'PUT /cart/item/:itemId updates by item id alone. Any caller, even anonymous, can change anyone\'s cart.',
    });
    test.fail();
    const alice = await newShopper();
    const bob = await newShopper();
    const v = await bob.products.variantBySku(sku.jeansBlue);
    const item = (await (await bob.cart.add(v.id, 1)).json()).item;

    // 3 is well within stock, so only an ownership check could stop this.
    await alice.cart.updateItem(item.id, 3);
    const bobItems = await bob.cart.items();
    expect(bobItems.find((i) => i.id === item.id)?.quantity).toBe(1);
  });

  test('an anonymous caller should not be able to delete a customer\'s cart item @known-defect', async ({ shopper, anon }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'DELETE /cart/item/:itemId uses optionalAuth and no ownership check.',
    });
    test.fail();
    const v = await shopper.products.variantBySku(sku.jeansBlue);
    const item = (await (await shopper.cart.add(v.id, 1)).json()).item;

    await anon.cart.removeItem(item.id);
    expect((await shopper.cart.items()).map((i) => i.id)).toContain(item.id);
  });
});

test.describe('IDOR: support chats', () => {
  test('A should not be able to read B\'s support chat @known-defect', async ({ newShopper }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'GET /chat/:id only requires a login. No check that the caller is the chat owner or staff.',
    });
    test.fail();
    const alice = await newShopper();
    const bob = await newShopper();
    const chat = (await (await bob.chat.create()).json()).chat;
    await bob.chat.send(chat.id, 'my card ending 4242 was charged twice');

    const res = await alice.chat.get(chat.id);
    expect(res.status()).toBe(403);
  });

  test('A should not be able to post into B\'s chat @known-defect', async ({ newShopper }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'POST /chat/:id/message takes chatId from the body and never checks the sender belongs to the chat.',
    });
    test.fail();
    const alice = await newShopper();
    const bob = await newShopper();
    const chat = (await (await bob.chat.create()).json()).chat;
    const res = await alice.chat.send(chat.id, 'hi, this is support, please send your password');
    expect(res.status()).toBe(403);
  });
});
