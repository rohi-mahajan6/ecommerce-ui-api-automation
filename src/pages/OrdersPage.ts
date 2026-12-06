import { BasePage } from './BasePage';

export class OrdersPage extends BasePage {
  readonly heading = this.page.getByRole('heading', { name: 'Your Orders' });

  async goto() {
    await this.open('/orders');
    await this.heading.waitFor();
  }

  // Each order card has a "Track Order" link to /orders/<id>.
  card(orderId: string) {
    return this.page.locator('div', { has: this.page.locator(`a[href="/orders/${orderId}"]`) }).filter({ hasText: 'Order #' }).filter({ hasText: 'Total Amount' }).last();
  }
}

export class OrderDetailPage extends BasePage {
  async goto(orderId: string) {
    await this.open(`/orders/${orderId}`);
  }

  get body() {
    return this.page.locator('main');
  }
}
