import { test, expect } from '../../src/fixtures/test';
import type { Api } from '../../src/api/clients';

type Call = (api: Api) => Promise<import('@playwright/test').APIResponse>;

// Endpoints the code marks as ADMIN/SUPERADMIN only. Each one is hit with no
// token and with a customer token. Bodies are deliberately junk: if the guard
// works we never get as far as validation.
const adminOnly: [string, Call][] = [
  ['GET /orders', (a) => a.orders.all()],
  ['GET /transactions', (a) => a.admin.transactions()],
  ['GET /users/:id', (a) => a.users.byId('00000000-0000-0000-0000-000000000000')],
  ['GET /users/email/:email', (a) => a.users.byEmail('admin@example.com')],
  ['POST /users/admin', (a) => a.users.createAdmin({ name: 'x', email: 'x@x.com', password: 'Passw0rd!' })],
  ['DELETE /users/:id', (a) => a.users.delete('00000000-0000-0000-0000-000000000000')],
  ['POST /products', (a) => a.products.create({ name: 'Hack' })],
  ['PUT /products/:id', (a) => a.products.update('00000000-0000-0000-0000-000000000000', { name: 'Hack' })],
  ['DELETE /products/:id', (a) => a.products.delete('00000000-0000-0000-0000-000000000000')],
];

test.describe('Admin-only API: guards that work', () => {
  for (const [name, call] of adminOnly) {
    test(`${name}: anonymous gets 401`, async ({ anon }) => {
      expect((await call(anon)).status()).toBe(401);
    });
    test(`${name}: customer gets 403`, async ({ shopper }) => {
      expect((await call(shopper)).status()).toBe(403);
    });
  }

  test('admin can list all orders and transactions (control)', async ({ admin }) => {
    expect([200, 404]).toContain((await admin.orders.all()).status());
    expect((await admin.admin.transactions()).status()).toBe(200);
  });

  test('admin cannot create another admin, only superadmin can', async ({ admin }) => {
    expect((await admin.users.createAdmin({ name: 'x', email: 'x2@x.com', password: 'Passw0rd!' })).status()).toBe(403);
  });

  test('admin cannot delete the superadmin', async ({ admin, superadmin }) => {
    const res = await admin.users.delete(superadmin.session.userId);
    expect(res.status()).toBe(403);
  });

  test('customer cannot change a product price', async ({ shopper, db }) => {
    const before = await db.variant('TSH-COT-RED-S');
    const product = (await shopper.products.variantBySku('TSH-COT-RED-S')).product;
    const res = await shopper.products.update(product.id, { variants: [{ sku: 'TSH-COT-RED-S', price: 0.01 }] });
    expect(res.status()).toBe(403);
    expect((await db.variant('TSH-COT-RED-S')).price).toBe(before.price);
  });
});

test.describe('Endpoints missing an admin guard @known-defect', () => {
  test('GET /users should not be public (it returns password hashes)', async ({ anon }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'users.routes.ts has router.get("/", getAllUsers) with no protect/authorizeRole. Response includes every user with their bcrypt hash.',
    });
    test.fail();
    const res = await anon.users.list();
    const body = await res.text();
    expect(body, 'bcrypt hashes in a public response').not.toMatch(/\$2[aby]\$\d{2}\$/);
    expect(res.status()).toBe(401);
  });

  test('GET /logs should not be readable by anyone', async ({ anon }) => {
    test.info().annotations.push({ type: 'issue', description: 'logs.routes.ts has no middleware at all.' });
    test.fail();
    expect((await anon.admin.logs()).status()).toBe(401);
  });

  test('DELETE /logs should not let a customer wipe the audit log', async ({ shopper }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'Anyone can clear the audit log, which also removes the evidence of having done it.',
    });
    test.fail();
    expect((await shopper.admin.clearLogs()).status()).toBe(403);
  });

  test('a customer should not be able to export store analytics', async ({ shopper }) => {
    test.info().annotations.push({ type: 'issue', description: 'analytics.routes.ts: export only has protect, no role check.' });
    test.fail();
    expect((await shopper.admin.analyticsExport()).status()).toBe(403);
  });

  test('a customer should not be able to generate sales reports', async ({ shopper }) => {
    test.info().annotations.push({ type: 'issue', description: 'reports.routes.ts: generate only has protect, no role check.' });
    test.fail();
    expect((await shopper.admin.report()).status()).toBe(403);
  });

  test('a customer should not be able to list every support chat', async ({ shopper }) => {
    test.info().annotations.push({ type: 'issue', description: 'GET /chat (all chats) is meant for the admin inbox but only checks for a login.' });
    test.fail();
    expect((await shopper.chat.all()).status()).toBe(403);
  });

  test('anonymous GraphQL should not return store revenue', async ({ anon }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'The GraphQL endpoint has no auth middleware and the analytics resolvers never check context.user.',
    });
    test.fail();
    const res = await anon.graphql.query('{ revenueAnalytics(params: { timePeriod: "allTime" }) { totalRevenue } }');
    const body = await res.json();
    expect(body.data?.revenueAnalytics).toBeFalsy();
  });

  test('anonymous GraphQL dashboard search should not list users', async ({ anon }) => {
    test.info().annotations.push({ type: 'issue', description: 'searchDashboard returns user names and ids to anyone.' });
    test.fail();
    const res = await anon.graphql.query('{ searchDashboard(params: { searchQuery: "example" }) { type id title } }');
    const results = (await res.json()).data?.searchDashboard ?? [];
    expect(results.filter((r: { type: string }) => r.type === 'user')).toHaveLength(0);
  });
});

test('a customer cannot update their own profile through PUT /users/:id @known-defect', async ({ shopper }) => {
  test.info().annotations.push({
    type: 'issue',
    description: 'The route is guarded by authorizeRoleHierarchy("USER"), which refuses when target role >= caller role. A USER editing themselves is USER >= USER, so the "update me" endpoint can never succeed for anyone.',
  });
  test.fail();
  const res = await shopper.users.update(shopper.session.userId, { name: 'New Name' });
  expect(res.status()).toBe(200);
});
