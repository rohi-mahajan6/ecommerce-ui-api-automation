# E-commerce platform: exploration notes

Notes from reading `../ecommerce-app/src` and poking the running stack before
writing tests. Stack: Next.js 15 client (:3000), Express + Prisma API (:5000),
Postgres 15, Redis 7, Socket.IO on the API port.

## Setting it up

`node scripts/stack.mjs up` runs the app's own `src/docker-compose.yml` with
`infra/docker-compose.qa.yml` layered on top, then migrates and seeds.

The one thing the app can't do locally is take a payment. Orders are only
created by the Stripe webhook (`checkout.session.completed`), and the Stripe
SDK is hardcoded to `https://api.stripe.com`. So the override adds a small
fake Stripe:

- a container with network alias `api.stripe.com` on the compose network
- it makes a throwaway CA at startup, and the API container trusts it via
  `NODE_EXTRA_CA_CERTS`
- it implements `POST /v1/checkout/sessions` and `GET /v1/checkout/sessions/:id`
- a control API on `localhost:12111` lets tests list sessions and "pay" one,
  which sends a correctly signed webhook to the API

No app code is touched.

## Auth

- `POST /auth/sign-in` sets `accessToken` (15 min JWT) and `refreshToken`
  cookies. No bearer header support. Everything reads the cookie.
- `POST /auth/sign-up` needs name, email, password. No email verification.
  The `role` field in the body is ignored (always USER). Good.
- `GET /auth/sign-out` blacklists the refresh token in Redis and clears
  cookies. The access token is **not** revoked and keeps working until it
  expires.
- Wrong password and unknown email both return 400 "Email or password is
  incorrect." No enumeration.
- In dev mode every error response includes a stack trace.

## Customer flow

1. `/shop` lists products (GraphQL). Product page `/product/<slug>`: pick
   attribute buttons (Color, Material...) until a variant matches, then
   "Add to Cart" posts `{variantId, quantity}` to `POST /cart`.
2. `/cart` shows items with +/- buttons and a remove button. Summary shows
   subtotal, **1% shipping**, total.
3. "Proceed to Checkout" → `POST /checkout` (no body) → `{sessionId}` →
   Stripe.js `redirectToCheckout`.
4. Stripe calls the webhook. The API re-reads the cart from the DB, checks the
   total matches Stripe's `amount_total`, checks stock, then in one
   transaction creates Order, OrderItems, Address, Payment, Transaction,
   Shipment, decrements stock and marks the cart CONVERTED.
5. Order id is the Stripe session id. `/orders` and `/orders/<id>` show them.

The price the customer pays comes from `ProductVariant.price` in the DB. The
client never sends a price, which is the right design.

## Admin

- `/dashboard` (overview, products, inventory, attributes, categories,
  transactions, analytics, reports, logs, chats).
- Dashboard data comes from GraphQL at `/api/v1/graphql`.
- Chat: customers open `/support`, admins answer in `/dashboard/chats`.
  Messages go over REST and are pushed to the `chat:<id>` Socket.IO room as
  `newMessage`.

## API map (v1, prefix `/api/v1`)

| Route | Guard in code | Notes |
| --- | --- | --- |
| `POST /auth/sign-up`, `/auth/sign-in`, `/auth/refresh-token` | none | |
| `GET /auth/sign-out` | none | refresh token blacklisted only |
| `GET /users` | **none** | returns every user incl. password hash |
| `GET /users/me` | protect | |
| `GET /users/:id`, `/users/email/:email` | ADMIN, SUPERADMIN | |
| `POST /users/admin` | SUPERADMIN | |
| `PUT /users/:id` | USER + hierarchy | hierarchy rule blocks a USER from editing anyone, self included |
| `DELETE /users/:id` | ADMIN+ and hierarchy | |
| `GET /products`, `/products/:id`, `/products/slug/:slug` | none | |
| `POST/PUT/DELETE /products...` | ADMIN, SUPERADMIN | |
| `GET/POST /cart`, `PUT/DELETE /cart/item/:itemId` | optionalAuth | **item routes never check who owns the item** |
| `POST /checkout` | protect | |
| `GET /orders` | ADMIN, SUPERADMIN | |
| `GET /orders/user` | protect | 404 when the user has no orders |
| `GET /orders/:id` | protect + owner check | 403 for someone else's order |
| `GET /payments/:id` | protect + owner check | |
| `DELETE /payments/:id` | protect | **no owner check** |
| `GET /addresses/:id` | protect + owner check | |
| `DELETE /addresses/:id` | protect | **no owner check** |
| `GET/PUT/DELETE /transactions...` | ADMIN, SUPERADMIN | |
| `GET /analytics/export`, `/reports/generate` | protect only | any customer |
| `GET/DELETE /logs`, `/logs/:id` | **none** | anyone can read and wipe logs |
| `GET /chat` | protect only | every chat, any customer |
| `GET /chat/:id`, `POST /chat/:id/message`, `PATCH /chat/:id/status` | protect only | no participant check |
| `POST /webhook` | Stripe signature | |
| `POST /graphql` | **none** | revenue, user analytics, dashboard search |
| Socket.IO `joinChat`, `joinAdmin` | **none** | any socket can join any room |

## Things to test hard

- IDOR on orders, payments, addresses, cart items, chats
- RBAC on every admin route, with a customer token and with no token
- price tampering at checkout and at the webhook (amount mismatch)
- stock: last item, concurrent checkouts, insufficient stock
- webhook: missing/bad signature, replays
- UI total vs charged amount (UI adds 1% shipping, server does not)
- data integrity: UI order == API order == DB rows
- chat over Socket.IO between a customer and an admin
