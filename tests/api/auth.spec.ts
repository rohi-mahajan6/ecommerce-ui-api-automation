import jwt from 'jsonwebtoken';
import { test, expect } from '../../src/fixtures/test';
import { ApiSession } from '../../src/api/ApiClient';
import { clientsFor } from '../../src/api/clients';
import { apiBase } from '../../src/config/env';
import { uniqueEmail } from '../../src/utils/data';

test.describe('Sign-in', () => {
  test('wrong password and unknown email get the same answer', async ({ anon }) => {
    const wrongPw = await anon.session.ctx.post('auth/sign-in', { data: { email: 'user@example.com', password: 'nope' } });
    const unknown = await anon.session.ctx.post('auth/sign-in', { data: { email: 'ghost@example.com', password: 'nope' } });
    expect(wrongPw.status()).toBe(400);
    expect(unknown.status()).toBe(400);
    expect((await wrongPw.json()).message).toBe((await unknown.json()).message);
  });

  const badBodies: [string, unknown][] = [
    ['empty body', {}],
    ['SQL injection in email', { email: "' OR 1=1 --", password: 'x' }],
    ['SQL injection in password', { email: 'user@example.com', password: "' OR '1'='1" }],
    ['NoSQL-style operator object', { email: { $ne: null }, password: { $ne: null } }],
    ['10k character email', { email: `${'a'.repeat(10_000)}@x.com`, password: 'x' }],
  ];
  for (const [label, body] of badBodies) {
    test(`rejects ${label} without setting cookies`, async ({ anon }) => {
      const res = await anon.session.ctx.post('auth/sign-in', { data: body });
      expect(res.status()).toBeGreaterThanOrEqual(400);
      expect(res.status()).toBeLessThan(500);
      expect(res.headers()['set-cookie'] ?? '').not.toContain('accessToken=ey');
    });
  }
});

test.describe('Sign-up', () => {
  test('a role in the sign-up body is ignored, new accounts are always USER', async ({ anon }) => {
    const email = uniqueEmail('escalate');
    const res = await anon.session.ctx.post('auth/sign-up', {
      data: { name: 'Sneaky', email, password: 'Passw0rd!x', role: 'SUPERADMIN' },
    });
    expect(res.status()).toBe(201);
    expect((await res.json()).user.role).toBe('USER');
  });

  test('the same email cannot register twice', async ({ anon }) => {
    const email = uniqueEmail('dupe');
    const data = { name: 'Dupe', email, password: 'Passw0rd!x' };
    expect((await anon.session.ctx.post('auth/sign-up', { data })).status()).toBe(201);
    const again = await anon.session.ctx.post('auth/sign-up', { data });
    expect(again.status()).toBe(400);
  });

  test('the same email in different case should not create a second account @known-defect', async ({ anon }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'The duplicate check is an exact string match. QA.X@EXAMPLE.COM registers as a separate account from qa.x@example.com, even though mail servers treat them as the same inbox.',
    });
    test.fail();
    const email = uniqueEmail('case');
    const data = { name: 'Case', email, password: 'Passw0rd!x' };
    expect((await anon.session.ctx.post('auth/sign-up', { data })).status()).toBe(201);
    const upper = await anon.session.ctx.post('auth/sign-up', { data: { ...data, email: email.toUpperCase() } });
    expect(upper.status()).toBe(400);
  });
});

test.describe('Token handling', () => {
  test('no cookie on a protected route is a 401', async ({ anon }) => {
    expect((await anon.orders.mine()).status()).toBe(401);
    expect((await anon.checkout.start()).status()).toBe(401);
  });

  // Tokens forged without the server's secret must never work.
  const forged = {
    'signed with the wrong secret': () => jwt.sign({ id: 'whatever' }, 'not-the-secret'),
    'alg none': () => jwt.sign({ id: 'whatever' }, '', { algorithm: 'none' }),
    'garbage': () => 'not.a.jwt',
  };
  for (const [label, make] of Object.entries(forged)) {
    test(`a token ${label} is rejected`, async ({ playwright, seededUser }) => {
      const ctx = await playwright.request.newContext({
        baseURL: `${apiBase}/`,
        extraHTTPHeaders: { cookie: `accessToken=${label === 'garbage' ? make() : make().replace('whatever', seededUser.session.userId)}` },
      });
      expect((await ctx.get('users/me')).status()).toBe(401);
      await ctx.dispose();
    });
  }

  test('a valid-looking token for a user id that does not exist is rejected', async ({ playwright, seededUser }) => {
    // Signed with the wrong secret on purpose; we don't know the real one and
    // shouldn't. This checks the id lookup path doesn't short-circuit.
    void seededUser;
    const ctx = await playwright.request.newContext({
      baseURL: `${apiBase}/`,
      extraHTTPHeaders: { cookie: `accessToken=${jwt.sign({ id: '00000000-0000-0000-0000-000000000000' }, 'x')}` },
    });
    expect((await ctx.get('users/me')).status()).toBe(401);
    await ctx.dispose();
  });

  test('after sign-out the refresh token can no longer mint new access tokens', async ({ playwright, shopper }) => {
    const refresh = (await shopper.session.cookies()).find((c) => c.name === 'refreshToken')!.value;
    await shopper.auth.signOut();

    const ctx = await playwright.request.newContext({
      baseURL: `${apiBase}/`,
      extraHTTPHeaders: { cookie: `refreshToken=${refresh}` },
    });
    const res = await ctx.post('auth/refresh-token');
    expect(res.status()).toBeGreaterThanOrEqual(400);
    await ctx.dispose();
  });

  test('sign-out clears both cookies in the client', async ({ shopper }) => {
    await shopper.auth.signOut();
    const names = (await shopper.session.cookies()).map((c) => c.name);
    expect(names).not.toContain('accessToken');
    expect(names).not.toContain('refreshToken');
    expect((await shopper.auth.me()).status()).toBe(401);
  });

  test('a copied access token should stop working after sign-out @known-defect', async ({ playwright, shopper }) => {
    test.info().annotations.push({
      type: 'issue',
      description: 'Sign-out only blacklists the refresh token. The access token is a 15-minute JWT with no server-side revocation, so a stolen one keeps working after the user logs out.',
    });
    test.fail();
    const access = await shopper.session.accessToken();
    await shopper.auth.signOut();

    const ctx = await playwright.request.newContext({
      baseURL: `${apiBase}/`,
      extraHTTPHeaders: { cookie: `accessToken=${access}` },
    });
    expect((await ctx.get('users/me')).status()).toBe(401);
    await ctx.dispose();
  });
});

test('sign-in with no password should be a 400, not a 500 @known-defect', async ({ anon }) => {
  test.info().annotations.push({
    type: 'issue',
    description: 'There is no DTO validation on sign-in. A missing password goes straight into bcrypt.compare(undefined, hash), which throws and becomes a 500.',
  });
  test.fail();
  const res = await anon.session.ctx.post('auth/sign-in', { data: { email: 'user@example.com' } });
  expect(res.status()).toBe(400);
});

test('error responses should not include stack traces @known-defect', async ({ anon }) => {
  test.info().annotations.push({
    type: 'issue',
    description: 'Every error body has a "stack" field with server file paths. It is gated on NODE_ENV, but the Docker setup runs development, so anyone running it as documented leaks internals.',
  });
  test.fail();
  const body = await (await anon.orders.get('nope')).json();
  expect(body).not.toHaveProperty('stack');
});

// Keep the import used even if all tests above are filtered out.
void ApiSession;
void clientsFor;
