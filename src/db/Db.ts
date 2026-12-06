import { Pool } from 'pg';
import { env } from '../config/env';

// Direct Postgres access. Used to check what the API says against what's
// actually stored, and to set up state the API has no endpoint for (like
// "this variant has exactly 1 left").
export class Db {
  private pool = new Pool({ connectionString: env.databaseUrl, max: 4 });

  async query<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pool.query(sql, params)).rows as T[];
  }

  async one<T = any>(sql: string, params: unknown[] = []): Promise<T> {
    const rows = await this.query<T>(sql, params);
    if (rows.length !== 1) throw new Error(`expected 1 row, got ${rows.length}: ${sql}`);
    return rows[0];
  }

  variant(sku: string) {
    return this.one<{ id: string; sku: string; price: number; stock: number }>(
      'select id, sku, price, stock from "ProductVariant" where sku = $1',
      [sku],
    );
  }

  setStock(sku: string, stock: number) {
    return this.query('update "ProductVariant" set stock = $2 where sku = $1', [sku, stock]);
  }

  setPrice(sku: string, price: number) {
    return this.query('update "ProductVariant" set price = $2 where sku = $1', [sku, price]);
  }

  order(id: string) {
    return this.one<{ id: string; userId: string; amount: number; status: string }>(
      'select id, "userId", amount, status from "Order" where id = $1',
      [id],
    );
  }

  orderCount(id: string) {
    return this.one<{ n: string }>('select count(*) as n from "Order" where id = $1', [id]).then((r) => Number(r.n));
  }

  ordersForUser(userId: string) {
    return this.query<{ id: string; amount: number }>('select id, amount from "Order" where "userId" = $1', [userId]);
  }

  orderItems(orderId: string) {
    return this.query<{ variantId: string; quantity: number; price: number }>(
      'select "variantId", quantity, price from "OrderItem" where "orderId" = $1',
      [orderId],
    );
  }

  paymentForOrder(orderId: string) {
    return this.one<{ id: string; amount: number; status: string; userId: string }>(
      'select id, amount, status, "userId" from "Payment" where "orderId" = $1',
      [orderId],
    );
  }

  addressForOrder(orderId: string) {
    return this.one<{ id: string; userId: string }>('select id, "userId" from "Address" where "orderId" = $1', [orderId]);
  }

  async paymentExists(id: string) {
    return (await this.query('select 1 from "Payment" where id = $1', [id])).length === 1;
  }

  async addressExists(id: string) {
    return (await this.query('select 1 from "Address" where id = $1', [id])).length === 1;
  }

  cartStatus(cartId: string) {
    return this.one<{ status: string }>('select status from "Cart" where id = $1', [cartId]).then((r) => r.status);
  }

  async close() {
    await this.pool.end();
  }
}
