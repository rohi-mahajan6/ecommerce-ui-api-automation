import { test, expect } from '../../src/fixtures/test';
import { seededUsers } from '../../src/config/env';
import { sku } from '../../src/utils/data';
import { placeOrder } from '../../src/flows';

test.describe('Smoke @smoke', () => {
  for (const role of ['user', 'admin', 'superadmin'] as const) {
    test(`seeded ${role} can sign in and /users/me returns the right role`, async ({ loginAs }) => {
      const api = await loginAs(role);
      const me = await (await api.auth.me()).json();
      expect(me.user.email).toBe(seededUsers[role].email);
      expect(me.user.role).toBe(seededUsers[role].role);
    });
  }

  test('a new shopper can buy something end to end', async ({ shopper, stripe, db }) => {
    const v = await shopper.products.variantBySku(sku.tshirtRed);
    const order = await placeOrder(shopper, stripe, [{ variantId: v.id, quantity: 1 }]);
    expect(order.amount).toBe(v.price);
    expect((await db.order(order.id)).userId).toBe(shopper.session.userId);
  });
});
