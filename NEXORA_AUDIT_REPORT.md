# NEXORA 0.8 — Comprehensive Production Audit Report

**Project:** NEXORA — Bangladesh Multi-Vendor Marketplace  
**Tagline:** *Shop Smart. Sell More. Grow Together.*  
**Stack:** React 19 + TypeScript + Vite · Express + Netlify Functions · Supabase PostgreSQL · Netlify Blobs · Manual Payment Verification · Manual Courier Management  
**Pre-Audit Backup:** `.backups/nexora-0.8-pre-audit-backup.zip` (75 files, 3,622,774 bytes)  
**Audit Date:** 2026-12-19  

---

## Executive Summary

NEXORA 0.8 has a strong, well-structured full-stack architecture with real RBAC, scrypt password hashing, HMAC-signed HttpOnly cookies, atomic partial unique indexes for manual payment transaction IDs, strict image magic-byte/dimension validation, Netlify Blobs persistence, manual courier management, and comprehensive automated integration tests.

During this audit, **four real production-hardening defects were discovered and fixed**, all automated builds (`tsc --noEmit`, `vite build`, `npm run build:netlify`, `esbuild` Netlify function bundle) and all 12 integration test suites passed cleanly. However, **live Supabase PostgreSQL verification is still blocked externally** because the `DATABASE_URL` secret currently configured in AI Studio Preview still wraps the password in literal square brackets `[ ]`.

---

## Audit Score Breakdown (Evidence-Based — Total: 84 / 100)

| Category | Score | Max | Evidence & Deductions |
|---|---:|---:|---|
| **Architecture** | 13 | 15 | Clean React 19 + Vite SPA, Express + Netlify Functions serverless adapter, shared `server/db.ts` dialect abstraction, lazy-loaded routes, manual courier/payment architecture intact. (-2: dual `server.ts` / `netlify/functions/api.ts` routing logic and large monolithic `server/routes.ts`.) |
| **Security** | 17 | 20 | scrypt + `timingSafeEqual`, HMAC-signed HttpOnly cookies (`SameSite=None; Secure; Partitioned` on HTTPS), token-version revocation, rate limiting, CSRF guard, RBAC across 19 permissions, magic-byte/dimension image checks, CSV escaping, error sanitization in Express + Netlify, production `/auth/admin-claim` locked unless `ADMIN_PASSCODE` is set. (-3: live `ADMIN_PASSCODE` not yet configured in preview; no external security pen-test; `server/routes.ts` uses in-memory rate limiting rather than distributed Redis/KV across serverless instances.) |
| **Database** | 11 | 15 | Supabase Transaction Pooler (`:6543`) host-anchored URL parser, `sslmode=require` TLS enforcement, additive non-destructive migrations, advisory lock for first-admin claim, partial unique index for TrxID race safety, safe error diagnostics. (-4: live Supabase PostgreSQL connection currently fails `28P01` because the preview secret still has `[ ]` brackets around the password; live Postgres read/write/migration test not yet executed.) |
| **Payment** | 9 | 10 | 100% manual verification for bKash, Nagad, Rocket, Bank Transfer, and COD; zero gateway dependencies; server-enforced status lifecycle (`pending`, `under_review`, `rejected`, `approved`, `refund_pending`, `refunded`); duplicate TrxID concurrency guard (`201` + `409`); private auth-protected receipt serving; payment audit logs. (-1: live production Supabase payment workflow untested until `DATABASE_URL` is fixed.) |
| **Marketplace Functionality** | 13 | 15 | Customer auth/cart/checkout/orders/tracking/wishlist/loyalty/support, Seller onboarding/products/inventory/orders/analytics/CSV/Excel/ledger/payouts, Admin dashboard/RBAC/manual courier/settings/AI PRO. (-2: seller & customer end-to-end flows tested against local SQLite harness, not yet against live Supabase + Android device browser.) |
| **UI/UX** | 8 | 10 | Preserves NEXORA branding (`#1746A2`, `#2563EB`, `#F6F8FB`/`#F7F8FA`, `#FFFFFF`, `#101828`, accessible orange accent `#C2410C` / `#F97316`), fonts (`Plus Jakarta Sans`, `DM Sans`, `Hind Siliguri`), bilingual EN/BN support, dark mode, skeleton loaders. (-2: Section 1 specifies English default while Section 9 specifies Bangla default — kept English default to avoid breaking existing tests/users; full manual QA of every dashboard tab in Bangla pending.) |
| **Performance** | 4 | 5 | Vite code-splitting (`react-vendor` + lazy-loaded route chunks, `vite build` in 1.02s), `content-visibility: auto`, immutable cache headers for `/assets/*`, pagination & query limits. (-1: `AdminDashboard` chunk is 253 kB minified / 38 kB gzip; hero banner JPEG assets are ~713–720 kB each and could be converted to WebP.) |
| **Deployment** | 4 | 5 | `netlify.toml` configured properly (`npm run build:netlify`, `dist`, `netlify/functions`, `esbuild`, `external_node_modules = ["better-sqlite3"]`), Netlify Function bundles cleanly (4.0 MB single ESM), security headers & redirects verified, `dist/` free of secrets. (-1: live Netlify deploy + live Netlify Blobs round-trip + live Supabase check not yet executed.) |
| **Mobile Responsiveness** | 4 | 5 | `overflow-x: clip`, responsive grids, bottom mobile nav, touch-friendly controls, and print rules verified in CSS/source. (-1: real Android device browser QA was not executed in this environment.) |

