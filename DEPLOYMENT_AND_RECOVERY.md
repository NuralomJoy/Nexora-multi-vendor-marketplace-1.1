# NEXORA — Netlify Deployment, Supabase Database & Recovery Guide

NEXORA is configured for production deployment on **Netlify** (Static SPA + Netlify Functions + Netlify Blobs) backed by **Supabase PostgreSQL**.

---

## 1. Production Architecture

| Layer | Technology | Role |
| --- | --- | --- |
| **Frontend & Edge CDN** | Vite + React 19 + Tailwind CSS (`dist/`) | High-speed SPA with strict CSP (`script-src 'self'`), `X-Frame-Options: DENY`, HSTS, and immutable asset caching. |
| **Backend API** | Netlify Functions (`netlify/functions/api.ts`) wrapping Express | Handles REST API, auth cookies, `/sitemap.xml`, `/robots.txt`, and `/uploads/*` serving via `serverless-http`. |
| **Database** | **Supabase PostgreSQL** (`pg` Pool) | Stores users, stores, products, manual payment submissions, immutable account snapshots, payouts, reviews, and settings. |
| **Media Storage** | **Netlify Blobs** (`@netlify/blobs`, `nexora-uploads` store) | Stores uploaded product/brand/store assets (`products/`, `assets/`) with strong consistency; `local-disk` in local development only. |
| **Payments** | **100% Manual Verification** | Supports **bKash**, **Nagad**, **Rocket**, **Bank Transfer**, and **COD**. Transaction ID only by default (`payment_receipt_upload_enabled: false`). |

---

## 2. Build, Lint, Test & Bundle Commands

- **Node.js Engine:** `>= 20`
- **Install:** `npm ci` (or `npm install`)
- **Type Check:** `npm run lint` (`tsc --noEmit`)
- **Frontend Build:** `npm run build` (`vite build` -> outputs `dist/`)
- **Netlify Full Build:** `npm run build:netlify` (`npm run lint && npm run build`)
- **Integration Tests:** `npm test` (`tsx tests/verify-nexora.ts`)
- **Local Dev Server:** `npm start` / `npm run dev` (`tsx server.ts` on port `3000`)

---

## 3. Supabase PostgreSQL Setup Guide

1. Create a Supabase project in your nearest region (e.g. Singapore `ap-southeast-1` for lowest latency to Bangladesh).
2. Open **Project Settings -> Database -> Connection String**.
3. Copy the **Transaction Pooler** (or Session Pooler) PostgreSQL URI:
   ```env
   DATABASE_URL=postgresql://postgres.[PROJECT-REF]:[YOUR-PASSWORD]@aws-0-[REGION].pooler.supabase.com:6543/postgres?sslmode=require
   ```
   *(If your Supabase URI requires special characters in the password, URL-encode them cleanly.)*
4. Remote connections verify TLS (`rejectUnauthorized: true` by default; `DATABASE_SSL_CA` optional).
5. On the first non-health API request, `initSchema()` safely runs idempotent additive migrations recorded in `schema_migrations`:
   - `001_baseline_marketplace` — Core multi-vendor marketplace schema
   - `002_five_manual_payments` — 5 primary payment methods & COD reconciliation
   - `003_ai_pro_voice_telemetry` — NEXORA AI PRO governance, handover & telemetry
   - `004_manual_payment_trxid_snapshot` — Immutable `payment_account_snapshot` & normalized atomic unique TrxID index
   - `005_payment_review_refund_pending` — `under_review` and `refund_pending` payment review & refund workflow states
6. Verify deployment health immediately:
   - `GET https://<your-site>.netlify.app/api/health`
   - Expected HTTP `200` with `ok: true`, `database: "postgres"`, `migrationVersion: "005_payment_review_refund_pending"`, `storage: "netlify-blobs"`, and `envOk: true`.

---

## 4. Netlify Deployment Guide

1. Push the repository to GitHub (`.gitignore` excludes `.env*`, `data/`, `dist/`, `.backups/`).
2. In Netlify: **Add new site -> Import an existing project** -> select your repository.
3. Confirm build configuration from `netlify.toml`:
   - **Build command:** `npm run build:netlify` (`npm run lint && npm run build`)
   - **Publish directory:** `dist`
   - **Functions directory:** `netlify/functions`
   - **Node.js version:** `20`
4. Add environment variables in **Site configuration -> Environment variables**:
   - `DATABASE_URL` = *(Supabase PostgreSQL URI above)*
   - `SESSION_SECRET` = *(64 hex char random secret)*
   - `NODE_ENV` = `production`
   - `APP_URL` = `https://<your-site>.netlify.app` *(or your custom domain)*
   - Optional: `GEMINI_API_KEY`, `ADMIN_PASSCODE`
   - Courier & Shipping: 100% Manual Courier Management in Admin Dashboard (no Steadfast credentials required)
5. Click **Deploy site**.

---

## 5. Manual Payment Configuration Guide

1. Sign in to the **Admin Console** (if first run, claim the Admin account at the Admin Sign-In screen).
2. Navigate to **Admin -> Payments / Settings -> Payment Methods**.
3. Configure real receiving account details for each active method:
   - **bKash (`bkash`):** Enter personal/merchant receiving number + account type (`Personal` / `Merchant` / `Agent`) + customer instructions.
   - **Nagad (`nagad`):** Enter receiving number + account type + instructions.
   - **Rocket (`rocket`):** Enter receiving number + account type + instructions.
   - **Bank Transfer (`bank`):** Enter Bank Name, Branch, Account Title, Account Number, and Routing Number.
   - **Cash on Delivery (`cod`):** Toggle availability and COD delivery instructions.
4. **Transaction ID Workflow:**
   - MFS orders require a valid 11-digit Bangladeshi sender mobile number (`01[3-9]XXXXXXXX`) and a unique **Transaction ID** (`4+` chars). Duplicate TrxIDs across active submissions are rejected atomically (`HTTP 409`).
   - Bank Transfer orders require sender account number/title + bank transfer reference.
   - Payment screenshot uploads are **disabled by default** (`payment_receipt_upload_enabled: false`) and can be enabled per Admin preference.
5. Admins verify, place under review, reject (allowing customer resubmission), or issue refund-pending / refunded transitions inside **Admin -> Payments Verification Center** with full audit history (`payment_audit_logs`) and CSV export.

---

## 6. Backup, Recovery & Rollback

- **Supabase Automated Backups / PITR:** Enable automated daily database backups in Supabase Dashboard.
- **Manual SQL Backup & Restore:**
  ```bash
  pg_dump --format=custom --no-owner "$DATABASE_URL" > nexora-$(date +%F).dump
  pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" nexora-YYYY-MM-DD.dump
  ```
- **In-App Redacted Backup:** Admins can export and non-destructively restore sanitized JSON snapshots from **Admin -> Database Backup**.
- **Rollback Strategy:** Migrations `001`–`005` are strictly additive with zero destructive column drops; redeploying a previous release works seamlessly without schema breakage.
