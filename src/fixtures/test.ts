import { test as base, expect, type BrowserContext } from '@playwright/test';
import { ApiSession } from '../api/ApiClient';
import { clientsFor, type Api } from '../api/clients';
import { seededUsers, type SeededRole } from '../config/env';
import { Db } from '../db/Db';
import { FakeStripe } from '../stripe/FakeStripe';
import { uniqueEmail } from '../utils/data';
import { CartPage, DashboardPage, Header, OrderDetailPage, OrdersPage, ProductPage, SignInPage } from '../pages';
import { stubStripeJs } from '../utils/stripeJsStub';

interface Fixtures {
  // A brand-new customer for this test only, so parallel tests never share a
  // cart. Most customer tests should use this rather than user@example.com.
  shopper: Api;
  newShopper: () => Promise<Api>;
  anon: Api;
  admin: Api;
  superadmin: Api;
  seededUser: Api;
  loginAs: (role: SeededRole) => Promise<Api>;
  stripe: FakeStripe;
  // Copies an API session's cookies into the browser, which skips the login
  // form. The UI login itself has its own tests.
  useSessionInBrowser: (api: Api, ctx?: BrowserContext) => Promise<void>;

  signInPage: SignInPage;
  header: Header;
  productPage: ProductPage;
  cartPage: CartPage;
  ordersPage: OrdersPage;
  orderDetail: OrderDetailPage;
  dashboard: DashboardPage;
}

interface WorkerFixtures {
  db: Db;
}

export const test = base.extend<Fixtures, WorkerFixtures>({
  db: [
    async ({}, use) => {
      const db = new Db();
      await use(db);
      await db.close();
    },
    { scope: 'worker' },
  ],

  newShopper: async ({}, use) => {
    const made: Api[] = [];
    await use(async () => {
      const email = uniqueEmail();
      const api = clientsFor(await ApiSession.signUp('QA Shopper', { email, password: 'Sh0pper!pass' }));
      made.push(api);
      return api;
    });
    for (const a of made) await a.session.dispose();
  },
  shopper: async ({ newShopper }, use) => use(await newShopper()),

  anon: async ({}, use) => {
    const api = clientsFor(await ApiSession.anonymous());
    await use(api);
    await api.session.dispose();
  },

  loginAs: async ({}, use) => {
    const made: Api[] = [];
    await use(async (role) => {
      const api = clientsFor(await ApiSession.login(seededUsers[role]));
      made.push(api);
      return api;
    });
    for (const a of made) await a.session.dispose();
  },
  admin: async ({ loginAs }, use) => use(await loginAs('admin')),
  superadmin: async ({ loginAs }, use) => use(await loginAs('superadmin')),
  seededUser: async ({ loginAs }, use) => use(await loginAs('user')),

  stripe: async ({}, use) => use(new FakeStripe()),

  useSessionInBrowser: async ({ context }, use) => {
    await use(async (api, ctx = context) => {
      await ctx.addCookies(await api.session.cookies());
    });
  },

  page: async ({ page }, use) => {
    await stubStripeJs(page);
    await use(page);
  },
  signInPage: async ({ page }, use) => use(new SignInPage(page)),
  header: async ({ page }, use) => use(new Header(page)),
  productPage: async ({ page }, use) => use(new ProductPage(page)),
  cartPage: async ({ page }, use) => use(new CartPage(page)),
  ordersPage: async ({ page }, use) => use(new OrdersPage(page)),
  orderDetail: async ({ page }, use) => use(new OrderDetailPage(page)),
  dashboard: async ({ page }, use) => use(new DashboardPage(page)),
});

export { expect };
