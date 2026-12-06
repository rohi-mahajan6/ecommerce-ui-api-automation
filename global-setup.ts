import { execSync } from 'node:child_process';
import path from 'node:path';
import { env } from './src/config/env';

async function up(url: string) {
  try {
    return (await fetch(url)).status < 500;
  } catch {
    return false;
  }
}

export default async function globalSetup() {
  for (const [name, url] of [
    ['API', `${env.apiUrl}/health`],
    ['fake Stripe', `${env.stripeControlUrl}/__health`],
    ['storefront', env.webUrl],
  ]) {
    if (!(await up(url))) {
      throw new Error(`${name} is not reachable at ${url}. Start the stack first: npm run stack:up`);
    }
  }

  // Fresh seed per run, so every run starts from the same stock levels and
  // nothing left over from the last run can make a test pass by accident.
  if (!process.env.SKIP_RESEED) {
    execSync(`node "${path.join(__dirname, 'scripts', 'stack.mjs')}" reseed`, { stdio: 'inherit' });
  }

  // Next.js dev compiles each route on first hit, which can take 10+
  // seconds. Do it here so the first test on each page doesn't eat it.
  const warm = ['/', '/shop', '/sign-in', '/cart', '/orders', '/profile', '/dashboard', '/dashboard/inventory', '/support', '/dashboard/chats', '/product/cotton-t-shirt'];
  await Promise.all(warm.map((p) => fetch(env.webUrl + p).catch(() => undefined)));
}
