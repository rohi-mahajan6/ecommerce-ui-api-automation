import { expect } from '@playwright/test';
import { BasePage } from './BasePage';

export class DashboardPage extends BasePage {
  readonly overviewHeading = this.page.getByText('Dashboard Overview');
  readonly totalRevenue = this.page.getByText('Total Revenue');
  // The app shows this splash while its auth check runs.
  readonly authSplash = this.page.getByText("We're getting everything ready for you");

  async goto(path = '/dashboard') {
    await this.open(path);
  }

  // Under parallel load the Next dev server can take a while to compile the
  // dashboard chunks and the auth check sits behind that. Locally on a quiet
  // machine it's ~4s; with 4 workers it has taken 20s+. Give it a real budget
  // instead of failing on dev-server warm-up.
  async waitUntilReady(timeout = 45_000) {
    await expect(this.page.getByText(/Search Dashboard/)).toBeVisible({ timeout });
    await expect(this.authSplash).toHaveCount(0, { timeout });
  }
}
