// A tiny stand-in for the bits of the Stripe API this shop uses:
//   POST /v1/checkout/sessions      (checkout.service.ts)
//   GET  /v1/checkout/sessions/:id  (webhook.service.ts)
// plus a plain-HTTP control API on :12111 that tests use to look at sessions
// and to fire a signed checkout.session.completed webhook at the shop.
//
// No dependencies on purpose. It has to start fast and never need updating.

const https = require('node:https');
const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');

const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || 'whsec_qa_local_only';
const WEBHOOK_URL = process.env.WEBHOOK_URL || 'http://server:5000/api/v1/webhook';

const sessions = new Map();

// Stripe's SDK sends nested form fields like line_items[0][price_data][unit_amount]=999.
function parseStripeForm(body) {
  const out = {};
  for (const [rawKey, value] of new URLSearchParams(body)) {
    const parts = rawKey.replace(/\]/g, '').split('[');
    let node = out;
    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      const nextIsIndex = !last && /^\d+$/.test(parts[i + 1]);
      if (last) node[part] = value;
      else node = node[part] ??= nextIsIndex ? [] : {};
    });
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
  });
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function createSession(params) {
  const id = `cs_test_${crypto.randomBytes(12).toString('hex')}`;
  const lineItems = (params.line_items || []).map((li, i) => {
    const unit = Number(li.price_data.unit_amount);
    const qty = Number(li.quantity);
    return {
      id: `li_${i}`,
      object: 'item',
      description: li.price_data.product_data?.name,
      quantity: qty,
      amount_total: unit * qty,
      price: { unit_amount: unit, currency: li.price_data.currency },
      metadata: li.price_data.product_data?.metadata || {},
    };
  });
  const session = {
    id,
    object: 'checkout.session',
    mode: params.mode,
    url: `https://checkout.stripe.com/c/pay/${id}`,
    status: 'open',
    payment_status: 'unpaid',
    currency: 'usd',
    amount_total: lineItems.reduce((s, li) => s + li.amount_total, 0),
    metadata: params.metadata || {},
    payment_method_types: params.payment_method_types || ['card'],
    success_url: params.success_url,
    cancel_url: params.cancel_url,
    customer_details: {
      email: 'qa@example.com',
      address: { line1: '1 Test Street', city: 'Testville', state: 'CA', country: 'US', postal_code: '94000' },
    },
    line_items: { object: 'list', data: lineItems },
    created: Math.floor(Date.now() / 1000),
  };
  sessions.set(id, session);
  return session;
}

function sign(payload, secret, ts = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex');
  return `t=${ts},v1=${sig}`;
}

async function postWebhook(payload, signature) {
  const headers = { 'content-type': 'application/json' };
  if (signature) headers['stripe-signature'] = signature;
  const r = await fetch(WEBHOOK_URL, { method: 'POST', headers, body: payload });
  const text = await r.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
}

// ---- fake api.stripe.com (TLS) ----
const stripeApi = async (req, res) => {
  const url = new URL(req.url, 'https://api.stripe.com');
  if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
    const params = parseStripeForm(await readBody(req));
    return send(res, 200, createSession(params));
  }
  const m = url.pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)$/);
  if (req.method === 'GET' && m) {
    const s = sessions.get(m[1]);
    if (!s) return send(res, 404, { error: { type: 'invalid_request_error', message: `No such checkout.session: '${m[1]}'` } });
    return send(res, 200, s);
  }
  send(res, 404, { error: { type: 'invalid_request_error', message: `Unrecognized request URL (${req.method}: ${url.pathname})` } });
};

// ---- control API for tests (plain HTTP) ----
const control = async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (p === '/__health') return send(res, 200, { ok: true });

  if (req.method === 'GET' && p === '/__sessions') {
    let list = [...sessions.values()];
    const userId = url.searchParams.get('userId');
    if (userId) list = list.filter((s) => s.metadata.userId === userId);
    return send(res, 200, list.sort((a, b) => b.created - a.created));
  }

  if (req.method === 'DELETE' && p === '/__sessions') {
    sessions.clear();
    return send(res, 200, { ok: true });
  }

  // Simulates the customer paying. Options let a test misbehave on purpose:
  //   amountTotal   pretend Stripe charged a different amount
  //   signature     'none' | 'bad' | 'valid' (default)
  //   timestamp     unix seconds to sign with (for replay-window tests)
  const done = p.match(/^\/__sessions\/([^/]+)\/complete$/);
  if (req.method === 'POST' && done) {
    const s = sessions.get(done[1]);
    if (!s) return send(res, 404, { error: 'unknown session' });
    const opts = JSON.parse((await readBody(req)) || '{}');
    if (opts.amountTotal != null) s.amount_total = opts.amountTotal;
    s.status = 'complete';
    s.payment_status = 'paid';
    const event = {
      id: `evt_${crypto.randomBytes(10).toString('hex')}`,
      object: 'event',
      type: 'checkout.session.completed',
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: s.id, object: 'checkout.session', metadata: s.metadata, amount_total: s.amount_total } },
    };
    const payload = JSON.stringify(event);
    const mode = opts.signature || 'valid';
    const signature =
      mode === 'none' ? null
      : mode === 'bad' ? sign(payload, 'whsec_wrong_secret', opts.timestamp)
      : sign(payload, WEBHOOK_SECRET, opts.timestamp);
    return send(res, 200, { session: s, webhook: await postWebhook(payload, signature) });
  }

  send(res, 404, { error: 'not found' });
};

https
  .createServer({ key: fs.readFileSync('/certs/stripe.key'), cert: fs.readFileSync('/certs/stripe.crt') }, stripeApi)
  .listen(443, () => console.log('fake stripe api on :443'));
http.createServer(control).listen(12111, () => console.log('fake stripe control on :12111'));
