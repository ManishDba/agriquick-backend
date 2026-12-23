# Changelog

All notable changes to the AgriQuick backend.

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
