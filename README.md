# Eeman mobile API

A separate Express/PostgreSQL backend for the mobile app. The legacy backend is not modified. Prisma models and migrations live in the `eeman_api` PostgreSQL schema; the original `public` schema remains separate. No product or stock quantities are invented or seeded.

## Setup

Requires Node.js 22.18 or later and PostgreSQL. Run `npm install`, copy `.env.example` to `.env`, and fill in your PostgreSQL URL, a long random `JWT_SECRET`, allowed web origins. URL-encode special characters in the database username and password. Never commit `.env`. Prices and delivery amounts are integer paise. Delivery defaults to ?29 and is free for a subtotal of ?500 or more; an administrator can change these values.

Run `npm run db:generate`, `npm run db:migrate`, then `npm start`. Migrations affect the configured database; check the target and back it up first. The server must be deployed behind HTTPS, and its database must not be publicly writable. Back up PostgreSQL and the uploads directory before production use. Configure persistent uploads storage; local files do not automatically replicate across servers.

## Initial administrator

Register an account through the API, then on a trusted machine with the database configured run `node scripts/promote-admin.js <registered-phone>`. This changes an existing active account's role; it does not create a default password. There is no public administrator promotion endpoint. Admin product management and daily offal stock require an administrator bearer token. The admin website is a future project.

## Main endpoints

All API routes are under `/api/v1`. Send JSON and `Authorization: Bearer <token>` for authenticated endpoints. Errors use `{ error: { code, message } }`; successful responses use `data`.

- `POST /auth/register` (`name`, `phone`, `password`), `POST /auth/login`, `POST /auth/logout`.
- `GET /products`, `GET /products/:id`; admin `POST /products`, `PATCH /products/:id`.
- `GET /settings/delivery`; admin `PUT /settings/delivery` with `deliveryFeePaise` and `freeDeliveryThresholdPaise`.
- `GET /offal/overview`; admin `PUT /offal/stock` with `productId`, `saleDate` (YYYY-MM-DD), and `allocated` pieces.
- `GET/PATCH /account/me`; `GET/POST /account/addresses`, `PATCH/DELETE /account/addresses/:id`; `GET /account/favorites`, `PUT/DELETE /account/favorites/:productId`; `GET/PATCH /account/settings`.
- `POST /payments/checkouts` creates an online checkout (authenticated; JSON `addressId`, `items`, optional `note`, and `Idempotency-Key` header); `GET /payments/checkouts/:id` returns its status; `POST /payments/checkouts/:id/verify` accepts `paymentId` and `signature`. Configure `/api/v1/payments/webhook` as the Razorpay webhook endpoint for `payment.captured` and `order.paid`.
- `GET /orders`, `GET /orders/:id`, `POST /orders` with `Idempotency-Key` header, `addressId`, `items` (`productId`, `quantity`), `paymentMethod: CASH_ON_DELIVERY`, and optional `note`. Reusing a key with identical content returns the original order; changing its content fails.
- Admin `POST /uploads/images` accepts one multipart field named `image`, up to 5 MB, JPEG/PNG/WebP. Returned `/uploads/...` URLs can be assigned to products.
- `GET /health` checks that the HTTP service is responding; `GET /ready` also checks the database.

## Offal and ordering

The server uses the database clock and India time. Offal ordering opens at 06:00 and closes at 09:00, with same-day delivery; regular products are for next-day delivery. The delivery window is 10:00–12:00, with no customer-selected slot. Carts cannot mix offal and regular products. Quantities and stock are pieces. Missing daily stock is unavailable; zero remaining is sold out. Stock is deducted within the order transaction, with per-product locking to prevent overselling. Online offal checkout temporarily reserves pieces for at most five minutes and never past 9 AM; reserved pieces are not available to other customers. A captured payment that cannot be fulfilled is marked for refund and retried with the same Razorpay idempotency key.

During the sale, `/offal/overview` returns each active offal item, remaining pieces, real order counts, recent units (last 15 minutes), and anonymous product-level most-ordered/fastest-selling selections. `/api/v1/offal/live` publishes periodic invalidation messages during the sale; clients fetch the current overview. Outside the window the overview returns no stock or product activity and reports the next opening time. No customer information is returned in activity.

## Integration and limitations

The Flutter app and admin frontend use this shared API. The current public deployment has been used as staging, including temporary offal test mode and test records; it must not be considered production-ready until the remaining integration and operational checks are complete. COD and Razorpay backend checkout exist, but Razorpay activation and reconciliation are deferred. Offal invalidation events are available via WebSocket; clients fetch authoritative data through the API. See [operations](docs/operations.md) for environment, deployment and recovery requirements.

The integration test requires a dedicated local PostgreSQL test database with a test-only clock; see `test/integration.test.js`. It must never be run against the customer database. The database clock override exists only in the isolated local test database and is not part of the migration.

## Payment timing and reconciliation

Regular online checkout keeps its displayed delivery date if payment is confirmed by 12:30 AM India time; the API returns the deadline and a warning for the app to display. After that deadline an unfulfilled captured payment is refunded. The current implementation checks the time when the server processes the verified payment, so a delayed callback can result in a refund even if the customer paid before the deadline. Similarly, if a five-minute offal hold expires before a verified payment is processed, the backend can fulfil only if stock is still available. This behavior needs careful end-to-end testing and customer-facing messaging.

Configure `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in the ignored `.env` file. Keep API and webhook secrets server-side. Use Razorpay Test Mode and configure a publicly reachable HTTPS webhook; never enable live payments until real provider integration, delayed callbacks, refund retries, stock concurrency and reconciliation have been independently tested. An uncertain order-creation response may need manual reconciliation by checkout receipt. Monitor `REFUND_REQUIRED` and `REFUND_PENDING`; the server retries these periodically while running, but failed or stuck refunds need operational intervention.
