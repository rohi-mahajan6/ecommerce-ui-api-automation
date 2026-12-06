import type { Locator } from '@playwright/test';
import { BasePage } from './BasePage';

export class CartPage extends BasePage {
  readonly heading = this.page.getByRole('heading', { name: 'Your Cart' });
  readonly empty = this.page.getByText('Your cart is empty');
  readonly summary = this.page.locator('div', { has: this.page.getByRole('heading', { name: 'Order Summary' }) }).last();
  readonly checkoutButton = this.page.getByRole('button', { name: /Proceed to Checkout|Processing\.\.\./ });
  readonly signInToCheckout = this.page.getByRole('link', { name: 'Sign in to Checkout' });

  // No test ids in the app. A cart row is the card that has the remove
  // button and a variant name paragraph.
  readonly rows = this.page.locator('main div.space-y-4 > div');

  async goto() {
    await this.open('/cart');
    await this.heading.waitFor();
    // Skeleton loader shows first; wait until either items or empty text.
    await this.rows.first().or(this.empty).waitFor();
  }

  row(productName: string): Locator {
    return this.rows.filter({ hasText: productName });
  }

  async summaryValue(label: 'Subtotal' | 'Total' | 'Total Items' | RegExp): Promise<string> {
    const text = await this.summary.innerText();
    // Anchor on a money/number value so "Total" doesn't match "Total Items".
    const re = label instanceof RegExp ? label : new RegExp(`^${label}\\s+(\\$?[\\d,.]+)\\s*$`, 'm');
    const m = text.match(re);
    if (!m) throw new Error(`"${label}" not found in summary:\n${text}`);
    return m[1].trim();
  }

  async money(label: 'Subtotal' | 'Total'): Promise<number> {
    return Number((await this.summaryValue(label)).replace(/[^0-9.]/g, ''));
  }

  async shipping(): Promise<number> {
    return Number((await this.summaryValue(/^Shipping \(\d+%\)\s+(.+)$/m)).replace(/[^0-9.]/g, ''));
  }

  async remove(productName: string) {
    await this.row(productName).getByRole('button').last().click();
  }
}
