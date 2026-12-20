# NEXORA 0.8 — Supabase PostgreSQL Setup Guide

## Connection Mode
NEXORA uses **Supabase PostgreSQL** as the sole production database via `DATABASE_URL` (`pg.Pool`).  
In production or Netlify serverless environments (`NODE_ENV=production`, `NETLIFY`), **silent fallback to SQLite is disabled**.

---

## Recommended Connection String (Transaction Pooler)

In **Supabase Dashboard → Project Settings → Database → Connection string → Transaction pooler**:

```
postgresql://postgres.<project-ref>:<url-encoded-password>@aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require
```

### Formatting Rules
1. Use username format **`postgres.<project-ref>`** (required by Supabase pooler).
2. Remove **`[` and `]`** around the password.
3. Remove any **extra space** right after `:` or before `@`.
4. URL-encode special characters in the password (`@`→`%40`, `?`→`%3F`, `#`→`%23`, `:`→`%3A`, `/`→`%2F`, `%`→`%25`). Using a generated letters-and-numbers password avoids encoding edge cases entirely.
5. Keep **`?sslmode=require`** at the end.

---

## How NEXORA Handles PostgreSQL Safely (`server/db.ts`)
- **Host-anchored URL parser:** Handles special characters in passwords without truncating on `?` or `#`, while detecting Transaction Pooler (`:6543` / `pgbouncer=true`) and Session Pooler (`:5432`).
- **URL-encoding & raw retry:** Decodes percent-encoded passwords cleanly; if a password literally contains `%XX` and fails `28P01`, attempts one safe raw retry before failing.
- **TLS / SSL:** `buildPostgresSslConfig()` keeps encrypted TLS active for `sslmode=require` (supports Supabase's managed certificate chain without failing on `SELF_SIGNED_CERT_IN_CHAIN`) and enforces strict CA verification when `sslmode=verify-ca` or `verify-full` is requested.
- **Pooling & Timeouts:** `max: 3` on serverless (`12` on persistent Node), `idleTimeoutMillis: 15000`, `connectionTimeoutMillis: 10000`, `allowExitOnIdle` enabled on serverless.
- **Type Parsing:** `BIGINT` (`COUNT(*)`) and `NUMERIC` parse cleanly to JavaScript numbers.
- **SQL Translation:** String-literal-aware translator converts `?` → `$1, $2`, `datetime('now')`, `LIKE` → `ILIKE`, `INSERT OR IGNORE` → `ON CONFLICT DO NOTHING`, and appends `RETURNING id` for tables with `id`.
- **Non-Destructive Migrations:** Additive `CREATE TABLE IF NOT EXISTS` and `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` preserve existing production data.
- **Concurrency Safety:** `pg_advisory_xact_lock` serializes initial admin claiming; partial unique index blocks concurrent duplicate payment transaction IDs.
- **Error Sanitization:** Never logs passwords or full URLs; emits non-secret hints (`bracket-wrapped`, `whitespace`, `placeholder`, `pooler username format`) on `28P01`.

---

## Verifying Connectivity
After saving `DATABASE_URL`:
- Call `GET /api/health`
- Healthy response returns `HTTP 200`:
  ```json
  {
    "ok": true,
    "database": "postgres",
    "migrationVersion": "005_payment_review_refund_pending"
  }
  ```
- Unhealthy response returns `HTTP 503` with `ok: false` and a safe `dbError` string — the preview banner remains visible until PostgreSQL genuinely connects.
