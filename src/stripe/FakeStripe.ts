import { env } from '../config/env';

export interface FakeSession {
  id: string;
  amount_total: number;
  status: string;
  metadata: { userId: string; cartId: string };
  line_items: { data: { description: string; quantity: number; amount_total: number; price: { unit_amount: number } }[] };
}

export interface CompleteOptions {
  amountTotal?: number; // cents; pretend Stripe charged this instead
  signature?: 'valid' | 'bad' | 'none';
  timestamp?: number;
}

// Client for the fake Stripe's control API (see infra/fake-stripe).
export class FakeStripe {
  constructor(private readonly base = env.stripeControlUrl) {}

  async session(id: string): Promise<FakeSession> {
    const all = await this.sessions();
    const s = all.find((x) => x.id === id);
    if (!s) throw new Error(`fake Stripe has no session ${id}`);
    return s;
  }

  async sessions(userId?: string): Promise<FakeSession[]> {
    const url = new URL('/__sessions', this.base);
    if (userId) url.searchParams.set('userId', userId);
    return (await fetch(url)).json();
  }

  // Simulates the customer paying on Stripe's page. Returns what the shop's
  // webhook endpoint answered.
  async pay(sessionId: string, opts: CompleteOptions = {}) {
    const res = await fetch(new URL(`/__sessions/${sessionId}/complete`, this.base), {
      method: 'POST',
      body: JSON.stringify(opts),
    });
    if (!res.ok) throw new Error(`fake Stripe complete failed: ${res.status} ${await res.text()}`);
    return (await res.json()) as { session: FakeSession; webhook: { status: number; body: any } };
  }
}
