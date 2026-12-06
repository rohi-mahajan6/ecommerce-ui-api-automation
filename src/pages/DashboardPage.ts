import { BasePage } from './BasePage';

export class DashboardPage extends BasePage {
  readonly overviewHeading = this.page.getByText('Dashboard Overview');
  readonly totalRevenue = this.page.getByText('Total Revenue');

  async goto(path = '/dashboard') {
    await this.open(path);
  }
}