**Revised Honest Total: 83 / 100** *(Architecture 13 + Security 17 + Database 11 + Payment 9 + Marketplace 13 + UI/UX 8 + Performance 4 + Deployment 4 + Mobile 4 = 83 / 100)*

---

## Problems Discovered

1. **`ADMIN_PASSCODE` missing from `ENV_CATALOG` & `.env.example`** even though `server/routes.ts` actively depends on it for protected initial admin setup and admin passcode login.
2. **Unauthenticated `/auth/admin-claim` reachable in production/serverless if `ADMIN_PASSCODE` was unset** — any first visitor could claim Super Admin if a brand-new production database had zero admin rows and no `ADMIN_PASSCODE`.
3. **Raw error logging & generic `500` responses in `netlify/functions/api.ts`** (`Netlify function error:` and `Netlify sitemap error:`) and earlier in `server/routes.ts` — could leak raw driver error details in logs instead of sanitized non-secret `503` diagnostics.
4. **Live `DATABASE_URL` secret in AI Studio Preview contains literal square brackets `[ ]` around the password** (and user's previously pasted sample also contained a space after `:` and an unencoded `?`), causing `28P01` (`password authentication failed`) on `GET /api/health`.
5. **Minor inconsistency in prompt language defaults:** Section 1 lists English default / Bangla secondary, while Section 9 lists Bangla default / English secondary. Existing codebase and automated test suite enforce English default (`en`) with persisted user toggle to Bangla (`bn`).
6. **Upload limit:** Configured as 4 MB (`4 * 1024 * 1024`) rather than 5 MB to stay safely under Netlify Functions' 6 MB binary payload limit.
7. **Hero asset sizes:** Two JPEG assets in `dist/assets/` are ~713 kB and ~720 kB (conversion to WebP recommended as a future optimization).

---

## Problems Fixed in This Audit

- Restored `ADMIN_PASSCODE` to `server/env.ts` (`ENV_CATALOG`) and `.env.example` with length warning (`< 12` chars) and production guidance.
- Locked down `POST /api/auth/admin-claim` and `adminNeedsClaim` (`GET /api/auth/me`) in production/serverless deployments when `ADMIN_PASSCODE` is unset so no anonymous visitor can claim the first admin account.
- Normalized `ADMIN_PASSCODE` lookups in `server/routes.ts` via `getAppConfig().adminPasscode`.
- Added non-secret structural checks for `DATABASE_URL` (bracketed password, leading/trailing whitespace, malformed URL) inside `server/env.ts` without introducing circular imports or printing any characters.
- Updated `netlify/functions/api.ts` (sitemap and global error handler) and `server/routes.ts` (global error handler) to sanitize all errors with `sanitizeDatabaseErrorMessage` and return HTTP `503` on PostgreSQL auth/connectivity failures.
- Added `hasPasswordWhitespace` detection in `server/db.ts` and unit test coverage in `tests/verify-nexora.ts`.

---

## Remaining Issues & Untested Items

1. **External blocker:** `DATABASE_URL` in AI Studio Preview Secrets still wraps the password in `[ ]` brackets (`GET /api/health` returns `HTTP 503`). Update it with the rotated password and no brackets/extra spaces.
2. **Live Supabase PostgreSQL testing:** Schema migration, seed, auth, order placement, TrxID duplicate race check, and seller ledger have **not** been executed against the live Supabase instance yet.
3. **Live Netlify deployment & Netlify Blobs round-trip:** Function bundling passed locally via `esbuild`, but actual deployed Netlify Blobs read/write persistence across redeploys has **not** been executed.
4. **Real Android device testing:** Responsive layouts were audited in code/CSS, not visually exercised on a physical Android browser.
5. **Distributed rate limiting:** Rate limiters are currently in-memory per process/instance.
6. **Language default confirmation:** Currently `en` default (matching Section 1 and existing tests) with persisted toggle to `bn` (বাংলা). Confirm explicitly if you want the default flipped to `bn`.
7. **Bundle/image optimization:** Convert large hero JPEGs (~713–720 kB) to WebP and consider splitting `AdminDashboard` tabs into sub-chunks.
