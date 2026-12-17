# Changelog

All notable changes to the AgriQuick backend.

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
