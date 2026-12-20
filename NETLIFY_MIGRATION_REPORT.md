# NEXORA — Netlify Production Architecture & Migration Report

**Project:** NEXORA Bangladesh Multi-Vendor Marketplace (`BDT ৳`)  
**Default Language / Theme:** English (`en`) with live `BN / EN` switcher; Light color palette (`#F7F8FA` background, `#FFFFFF` cards, `#1746A2` primary, `#2563EB` secondary, `#F97316` orange accent)  
**Target Stack:** Netlify (Static SPA + Functions + Blobs) + Supabase PostgreSQL + 100% Manual Payments

---

## 1. Completed Architecture

- **Netlify Serverless API Function (`netlify/functions/api.ts`)**:
  - Wraps `createApiRouter()` with `serverless-http` (`binary: ['image/*', 'multipart/form-data', 'application/octet-stream']`).
  - Handles `/robots.txt`, `/sitemap.xml`, `/uploads/products/:filename`, `/uploads/:filename`, and `/api/*`.
  - Binds Netlify Blobs (`connectLambda(event)`) and initializes PostgreSQL schema + seed data (`001`–`005_payment_review_refund_pending`) lazily on non-health requests.
  - Enforces strict security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy` with `script-src 'self'`).
- **Supabase PostgreSQL + Local Dev SQLite Layer (`server/db.ts`)**:
  - Uses `pg` Pool when `DATABASE_URL` is configured (full PostgreSQL DDL + parameterized `$1, $2` queries + TLS enforcement).
  - Fails closed with `HTTP 503` (`DatabaseNotConfiguredError`) on Netlify/production when `DATABASE_URL` is unset — silent SQLite fallback is disabled in production and serverless runtimes.
- **Netlify Blobs Storage Adapter (`server/storage.ts`)**:
  - Uses `@netlify/blobs` (`nexora-uploads` store, `consistency: 'strong'`) on Netlify, and `data/uploads/` / `data/private/receipts/` in local Node dev.
  - Enforces magic-byte validation (`validateImageMagicBytes`) and pixel dimension bounds (`validateImageDimensionsLimit`, max `4096x4096px`).
  - All unused Vercel (`api/index.ts`, `BLOB_READ_WRITE_TOKEN`) and Supabase Storage (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) dependencies have been removed.
- **100% Manual Payment Verification (`bKash`, `Nagad`, `Rocket`, `Bank Transfer`, `COD`)**:
  - Stores receiving numbers and bank transfer instructions in PostgreSQL via Admin Settings, snapshots receiving account details immutably on each order, enforces atomic unique Transaction ID deduplication, and keeps screenshot uploads disabled by default (`payment_receipt_upload_enabled: false`).
- **Real-Time Fallback (`src/lib/realtime.ts`)**:
  - Probes `/api/health` (`realtime: 'ws' | 'polling'`) and switches cleanly to visibility-aware polling on Netlify Functions while supporting live WebSockets on persistent Node hosts.

---

## 2. Deployment & Operator Prerequisites

Before going live on Netlify:
1. Provision a **Supabase PostgreSQL** database and set `DATABASE_URL` in Netlify environment variables.
2. Generate and set a 64-char random `SESSION_SECRET`.
3. Set `NODE_ENV=production` and `APP_URL=https://<your-site>.netlify.app`.
4. Deploy with Netlify (`npm run build:netlify`, Node `20`, publish `dist`, functions `netlify/functions`).
5. Claim the Admin account, configure real receiving numbers/bank details in **Admin -> Settings -> Payment Methods**, and confirm `GET /api/health` returns `"ok": true`, `"database": "postgres"`, `"storage": "netlify-blobs"`, and `"migrationVersion": "005_payment_review_refund_pending"`.
