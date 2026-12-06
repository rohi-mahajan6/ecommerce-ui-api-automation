import { test, expect } from '../../src/fixtures/test';

test.describe('Dashboard access', () => {
  test('admin can open the dashboard and inventory @smoke', async ({ admin, useSessionInBrowser, dashboard, page }) => {
    await useSessionInBrowser(admin);
    await dashboard.goto('/dashboard/inventory');
    await expect(page.getByText('Inventory Dashboard')).toBeVisible({ timeout: 20_000 });
  });

  test('inventory page shows the same stock as the database', async ({ admin, useSessionInBrowser, dashboard, page, db }) => {
    await useSessionInBrowser(admin);
    await dashboard.goto('/dashboard/inventory');
    // The table pages at 16 rows and the order can shift as orders come in,
    // so compare whatever is on the first page rather than one fixed SKU.
    const rows = page.getByRole('row').filter({ has: page.getByRole('cell') });
    // A single placeholder row shows while data loads; wait for the real ones.
    await expect.poll(() => rows.count(), { timeout: 20_000 }).toBeGreaterThan(5);
    const onScreen = await rows.evaluateAll((trs) =>
      trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent?.trim() ?? '')),
    );
    expect(onScreen.length).toBeGreaterThan(5);
    // Columns: (checkbox?) Product, SKU, Attributes, Stock, ... Find the SKU
    // column by shape rather than position.
    for (const cells of onScreen.slice(0, 8)) {
      const skuIdx = cells.findIndex((c) => /^[A-Z0-9]+(-[A-Z0-9]+)+$/.test(c));
      expect(skuIdx, `no SKU cell in ${cells.join(' | ')}`).toBeGreaterThan(-1);
      const dbRow = await db.variant(cells[skuIdx]);
      expect(Number(cells[skuIdx + 2]), cells[skuIdx]).toBe(dbRow.stock);
    }
  });

  test('a customer should not see the admin dashboard @known-defect', async ({ shopper, useSessionInBrowser, dashboard, page }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'A USER can open /dashboard and sees store-wide revenue, sales and user counts. The data comes from the unauthenticated GraphQL endpoint, so hiding the page would not be enough on its own.',
    });
    test.fail();
    await useSessionInBrowser(shopper);
    await dashboard.goto();
    // Give the page every chance to load (or redirect) before deciding.
    await dashboard.totalRevenue.waitFor({ timeout: 30_000 }).catch(() => undefined);
    void page;
    await expect(dashboard.totalRevenue).toHaveCount(0);
  });
});

test.describe('Live support chat in the admin UI', () => {
  test('a customer message shows up in the admin chat window without a reload', async ({
    shopper, admin, useSessionInBrowser, page,
  }) => {
    const chat = (await (await shopper.chat.create()).json()).chat;
    await shopper.chat.send(chat.id, 'opening message');

    await useSessionInBrowser(admin);
    await page.goto('/dashboard/chats', { waitUntil: 'domcontentloaded' });
    // The inbox lists chats as "Chat #<first 8 chars of id>".
    await page.getByText(`Chat #${chat.id.slice(0, 8)}`).click({ timeout: 20_000 });
    await expect(page.getByText('opening message')).toBeVisible();

    const live = `live ${Date.now()}`;
    await shopper.chat.send(chat.id, live);
    await expect(page.getByText(live)).toBeVisible();
  });
});
