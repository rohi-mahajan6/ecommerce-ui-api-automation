import { expect } from '@playwright/test';
import type { Api, Order } from './api/clients';
import type { FakeStripe } from './stripe/FakeStripe';

// Cart -> checkout -> Stripe pays -> webhook -> order. Returns the order as
// the API reports it. Used by any test that needs "an existing order".
export async function placeOrder(
  api: Api,
  stripe: FakeStripe,
  lines: { variantId: string; quantity: number }[],
): Promise<Order> {
  for (const l of lines) {
    const r = await api.cart.add(l.variantId, l.quantity);
    expect(r.status(), await r.text()).toBe(200);
  }
  const sessionId = await api.checkout.startOk();
  const { webhook } = await stripe.pay(sessionId);
  expect(webhook.status, JSON.stringify(webhook.body)).toBe(200);
  return api.orders.getOk(sessionId);
}
