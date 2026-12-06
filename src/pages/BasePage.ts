import type { Page } from '@playwright/test';

export abstract class BasePage {
  constructor(readonly page: Page) {}

  // Next.js dev mode keeps an HMR socket open and Stripe.js holds a
  // connection, so 'networkidle' never comes. Wait for DOM, then for whatever
  // element the page object says means "ready".
  protected async open(path: string) {
    await this.page.goto(path, { waitUntil: 'domcontentloaded' });
  }
}
