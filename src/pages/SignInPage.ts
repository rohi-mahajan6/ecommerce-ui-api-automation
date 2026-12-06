import { BasePage } from './BasePage';

export class SignInPage extends BasePage {
  readonly form = this.page.locator('form', { has: this.page.getByPlaceholder('Password') });
  readonly email = this.page.getByPlaceholder('Email');
  readonly password = this.page.getByPlaceholder('Password');
  readonly submit = this.page.getByRole('button', { name: 'Sign In', exact: true });

  async goto() {
    await this.open('/sign-in');
    await this.waitForHydration();
  }

  // The form is server-rendered with no method/action. Click it before React
  // has hydrated and the browser does a native GET submit instead, with the
  // password in the query string. Real users on slow phones can hit this, and
  // so does Playwright. React tags hydrated DOM nodes with __reactProps$...
  async waitForHydration() {
    await this.form.waitFor();
    await this.page.waitForFunction(() => {
      const f = document.querySelector('form input[placeholder="Password"]')?.closest('form');
      return !!f && Object.keys(f).some((k) => k.startsWith('__reactProps'));
    });
  }

  async signIn(email: string, password: string) {
    await this.email.fill(email);
    await this.password.fill(password);
    await this.submit.click();
  }
}
