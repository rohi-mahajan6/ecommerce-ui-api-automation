import { BasePage } from './BasePage';

export class ProductPage extends BasePage {
  readonly title = this.page.getByRole('heading', { level: 1 });
  readonly addToCart = this.page.getByRole('button', { name: /^(Add to Cart|Adding to Cart\.\.\.|Select a Variant)$/ });

  async goto(slug: string) {
    await this.open(`/product/${slug}`);
    await this.title.waitFor();
  }

  // Attribute buttons are labelled with the value, e.g. "Black", "Metal".
  async choose(...values: string[]) {
    for (const v of values) await this.page.getByRole('button', { name: v, exact: true }).click();
  }

  async stockText() {
    return this.page.getByText(/\d+ in stock|out of stock/i).first().innerText();
  }
}
