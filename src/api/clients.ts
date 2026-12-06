import type { APIResponse } from '@playwright/test';
import { Resource, json } from './ApiClient';

export interface Variant {
  id: string;
  sku: string;
  price: number;
  stock: number;
  productId: string;
}

export interface Product {
  id: string;
  name: string;
  slug: string;
  variants: Variant[];
}

export interface CartItem {
  id: string;
  cartId: string;
  variantId: string;
  quantity: number;
  variant: Variant & { product: Product };
}

export interface Order {
  id: string;
  userId: string;
  amount: number;
  status: string;
  orderItems: { variantId: string; quantity: number; price: number }[];
  payment?: { id: string; amount: number; status: string; userId: string } | null;
  address?: { id: string; userId: string } | null;
}

export class AuthApi extends Resource {
  signOut() {
    return this.ctx.get('auth/sign-out');
  }
  refresh() {
    return this.ctx.post('auth/refresh-token');
  }
  me() {
    return this.ctx.get('users/me');
  }
}

export class ProductsApi extends Resource {
  list(params: Record<string, string | number> = {}) {
    return this.ctx.get('products', { params: { limit: 100, ...params } });
  }
  async all(): Promise<Product[]> {
    return (await json(await this.list())).products;
  }
  async variantBySku(sku: string): Promise<Variant & { product: Product }> {
    for (const p of await this.all()) {
      const v = p.variants.find((x) => x.sku === sku);
      if (v) return { ...v, product: p };
    }
    throw new Error(`No variant with sku ${sku}`);
  }
  create(data: unknown) {
    return this.ctx.post('products', { data });
  }
  update(id: string, data: unknown) {
    return this.ctx.put(`products/${id}`, { data });
  }
  delete(id: string) {
    return this.ctx.delete(`products/${id}`);
  }
}

export class CartApi extends Resource {
  get() {
    return this.ctx.get('cart');
  }
  async items(): Promise<CartItem[]> {
    return (await json(await this.get())).cart.cartItems;
  }
  add(variantId: string, quantity: unknown = 1, extra: Record<string, unknown> = {}) {
    return this.ctx.post('cart', { data: { variantId, quantity, ...extra } });
  }
  updateItem(itemId: string, quantity: unknown) {
    return this.ctx.put(`cart/item/${itemId}`, { data: { quantity } });
  }
  removeItem(itemId: string) {
    return this.ctx.delete(`cart/item/${itemId}`);
  }
  count() {
    return this.ctx.get('cart/count');
  }
}

export class CheckoutApi extends Resource {
  start(body?: unknown) {
    return this.ctx.post('checkout', body === undefined ? {} : { data: body });
  }
  async startOk(): Promise<string> {
    return (await json(await this.start())).sessionId;
  }
}

export class OrdersApi extends Resource {
  mine() {
    return this.ctx.get('orders/user');
  }
  get(orderId: string) {
    return this.ctx.get(`orders/${orderId}`);
  }
  async getOk(orderId: string): Promise<Order> {
    return (await json(await this.get(orderId))).order;
  }
  all() {
    return this.ctx.get('orders');
  }
}

export class PaymentsApi extends Resource {
  mine() {
    return this.ctx.get('payments');
  }
  get(id: string) {
    return this.ctx.get(`payments/${id}`);
  }
  delete(id: string) {
    return this.ctx.delete(`payments/${id}`);
  }
}

export class AddressesApi extends Resource {
  get(id: string) {
    return this.ctx.get(`addresses/${id}`);
  }
  delete(id: string) {
    return this.ctx.delete(`addresses/${id}`);
  }
}

export class UsersApi extends Resource {
  list() {
    return this.ctx.get('users');
  }
  byId(id: string) {
    return this.ctx.get(`users/${id}`);
  }
  byEmail(email: string) {
    return this.ctx.get(`users/email/${encodeURIComponent(email)}`);
  }
  update(id: string, data: unknown) {
    return this.ctx.put(`users/${id}`, { data });
  }
  delete(id: string) {
    return this.ctx.delete(`users/${id}`);
  }
  createAdmin(data: unknown) {
    return this.ctx.post('users/admin', { data });
  }
}

export class ChatApi extends Resource {
  create() {
    return this.ctx.post('chat');
  }
  all() {
    return this.ctx.get('chat');
  }
  mine() {
    return this.ctx.get('chat/user');
  }
  get(id: string) {
    return this.ctx.get(`chat/${id}`);
  }
  send(chatId: string, content: string) {
    // The controller reads chatId from the body, not the URL.
    return this.ctx.post(`chat/${chatId}/message`, { data: { chatId, content } });
  }
  setStatus(chatId: string, status: 'OPEN' | 'RESOLVED') {
    return this.ctx.patch(`chat/${chatId}/status`, { data: { status } });
  }
}

export class AdminApi extends Resource {
  transactions() {
    return this.ctx.get('transactions');
  }
  logs() {
    return this.ctx.get('logs');
  }
  clearLogs() {
    return this.ctx.delete('logs');
  }
  analyticsExport() {
    return this.ctx.get('analytics/export', { params: { type: 'users', format: 'csv', timePeriod: 'allTime' } });
  }
  report() {
    return this.ctx.get('reports/generate', { params: { type: 'sales', format: 'csv', timePeriod: 'allTime' } });
  }
}

export class GraphqlApi extends Resource {
  query(query: string, variables: Record<string, unknown> = {}): Promise<APIResponse> {
    return this.ctx.post('graphql', { data: { query, variables } });
  }
}

export function clientsFor(session: ConstructorParameters<typeof AuthApi>[0]) {
  return {
    session,
    auth: new AuthApi(session),
    products: new ProductsApi(session),
    cart: new CartApi(session),
    checkout: new CheckoutApi(session),
    orders: new OrdersApi(session),
    payments: new PaymentsApi(session),
    addresses: new AddressesApi(session),
    users: new UsersApi(session),
    chat: new ChatApi(session),
    admin: new AdminApi(session),
    graphql: new GraphqlApi(session),
  };
}

export type Api = ReturnType<typeof clientsFor>;
