# NEXORA 0.7 Security & Production Audit Walkthrough

# Security Summary

**Reviewed Files**: 52
**Issues Resolved**: 4

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Netlify Build Validation | `netlify.toml` | 2 | Netlify builds ran `npm run build` only, skipping TypeScript static checks (`npm run lint`), and did not pin Node.js 20. | Medium | Fixed | Switched build command to `npm run build:netlify` (`npm run lint && npm run build`) and pinned `NODE_VERSION = "20"`. |
| Lockfile Determinism | `bun.lock` / `package-lock.json` | — | Dual lockfiles (`bun.lock` and `package-lock.json`) could cause Netlify CI to run Bun instead of deterministic `npm ci`. | Medium | Fixed | Removed `bun.lock` so `npm ci` uses the audited `package-lock.json` lockfile exclusively. |
| Production Env Default | `.env.example` | 19 | `NODE_ENV=development` appeared under Recommended for Production, risking disabled strict production guards if copied verbatim. | Low | Fixed | Set `NODE_ENV=production` under the production section with guidance for local development overrides. |
| PostgreSQL Input & Error Handling | `server/env.ts`, `server/db.ts`, `server.ts` | 78, 2339, 105 | Accidental quotes/prefixes in `DATABASE_URL` were passed unstripped, and a failed dev database handshake terminated the preview process with generic errors. | Medium | Fixed | Added quote/prefix normalization, strict credential-redacted DB diagnostics (`[DATABASE_URL]`), and non-fatal dev preview startup with `HTTP 503` fail-closed DB guards. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Session Signing & Cookies | `server/auth.ts` | Signs tokens with HMAC-SHA256 using `SESSION_SECRET` (`32+` chars required in production) and sets `HttpOnly; Secure; SameSite=None; Partitioned` cookies over HTTPS with `X-Requested-With` / origin checks on cookie mutations. |
| Admin Bootstrap & RBAC | `server/routes.ts`, `server/auth.ts` | Atomic advisory/transactional lock prevents claiming Admin more than once; all privileged routes verify `requireAdminPermission(...)` and seller routes scope queries to `req.user.storeId`. |
| Database Queries & PostgreSQL Safety | `server/db.ts`, `server/routes.ts` | All queries use bound parameters (`?` / `$1, $2`), TLS connects encrypted on managed PostgreSQL hosts, and production/serverless refuses silent SQLite fallback unless explicitly overridden. |
| Manual Payment & Duplicate TrxID Protection | `server/routesExtended.ts`, `server/db.ts` | Partial unique index on active `(payment_method, trx_id_norm)` rejects duplicate Transaction IDs atomically (`409`), enforces admin-only verification with amount-mismatch overrides, and snapshots receiving account details immutably per order. |
| Media Uploads & Private Receipts | `server/storage.ts`, `server/routesExtended.ts` | Enforces magic-byte inspection (`JPG`, `PNG`, `WebP`, `AVIF`), max `4096x4096px` dimensions, store-scoped delete checks (`s<storeId>`), Netlify Blobs storage on Netlify, and authenticated receipt access. |
| CSV Formula Neutralization & Redacted Backups | `server/marketplaceHelpers.ts`, `server/db.ts` | Escapes spreadsheet formula prefixes (`=`, `+`, `-`, `@`) in CSV exports and redacts `password_hash` and internal session secrets in backup exports. |
| Client & Edge Security Headers | `netlify.toml`, `netlify/functions/api.ts`, `server.ts`, `index.html` | Enforces `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, HSTS, strict `script-src 'self'` CSP with zero inline script execution, and `noindex, nofollow` on private routes. |

## PoC Verification

### 1. Netlify Build & Lockfile Hygiene
#### Summary
| Field | Value |
|---|---|
| Issue Type | Build Verification / Lockfile Consistency |
| Impact | Medium |
| Affected File | `netlify.toml:1-7` |
| Test Scenario | Verify `netlify.toml` executes `npm run build:netlify`, pins `NODE_VERSION = "20"`, routes `/uploads/*` through Netlify Blobs functions, and retains only `package-lock.json`. |

#### How It Was Fixed
Updated `netlify.toml` to invoke `npm run build:netlify` (`npm run lint && npm run build`) on Node 20 and removed duplicate `bun.lock`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Test Suite 10 in `tests/verify-nexora.ts` reads `netlify.toml` and workspace lockfiles | Validated `command = "npm run build:netlify"` and `NODE_VERSION = "20"` |
| 2 | Checks `package-lock.json` presence and absence of `bun.lock` | Confirmed single deterministic npm lockfile |
| 3 | Executes `npm run build:netlify` and bundles `netlify/functions/api.ts` | **Handled Safely** (`tsc --noEmit`, `vite build`, and Netlify Function bundle pass with 0 errors) |

#### Conclusion
**Fix Verified** — Netlify deployments now validate TypeScript types alongside production Vite bundling under Node.js 20.

### 2. PostgreSQL Credential Sanitization & URL Normalization
#### Summary
| Field | Value |
|---|---|
| Issue Type | Secret Redaction / Connection Resilience |
| Impact | Medium |
| Affected File | `server/env.ts:78-98`, `server/db.ts:2339-2361` |
| Test Scenario | Supply `DATABASE_URL` wrapped in accidental quotes and `DATABASE_URL=` prefix (`  "DATABASE_URL=postgresql://postgres:supersecret@db.example.supabase.co:5432/postgres"  `) and pass an error containing a raw PostgreSQL URI with password into `sanitizeDatabaseErrorMessage()`. |

#### How It Was Fixed
Normalized outer quotes and key prefixes in `getConfiguredDatabaseUrl()` and scrubbed embedded PostgreSQL URIs in `sanitizeDatabaseErrorMessage()` before returning or logging diagnostics.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `getConfiguredDatabaseUrl()` trims whitespace, strips quotes, and strips leading `DATABASE_URL=` | Extracts clean URI reliably |
| 2 | `sanitizeDatabaseErrorMessage()` redacts `postgres(ql)://...` substrings and maps `password authentication failed` | Secret password is stripped and replaced with actionable non-secret message |
| 3 | Automated assertion checks in Suite 10 of `tests/verify-nexora.ts` | **Handled Safely** (no credential leakage across `/api/health` or error responses) |

#### Conclusion
**Fix Verified** — Malformed `DATABASE_URL` formatting is safely normalized and PostgreSQL errors never expose credentials.
