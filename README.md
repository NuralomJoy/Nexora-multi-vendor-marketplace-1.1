# NEXORA — Bangladesh Multi-Vendor Marketplace

**Tagline:** Shop Smart. Sell More. Grow Together.  
**Currency:** BDT (`৳`) · **Timezone:** `Asia/Dhaka` · **Default Language:** English (`en`) · **Secondary Language:** বাংলা (`bn`)

NEXORA is a hosting-independent, full-stack multi-vendor e-commerce marketplace built for Bangladesh using React 19, TypeScript, Tailwind CSS v4, Express, and a dual-dialect database layer supporting both **SQLite (`better-sqlite3`)** and **PostgreSQL (`pg`)**.

---

## Core Marketplace Architecture

- **Frontend (`src/`):** React 19 + Vite SPA with English/Bengali localization (`src/lib/i18n.ts`), dark/light theme support, Mega Menu, search/facets, product comparison, wishlist, shopping cart drawer, checkout, customer account/tracking portal, Seller Dashboard, and Admin Dashboard.
- **Backend (`server/`):** Express API router (`server/routes.ts`, `server/routesExtended.ts`), dual-dialect SQLite/PostgreSQL adapter & transactional backup/restore (`server/db.ts`), non-destructive idempotent migrations & seeding (`server/seed.ts`), HMAC session auth + role-based admin permissions (`server/auth.ts`), WebSocket + polling realtime sync (`server/realtime.ts`, `src/lib/realtime.ts`), and pluggable file storage (`server/storage.ts`).
- **Payment System (`Manual Verification` Default):**
  - Enabled by default: **bKash Personal**, **Nagad Personal**, **Rocket Personal**, **Bank Transfer (BDT)**, and **Cash on Delivery (COD)**.
  - Official merchant gateway adapters (`SSLCommerz`, tokenized APIs) remain disabled until server credentials are configured and sandbox-verified.
  - Manual payment orders start in `Pending Verification` (`pending`), use an atomic partial unique index to prevent concurrent duplicate `TrxID` reuse, store payment receipt screenshots privately (`/api/payments/receipts/:filename`), and require Admin verification before crediting seller wallets or marking orders paid.
  - **Receiving Account Safety Guard:** Both checkout and payment resubmission reject submissions against manual methods whose receiving Personal number or Bank Transfer account details have not yet been configured by Admin.

---

## Hosting-Independent Deployment Modes

NEXORA has no hard runtime lock-in to any single hosting platform. Choose either deployment topology below:

### Mode A: Persistent Node.js Server (VPS, Docker, Railway, Render, Fly.io)

Best for single-node or persistent-volume deployments with WebSocket realtime updates built in.

1. Set environment variables (see `.env.example`):
   - Set `PORT=3000` (or platform port) and `APP_URL=https://your-domain.com`.
   - Set `SESSION_SECRET` to a random 32+ character secret.
   - Omit `DATABASE_URL` to use local SQLite (`data/nexora.db`) on persistent disk, **or** provide `DATABASE_URL` for PostgreSQL.
2. Install, build, and start:
   ```bash
   npm ci
   npm run build
   NODE_ENV=production npm start
   ```
3. Mount persistent storage at `./data` (if using SQLite and local disk uploads) for `data/nexora.db`, `data/uploads/`, and `data/private/receipts/`.

### Mode B: Serverless / Auto-Scaling Containers (Vercel, Netlify, Cloud Run)

Stateless platforms require external database and object storage so writes survive across invocations:

1. **Managed PostgreSQL:** Set `DATABASE_URL` (e.g., Neon, Supabase Postgres, RDS, Cloud SQL PostgreSQL).
2. **External Object Storage:** Configure either:
   - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_STORAGE_BUCKET` (default `nexora-uploads`), **or**
   - `BLOB_READ_WRITE_TOKEN` (Vercel Blob), **or**
   - Netlify Blobs (auto-detected via `netlify/functions/api.ts`).
3. **Realtime Transport:** `src/lib/realtime.ts` automatically probes `/api/health` and falls back from WebSocket to clean background polling when running in serverless mode (`runtime === 'serverless'`).
4. **Session & Admin Protection:** Set `SESSION_SECRET` and optionally `ADMIN_PASSCODE`.

---

## Admin First-Time Setup & Manual Payment Configuration

1. **Claim Root Admin Account:** Start the app and click **Admin** in the footer/header (if `ADMIN_PASSCODE` is unset, claim the initial Admin account securely).
2. **Configure Manual Receiving Accounts:** Open **Admin Dashboard -> Settings -> Payment Methods**:
   - Enter valid 11-digit Bangladesh Personal numbers (`01[3-9]XXXXXXXX`) for **bKash Personal**, **Nagad Personal**, and **Rocket Personal**.
   - Enter Bank Name, Branch, Account Title, Account Number, and Routing Number for **Bank Transfer (BDT)**.
   - Click **Save** on each card. Checkout automatically unlocks those methods once real receiving details are saved.
3. **Approve New Seller Stores:** New sellers register with `pending` status (`seller_auto_approve = false` by default). Approve stores under **Admin Dashboard -> Sellers**.
4. **Verify Manual Payments & COD:** Open **Admin Dashboard -> Payments & Verification** to inspect TrxIDs, filter by date/status/method, open private receipts, verify/reject/refund payments, reconcile COD cash collections, and export formula-safe CSVs.

---

## Backup, Migration & Verification Commands

- **Automated Database Backup & Restore:** Export redacted JSON snapshots and run non-destructive restores from **Admin Dashboard -> Settings -> Change History**.
- **Verify Health:** `GET /api/health` returns service status, runtime mode, database dialect, and storage backend without exposing secrets.
- **Run Automated Checks:**
  ```bash
  npm run lint   # TypeScript type-check (tsc --noEmit)
  npm test       # Runs isolated integration test suite (tests/verify-nexora.ts)
  npm run build  # Builds production frontend bundle to dist/
  ```
