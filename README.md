# ecommerce-qa

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/banner-dark.svg">
  <img src="docs/readme/banner-light.svg" alt="ecommerce-qa. API, UI, database and Socket.IO tests for an open-source e-commerce platform." width="100%">
</picture>

[![CI](https://img.shields.io/github/actions/workflow/status/rohi-mahajan6/ecommerce-ui-api-automation/e2e.yml?branch=main&label=CI)](https://github.com/rohi-mahajan6/ecommerce-ui-api-automation/actions/workflows/e2e.yml)
[![Top language](https://img.shields.io/github/languages/top/rohi-mahajan6/ecommerce-ui-api-automation)](https://github.com/rohi-mahajan6/ecommerce-ui-api-automation)
[![Playwright](https://img.shields.io/badge/Playwright-2EAD33?logo=playwright&logoColor=white)](https://playwright.dev)
[![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)](https://www.docker.com)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Socket.IO](https://img.shields.io/badge/Socket.IO-010101?logo=socketdotio&logoColor=white)](https://socket.io)
[![License: MIT](https://img.shields.io/github/license/rohi-mahajan6/ecommerce-ui-api-automation)](LICENSE)

![One headed Playwright run of the sign-in smoke test](docs/readme/demo.gif)

One headed run of the UI test "customer signs in through the form and lands on the home page @smoke", recorded with docs/readme/demo.config.ts at 300 ms per action.

API, UI, database and Socket.IO tests for an [open-source e-commerce platform](https://github.com/body-emad1223/ecommerce-platform) (Next.js storefront, Express + Prisma API, PostgreSQL, Redis, Socket.IO, Stripe). The app lives in its own repo and isn't modified. This repo only holds the tests and the bits of infrastructure needed to run them.

125 tests. 92 pass, and 33 are marked `test.fail()` because each pins down a real defect in the app (security holes mostly). When one of those bugs gets fixed, its test "unexpectedly passes", the run goes red, and someone removes the marker so it becomes a normal regression test.

## Contents

- [Architecture](#architecture)
- [Quick start](#quick-start)
- [Running it](#running-it)
- [The fake Stripe](#the-fake-stripe)
- [Layout](#layout)
- [What's covered](#whats-covered)
- [Bugs found](#bugs-found)
- [Decisions worth explaining](#decisions-worth-explaining)
- [CI](#ci)

## Architecture

Built from the services this README and `src/config/env.ts` name.

```mermaid
flowchart LR
  subgraph Tests[This repo]
    UI[Playwright ui project]
    API[Playwright api project]
  end
  subgraph Stack[App stack in Docker Compose]
    WEB[Next.js storefront :3000]
    SRV[Express + Prisma API :5000]
    DB[(PostgreSQL)]
    RD[(Redis)]
    FS[Fake Stripe as api.stripe.com]
  end
  UI --> WEB
  WEB --> SRV
  API -->|HTTP and Socket.IO| SRV
  API -->|pg| DB
  API -->|control API :12111| FS
  SRV --> DB
  SRV --> RD
  SRV -->|checkout session| FS
  FS -->|signed webhook| SRV
```

## Quick start

The commands from [Running it](#running-it), one at a time, with the output I got on a local run.

1. Install the test dependencies.

   ```bash
   npm install
   ```

   Prints a line like `added ... packages, and audited ... packages`.

2. Install the browser for the UI tests.

   ```bash
   npx playwright install chromium
   ```

   Prints nothing when Chromium is already installed.

3. Start the app stack with the fake Stripe, then migrate and seed.

   ```bash
   npm run stack:up
   ```

   Ends with `waiting for fake Stripe ok` and `waiting for storefront ok`. It took about 7 minutes here.

4. Run the API and UI projects.

   ```bash
   npm test
   ```

   Ends with `125 passed`.

5. Stop the stack.

   ```bash
   npm run stack:down
   ```

## Running it

Docker Desktop and Node 20+. Both repos side by side:

```
C:\dev\ecommerce-app   <- git clone https://github.com/body-emad1223/ecommerce-platform ecommerce-app
C:\dev\ecommerce-qa    <- this repo
```

```bash
cd ecommerce-qa
npm install
npx playwright install chromium

npm run stack:up      # app compose + fake Stripe, migrate, seed (first build takes a while)
npm test              # reseeds the DB, then runs api + ui projects
npm run test:api      # API/DB/socket tests only, ~20s
npm run test:ui       # browser tests only
npm run stack:down
```

> [!NOTE]
> `stack:up` writes the app's three env files from `infra/env/` if they don't exist yet. They are local-only placeholder values.

Set `SKIP_RESEED=1` to skip the reseed at the start of a run (handy while writing tests). `ECOMMERCE_APP_DIR` points at a different app checkout.

![Playwright HTML report after a full local run](docs/readme/playwright-report.png)

Playwright HTML report after a full local `npm test` run on 2026-12-19.

![Product page for the seeded Samsung Galaxy S24](docs/readme/app-product.png)

Product page for the seeded Samsung Galaxy S24, with the app running locally from `npm run stack:up`.

![Admin dashboard signed in as the seeded admin](docs/readme/app-dashboard.png)

Admin dashboard, signed in as the seeded `admin@example.com`, after the local test run.

## The fake Stripe

The only way an order gets created is Stripe calling the webhook after payment. Real Stripe needs an account and a tunnel, and its SDK is hardcoded to `https://api.stripe.com`. I didn't want to change the app, so `infra/docker-compose.qa.yml` adds a small container:

- it joins the compose network with the alias `api.stripe.com`
- on start it makes a throwaway CA and a cert for `api.stripe.com`, and the API container trusts that CA through `NODE_EXTRA_CA_CERTS`
- it implements the two Stripe calls the app makes (create and retrieve a checkout session)
- a control API on `localhost:12111` lets tests read sessions and "pay" one, which sends a properly signed `checkout.session.completed` webhook to the shop

Tests can also make Stripe misbehave on purpose: charge a different amount, sign with the wrong secret, skip the signature, or sign with an old timestamp. That's how the webhook and price-tampering tests work.

In the browser, Stripe.js is swapped for a stub (`page.route`) that records the session id instead of redirecting to checkout.stripe.com.

## Layout

```
src/
  api/ApiClient.ts   ApiSession: one cookie jar per user (login, sign-up, anonymous)
  api/clients.ts     typed clients: cart, checkout, orders, payments, users, chat, admin, graphql
  db/Db.ts           Postgres helpers for checking rows and setting stock/prices
  stripe/FakeStripe.ts  control-API client
  pages/             page objects: sign-in, product, cart, orders, dashboard
  fixtures/test.ts   shopper (fresh user per test), admin, anon, db, stripe, page objects
  flows.ts           placeOrder(): cart -> checkout -> pay -> order
  utils/socket.ts    socket.io-client helper
tests/api/           auth, IDOR, RBAC, pricing/webhooks, inventory, integrity, realtime chat
tests/ui/            sign-in, checkout, tampering, network failures, admin dashboard, live chat
infra/               fake Stripe, compose override, env templates
scripts/stack.mjs    up / reseed / down / logs
docs/EXPLORATION.md  notes and API map from before the tests were written
```

## What's covered

| Area | Tests | What it checks |
| --- | --- | --- |
| Smoke | 4 | the three seeded logins, one order end to end |
| Auth | 19 | same error for bad password and unknown email, SQL/NoSQL injection, role in sign-up ignored, duplicate emails, forged JWTs (wrong secret, `alg: none`, garbage), refresh token revoked on sign-out |
| IDOR | 12 | user A against user B's order, payment, address, cart items and support chat |
| RBAC | 31 | every admin-only route with no token (401) and a customer token (403), admin vs superadmin limits, plus the routes that turned out to have no guard |
| Pricing and webhooks | 17 | price fields injected into checkout and add-to-cart, Stripe charging less than the cart, price change mid-checkout, missing/forged/stale signatures, webhook replay, cart quantity boundaries |
| Inventory | 8 | last unit to exactly 0, sold-out item, stock dropping while in a cart, two shoppers paying for the last unit at once |
| Data integrity | 3 | one order checked in Stripe, API and four DB tables to the cent, price frozen after purchase, admin view matches customer view |
| Real-time chat | 6 | customer to admin and back over Socket.IO, room isolation, status events, unauthenticated sockets |
| UI | 25 | sign-in, private pages, full checkout in the browser checked against API and DB, request/response tampering, network drop and 500 on checkout, double-click, stale second tab, admin inventory vs DB, live chat in the admin inbox |

## Bugs found

Each one has a `@known-defect` test with the details in its annotation. `npx playwright test --grep @known-defect` runs just those.

**Data exposure**

1. `GET /users` has no auth and returns every user **with their bcrypt password hash**.
2. GraphQL (`/api/v1/graphql`) has no auth: anyone can read store revenue and user analytics, and `searchDashboard` lists all users.
3. `/logs` has no auth at all. Anyone can read the logs, and anyone can `DELETE /logs` to wipe them.
4. Any logged-in customer can export the users analytics CSV and generate sales reports.
5. A customer can open `/dashboard` and sees revenue, sales and user counts.
6. Socket.IO has no auth. A socket with no cookie can join any `chat:<id>` room and read the conversation live, or join the admin room.

**IDOR**

7. `DELETE /payments/:id` has no owner check (the GET does).
8. `PUT` and `DELETE /cart/item/:itemId` have no owner check. Anonymous callers can edit or empty anyone's cart.
9. Support chats: any customer can list every chat, read anyone's chat and post into it.

**Money and stock**

10. **Overselling.** Two webhooks for the last unit landing together both pass the stock check and both create orders: 2 orders for 1 unit. Reproduced 10 out of 10 times.
11. The cart shows a 1% shipping fee in the total ($60.59) but Stripe is charged without it ($59.99).
12. Cart accepts quantity `1.5` and `true`.

**Auth and error handling**

13. Access tokens keep working after sign-out until they expire (15 min). Only the refresh token is revoked.
14. Email uniqueness is case-sensitive, so `USER@EXAMPLE.COM` becomes a second account.
15. If Sign In is pressed before React hydrates, the form does a native GET and the password ends up in the URL. First seen when a double-click in a normal test run landed before hydration.
16. Wrong password shows "An unexpected error occurred" instead of the API's message.
17. Private pages never redirect a logged-out visitor. They sit on the loading splash forever.
18. 500s where a 400 is right: sign-in without a password, out-of-stock add to cart, unknown variant id, a webhook with a forged signature (which makes Stripe retry).
19. Error responses include stack traces (the Docker setup runs in development mode).
20. `GET /addresses/:id` and `DELETE /addresses/:id` read `req.params.addressId` but the route is `:id`, so they fail for everyone, owner included.
21. `PUT /users/:id` can never succeed for a customer: the role-hierarchy guard refuses when target role >= caller role, and a user editing themselves is USER >= USER.

## Decisions worth explaining

- **A fresh customer per test.** The cart is per user, so sharing `user@example.com` across parallel workers would make tests trip over each other. The `shopper` fixture signs up a new account for each test. Only RBAC checks use the seeded admin accounts.
- **Reseed once per run, not per test.** The seed script wipes and rebuilds everything, which takes a few seconds. Running it per test would be slow and would break other workers mid-test. Tests that need a specific stock level use SKUs nobody else touches and run serially.
- **API clients return the raw response.** Half the tests assert on a 401/403/400, so clients don't throw on non-2xx. `json(res, 200)` is there for the happy path.
- **DB checks go straight to Postgres** with `pg`, not through Prisma. The point is to check what the app wrote, without using the app's own code to read it.
- **Waiting for hydration before touching the sign-in form.** Next.js server-renders the form before React attaches handlers, and a click in that gap does a native submit. The page object waits until React has tagged the form node. That race is also what exposed bug 15.
- **I verified every expected failure.** I ran all 33 known-defect tests with `test.fail()` removed and read each error, so each fails because of the bug it describes and not a broken locator. Two of my first guesses were wrong: adding to the cart does check stock (it just returns 500), and the address IDOR I expected turned out to be the param-name bug in 20. Those tests were rewritten.

## CI

`.github/workflows/e2e.yml` checks out this repo and the app side by side, starts the stack with Docker Compose, runs both projects and uploads the HTML report, plus API logs if something fails. I've only run it locally so far. The first run on GitHub will probably need the timeouts tuned for a 2-core runner, since the Next.js dev server compiles each page on first hit.

![GitHub Actions page of a green e2e.yml run on main](docs/readme/ci-run.png)

The public page of [run 47631790734](https://github.com/rohi-mahajan6/ecommerce-ui-api-automation/actions/runs/47631790734): `e2e.yml` on `main`, commit `280eef8`, green.
