import type { Page } from '@playwright/test';

export class Header {
  readonly cartLink;
  readonly userMenu;
  readonly signInLink;

  constructor(page: Page) {
    const nav = page.getByRole('navigation').first();
    this.cartLink = nav.getByRole('link', { name: 'Shopping cart' });
    this.userMenu = nav.getByRole('button', { name: 'User menu' });
    this.signInLink = nav.getByRole('link', { name: 'Sign in' });
  }
}
