#!/usr/bin/env node
// Brings the shop up with the QA override layered on top.
//
//   node scripts/stack.mjs up      build + start everything, migrate, seed
//   node scripts/stack.mjs reseed  wipe and reseed the database
//   node scripts/stack.mjs down    stop (keeps the db volume)
//   node scripts/stack.mjs nuke    stop and delete volumes
//
// ECOMMERCE_APP_DIR overrides where the app checkout is (default ../ecommerce-app).

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const qaRoot = path.resolve(here, '..');
const appDir = path.resolve(process.env.ECOMMERCE_APP_DIR ?? path.join(qaRoot, '..', 'ecommerce-app'));
const appSrc = path.join(appDir, 'src');
const infra = path.join(qaRoot, 'infra');

const compose = [
  'docker compose',
  `-f "${path.join(appSrc, 'docker-compose.yml')}"`,
  `-f "${path.join(infra, 'docker-compose.qa.yml')}"`,
  `--project-directory "${appSrc}"`,
].join(' ');

const run = (cmd) => execSync(cmd, { stdio: 'inherit', env: { ...process.env, QA_INFRA: infra.split(path.sep).join('/') } });

async function waitFor(url, label, timeoutMs = 300_000) {
  const start = Date.now();
  process.stdout.write(`waiting for ${label}`);
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.status < 500) {
        console.log(' ok');
        return;
      }
    } catch {
      // not up yet
    }
    process.stdout.write('.');
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${label} did not come up at ${url}`);
}

// The app needs three env files. If they're missing, copy in the local-only
// ones from infra/env so a fresh clone works with one command.
function ensureEnvFiles() {
  const files = [
    ['root.env', path.join(appSrc, '.env')],
    ['server.env', path.join(appSrc, 'server', '.env')],
    ['client.env.local', path.join(appSrc, 'client', '.env.local')],
  ];
  for (const [src, dest] of files) {
    if (!fs.existsSync(dest)) {
      fs.copyFileSync(path.join(infra, 'env', src), dest);
      console.log(`wrote ${dest}`);
    }
  }
}

const cmd = process.argv[2] ?? 'up';

if (cmd === 'up') {
  ensureEnvFiles();
  run(`${compose} up -d --build`);
  await waitFor('http://localhost:5000/health', 'API');
  run(`${compose} exec -T server npx prisma migrate deploy`);
  run(`${compose} exec -T server npm run seed`);
  await waitFor('http://localhost:12111/__health', 'fake Stripe');
  await waitFor('http://localhost:3000/', 'storefront');
} else if (cmd === 'reseed') {
  run(`${compose} exec -T server npm run seed`);
} else if (cmd === 'down') {
  run(`${compose} down`);
} else if (cmd === 'nuke') {
  run(`${compose} down -v`);
} else if (cmd === 'logs') {
  run(`${compose} logs --tail 200 ${process.argv[3] ?? 'server'}`);
} else {
  console.error(`unknown command: ${cmd}`);
  process.exit(1);
}
