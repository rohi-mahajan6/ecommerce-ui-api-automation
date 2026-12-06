import { BasePage } from './BasePage';

export class SignInPage extends BasePage {
  readonly email = this.page.getByPlaceholder('Email');
  readonly password = this.page.getByPlaceholder('Password');
  readonly submit = this.page.getByRole('button', { name: 'Sign In', exact: true });

  async goto() {
    await this.open('/sign-in');
    await this.email.waitFor();
  }

  async signIn(email: string, password: string) {
    await this.email.fill(email);
    await this.password.fill(password);
    await this.submit.click();
  }
}
