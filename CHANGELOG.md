# Changelog

All notable changes to the AgriQuick backend.

## 2026-12-26 (cash on delivery with an advance)

- Shop settings > Shop rules: with **Cash on delivery** on, the shop chooses the minimum advance for home delivery: 25%, 50%, 75% or none. Turning it on there starts at 25% when online payment is on.
- Checkout: the customer picks 25%, 50% or 75% (not below the shop's minimum), pays it online, and the rest is cash on delivery. The amount is rounded up to a whole rupee. Shop pickup is unchanged.
- The shop cannot confirm the order until the advance is paid (online, or recorded at the shop). The customer can retry, or pay in full, from the order page.
- API: `PATCH /api/payments/shops/:id/cod` takes `advancePercent` (0, 25, 50, 75); `config.codAdvance` (`{ min, options }` or null); `POST /api/orders` takes `codAdvancePercent`; `POST /api/payments/online` takes `part: "advance"`; orders have `advanceAmount`, `advanceDue`. New errors: `COD_ADVANCE_REQUIRED`, `COD_ADVANCE_NOT_PAID`, `COD_ADVANCE_NEEDS_ONLINE`, `COD_ADVANCE_INVALID`.
- **Deploy note:** new columns `shop_payment_settings.cod_advance_percent` and `orders.advance_amount` (both default 0). Run `node --env-file=<env> src/scripts/cod-advance-columns.js --live` BEFORE this version starts: without them orders and payment settings fail.

## 2026-12-26 (customers pay their dues online)

- **Pay now** for customers wherever their due amount is shown: account page, My payments, My dues and My khata. It lists every unpaid order and khata of the customer; each is paid on its own. A khata can be paid in full or in part (from ₹1). Shops without online payment show their UPI ID or "pay at the shop".
- API: `POST /api/khata/accounts/:id/pay-online` (`{ amount? }`, default: all that is due), `/api/khata/online/verify`, `/api/khata/online/:paymentId/fail`. Only the khata's own customer. The khata is credited once, after the shop's gateway confirms the payment (browser or webhook). New error: `409 KHATA_NOTHING_DUE`.
- `GET /api/collections/dues`: `orders[].shopId`.
- Online khata payments are not refunded from the app: refund in the Razorpay dashboard, then correct the khata with an adjustment or reversal.
- Fixed: between midnight and 5:30 AM (India), new khata entries, payments, stock movements and supplier entries were dated the day before, and today's date was refused.
- **Deploy note:** new table `khata_online_payments` and new value `ONLINE` in `enum_khata_entries_method`. Run `node --env-file=<env> src/scripts/khata-online-table.js --live` before using this version; without it only online khata payment fails.

## 2026-12-25 (thermal printing, frontend)

- **Thermal print** next to every invoice's Print / Download buttons for staff: after a counter sale, in the invoice list, on the invoice and on the order. 80 mm (default) or 58 mm paper, remembered on each device. The receipt is in the app's language (Hindi or English) and its page is as long as the bill.
- Uses the browser's print box, so the thermal printer must be installed on the device. No API or database change.

## 2026-12-25 (all invoices in one PDF)

- Invoices page: **Download all (PDF)** and **Print all** for shop admins (own shop) and the super admin (all shops or one). The file has every invoice matching the search and filters, not only the current page: oldest first, each on a new page, with its own page numbers.
- `GET /api/invoices/pdf` takes the same filters as the list, plus `download=1`. Up to 300 invoices per file (`400 INVOICES_TOO_MANY`); no match is `404 INVOICES_EMPTY`. Customers: `403`. No database change.
- Fixed: in invoice PDFs a long SKU no longer runs over the line below it.

## 2026-12-25 (MRP and % off)

- Packs have an optional **MRP** (tax included), in the catalog and per shop (the shop's value wins). When the price to pay is lower, the store, cart, checkout and billing show the struck MRP, "% OFF" (rounded down) and the amount saved. Totals do not change.
- API: `mrp`, `offPercent` on products, catalog, cart lines and billing; `cart.summary.mrpSaved`. New errors: `400 MRP_INVALID`, `400 SELLING_ABOVE_MRP`.
- **Deploy note:** new nullable column `mrp NUMERIC(12,2)` on `product_variants` and `variant_shop_prices`. Already added to the live database; any other database needs it before this version starts.
- MRP is empty until the shop enters the one printed on each pack; no % off is shown before that.

## 2026-12-25 (search by voice, search in Hindi)

- Every search box has a microphone button (customer store: Hindi or English, by the app language; staff pages: English letters, matching how names are stored). It uses the browser's speech recognition: free, no key. Hidden in browsers without it (Firefox).
- `GET /api/cart/catalog?search=` now understands Hindi and Hinglish words, brand and category names, several words together, and product names spelled by sound ("कोराजन" finds Coragen). Word list: `src/modules/cart/config/searchWords.js`.

## 2026-12-25 (sign in with Google)

- **Sign in with Google** for customers: `POST /api/auth/google` with the ID token from Google's button. An existing customer with the same email is signed in; otherwise a customer account is created. OTP login is unchanged.
- Staff, delivery partners and admins must use OTP (`403 GOOGLE_CUSTOMER_ONLY`). Emails Google does not own (not Gmail or Workspace) must also use OTP (`403 GOOGLE_USE_OTP`).
- `GOOGLE_CLIENT_ID` turns it on; empty means off and the button is not shown. No client secret, no database change.

## 2026-12-25 (local app on the live database)

- `npm run dev` now loads `.env.live-db.local` and uses the live Supabase database; `npm run dev:local-db` uses the local one. Tests, seeds and reset still read only `.env` (local database).
- Development with a remote database: startup retries every 3 seconds instead of exiting; production still exits. `npm run dev` restarts only when `src` changes.
- `DB_POOL_IDLE_MS` (optional, default 10000): how long an idle database connection stays open.
- `APP_URL` (optional): address used for links in emails when it differs from `CLIENT_URL`.

## 2026-12-24 (logo and splash screen, frontend)

- New AgriQuick logo: header, login, favicon, installed app icons. A logo uploaded by the shop still wins.
- Splash screen with the full logo when the app opens on a phone or as an installed app (once per app open).
- Source images: `agriquick-frontend/scripts/brand/`; run `node scripts/make-pwa-icons.mjs` after changing them.

## 2026-12-24 (what customers see)

### Added
- **Customer app visibility** per shop (`GET /api/shops/:id/customer-app`, `PUT /api/shops/:id/customer-app/:key`). Shop admin for their own shop, super admin for any shop.
  - Home page sections, offers, stock quantity, reviews, wishlist, shop contact, bills, khata, payments and dues, delivery tracking, complaints.
  - Hidden account pages return `404 MODULE_DISABLED` to customers. Hidden stock quantity and shop phone / email are not sent. Staff are not affected.
- `GET /api/modules` also returns `hidden` for customers and guests; `GET /api/cart/storefront` returns `hidden`.

### Deploy
- `npm run db:setup:prod -- --confirm` adds the column `shops.customer_hidden` (empty: everything is shown).

## 2026-12-24 (modules per shop)

### Added
- **Modules per shop**: the super admin chooses which modules each shop gets (`GET /api/platform/shops/:id/modules`, `PUT /api/platform/shops/:id/modules/:name`).
  - A module that is off returns `404 MODULE_DISABLED` for that shop's staff, delivery partners and customers. Other shops and the super admin are not affected. No data is deleted.
  - Products, categories, stock, orders and payments are always on. Counter billing and returns need invoices; purchases need suppliers.
  - Without khata, udhaar cannot be used as a payment method and automatic reminders stop. Without the online shop, the catalog and checkout are closed.
- `GET /api/modules` lists the modules of the signed-in user's shop.

### Deploy
- `npm run db:setup:prod -- --confirm` adds the column `shops.modules_off` (empty: every module stays on).

## 2026-12-24 (purchase and sales returns)

### Added
- **Returns** (`/api/returns`, new `returns` module; permissions `return.view` and `return.manage`, given to shop admins).
  - Sales return: from the original invoice and batch, with quantity, reason and condition. Only goods in sellable condition from an unexpired batch go back into stock.
  - Purchase return: from the original received batch. Takes the goods out of stock and lowers the supplier's balance.
  - Quantity is limited to the original minus earlier returns. The same `requestId` always gives the same return.
  - The return first lowers what the customer still owes, then khata udhaar, then becomes a refund (cash, UPI, card, bank, online) or khata credit.
  - A refund stays `PENDING` until the shop, or the payment gateway for online refunds, confirms it. A failed refund can be tried again.
  - Printable PDF receipt (`GET /api/returns/{sales|purchases}/:id/receipt`).
- **Shop switches**: customer returns and supplier returns (`PATCH /api/returns/settings`), cash on delivery (`PATCH /api/payments/shops/:shopId/cod`). Shop admin for their own shop, super admin for any shop. Cash on delivery cannot be turned off while no online payment method is on (`COD_ONLY_METHOD`).

### Changed
- Order, khata, supplier, collection, delivery and report balances are net of returned goods.
- Purchase totals include `returnedValue`.

### Deploy
- Back up, then run `npm run db:setup:prod -- --confirm` **before** the new code goes live. It adds 5 tables (`sales_returns`, `sales_return_items`, `purchase_returns`, `purchase_return_items`, `shop_return_settings`), 3 columns (`orders.return_total`, `purchase_orders.returned_value`, `payments.sales_return_id`) and 2 permissions. No rows are changed or deleted.

## 2026-12-24 (batches, expiry, counter billing)

### Added
- **Batches and expiry** (`stock_batches`): many batches per shop and pack, each with number, manufacturing and expiry dates, purchase and selling price, and quantity.
  - Stock without a batch keeps working. On hand = batches + stock without a batch, so old stock needs no conversion.
  - Sales take the earliest-expiring batch first and never an expired one. The expiry day itself can still be sold (India time).
  - `GET /api/inventory/batches`, `GET /api/inventory/batches/summary`, `POST /api/inventory/stock/:variantId/batches`, `PATCH /api/inventory/batches/:batchId`.
  - Every stock movement records its batch. `POST /api/inventory/stock/:variantId/movements` accepts `batchId` or `batch`.
  - Shop admins are notified once when a batch reaches 30, 15 and 7 days, and when it expires. Checked every hour; `EXPIRY_ALERTS=off` stops it.
- **Counter billing** (`/api/pos`, new `pos` module): config, product search, barcode lookup, barcode linking, quote, sale. It reuses orders, invoices, payments and khata; a counter bill is an order with `channel: "pos"`.
  - One transaction with stock row locks. The same `requestId` always returns the same bill.
  - Cash, UPI, card, bank transfer, udhaar (with part payment) and Razorpay.
- **Purchases**: `POST /api/purchases/:id/receive` accepts `items[].batches`.

### Changed
- Available stock no longer includes expired batches (catalog, cart, checkout and stock list).
- `customer_id` can be empty on orders, payments and invoices, for walk-in customers.
- Invoices show batch number and expiry date.
- Receiving a purchase rejects the same line sent twice (`ITEM_DUPLICATE`).

### Deploy
- Back up, then run `npm run db:setup:prod -- --confirm` **before** the new code goes live. It adds one table and some columns and lets `customer_id` be empty. No rows are changed or deleted.

## 2026-12-23 (Razorpay demo customer)

### Added
- **Demo customer login for Razorpay verification.** Set `DEMO_LOGIN_ENABLED=true`, and `DEMO_USER_EMAIL` then logs in through the normal `/api/auth/otp/request` and `/api/auth/otp/verify` with the fixed `DEMO_USER_OTP`.
  - No email is sent and no OTP row is created.
  - Only works when that account has the `CUSTOMER` role.
  - The OTP never appears in a response.
  - It is off when the flag is false or the config is invalid.
- **`npm run db:seed-razorpay-demo`** (and `:prod`): creates the demo customer, or repairs it if it is blocked. Safe to run more than once. It will not change an existing account that has a different role.
- Steps to enable and disable it: `DEPLOYMENT.md` section 10.

## 2026-12-22 (Razorpay webhook)

### Added
- **`POST /api/payments/razorpay/webhook`**: the Razorpay webhook URL. The old `/api/payments/webhook/razorpay` still works, and both share the same handler.
- **`payment_webhook_events` table** (`PaymentWebhookEvent`). Each verified webhook gets one row with:
  - gateway and event id (`x-razorpay-event-id`, or a sha256 of the body when the header is missing)
  - event type
  - pay_/order_/rfnd_ ids and our payment id
  - status (`RECEIVED`/`PROCESSED`/`IGNORED`/`FAILED`), result, a short error, and the attempt count

  It never stores the payload or secrets. A unique index on (gateway, event_id) blocks duplicates.
- **`GET /api/payments/:id/webhook-events`** (`payment.manage`): the webhook history of one payment.
- **`payment.authorized`** is handled. It records the pay_ id on the PENDING payment; the order is **not** marked paid until `payment.captured` / `order.paid` arrives.

### Changed
- **Duplicates.** If an event id is already PROCESSED or IGNORED, the webhook returns `{ received: true, duplicate: true }` and changes nothing. If an event FAILED, the Razorpay retry processes it again; the state changes are idempotent.
- **Shop boundary.** An event signed with a shop's own webhook secret can only update that shop's payments. Anything else is ignored as `shop_mismatch`.
- **Processing errors.** The event row is marked FAILED and the endpoint returns 500, so Razorpay retries. Logs carry the event id and type only, never secrets.
- **Platform secret.** The `.env` `RAZORPAY_WEBHOOK_SECRET` (with key id and secret) is also accepted when `PAYMENT_GATEWAY` is not `razorpay`, so late events for payments that were already started still settle.
- The shop payment settings screen shows the new webhook URL.

### Deploy
- New table only. Create it with `go-live -DbSetup` (`sync alter` adds the table; no data is changed).

## 2026-12-17 (email)

### Fixed
- **Production email (login OTP) not sent on Render.** Render's free plan blocks outbound SMTP (ports 25, 465, 587), so Gmail SMTP requests hung until the client timed out.

### Added
- **`EMAIL_TRANSPORT` setting** (`src/core/mailer.js`). It picks how email is sent; each transport is one registry entry:
  - `smtp` (default, unchanged)
  - `gmail-api`: Gmail HTTPS API with an OAuth refresh token, sending from the same Gmail account
  - `brevo`: Brevo HTTPS API
- **`npm run email:gmail-token`**: one-time helper that gets `GMAIL_REFRESH_TOKEN` (scope `gmail.send` only).
- **`npm run email:test -- --to=<email>`**: checks the configured transport and sends a real test email.

### Changed
- **SMTP timeouts.** The env SMTP transporter now has connection, greeting and socket timeouts (10–15 s), so a blocked port fails fast instead of hanging requests.
- **Email availability.** The notifications email provider counts as available when the selected transport's env is complete; `EMAIL_PASSWORD` is no longer required for `gmail-api` or `brevo`.

## 2026-12-17

### Fixed
- **Render startup crash: `Dialect needs to be explicitly supplied as of v4.0.0`.**
  - `src/config/db.js` now uses `postgres` when `DB_DIALECT` is not set. The app only supports PostgreSQL.
  - Before, a missing `DB_DIALECT` made Sequelize throw when the module was imported, before the production env check could report it.
- Missing database settings now stop startup with a clear message (`Database configuration is incomplete`, plus the missing keys) instead of a generic Sequelize error.
- Database connection errors are logged through the app logger: host, port and message, never the password.

### Changed
- **SSL default.** `DB_SSL` defaults to on for any non-local `DB_HOST` (such as Supabase) and off for `localhost`. Setting `DB_SSL=true` or `DB_SSL=false` explicitly still wins.
- **Port.** `DB_PORT` defaults to `5432`.
- **Pool size.** The connection pool is configurable with `DB_POOL_MAX` (default `5`) to stay within Supabase pooler limits.
- **Render safety check.** On Render (`RENDER=true`, set by Render itself) the server refuses to start unless `NODE_ENV=production`. Otherwise it would silently run in development mode, with the mock payment gateway, non-secure cookies and no production checks.
- **Supabase lockdown in `npm run db:setup`.** On Supabase, it revokes Data API (`anon`/`authenticated`) access to the `public` schema and enables RLS on every app table.
- **render.yaml.**
  - Region is `frankfurt` (next to Supabase `eu-west-1`) and the deploy branch is `master`.
  - Health check is `/api/health/live`, with Node 22 and `DB_POOL_MAX`.
