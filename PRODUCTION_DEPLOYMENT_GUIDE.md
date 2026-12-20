# NEXORA 0.8 — Production Deployment Guide (Netlify + Supabase)

## Architecture Summary
- **Frontend:** React 19 + TypeScript + Vite static bundle published from `dist/`
- **Backend API:** Express app wrapped with `serverless-http` at `netlify/functions/api.ts` (bundled with `esbuild`, `better-sqlite3` externalized)
- **Database:** Supabase PostgreSQL via Transaction Pooler (`:6543`, `sslmode=require`)
- **Media Storage:** Netlify Blobs (`nexora-uploads` store, auto-authenticated via `connectLambda`)
- **Payments:** 100% Manual Verification (bKash, Nagad, Rocket, Bank Transfer, COD)
- **Courier:** 100% Manual Courier Management in Admin Dashboard

---

## Step 1 — Prepare Supabase PostgreSQL
1. Open your Supabase project and reset the database password if it was ever shared or exposed.
2. Copy the **Transaction Pooler** connection string (`port 6543`) from **Project Settings → Database → Connection string**.
3. Remove `[` and `]` around the password, remove any extra spaces, URL-encode special characters (or use letters and numbers only), and keep `?sslmode=require`.
4. Confirm the username matches `postgres.<project-ref>`.

See `DATABASE_SETUP_GUIDE.md` for full details.

---

## Step 2 — Configure Netlify Site Settings
The repository includes `netlify.toml` pre-configured with:
- **Build command:** `npm run build:netlify` (`tsc --noEmit && vite build`)
- **Publish directory:** `dist`
- **Functions directory:** `netlify/functions`
- **Node version:** `20`
- **Bundler:** `esbuild` (`external_node_modules = ["better-sqlite3"]`)
- **Redirects:** `/api/*`, `/uploads/*`, `/sitemap.xml`, `/robots.txt` → `/.netlify/functions/api/...`, fallback `/*` → `/index.html`
- **Security Headers:** CSP, HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, immutable cache for `/assets/*`, no-cache for `/index.html`

---

## Step 3 — Set Environment Variables in Netlify
In **Netlify → Site configuration → Environment variables**, set:
- `DATABASE_URL` *(secret)*
- `SESSION_SECRET` *(secret, 64 random hex chars)*
- `ADMIN_PASSCODE` *(secret, 12+ random chars)*
- `NODE_ENV=production`
- `APP_URL=https://your-production-domain`
- `GEMINI_API_KEY` *(optional secret — only if using AI chat)*

Do **not** set `ALLOW_SQLITE_IN_PROD=true` on Netlify.  
Do **not** set `STORAGE_PROVIDER=local-disk` on Netlify.

---

## Step 4 — Deploy & Verify Live Site
1. Push your clean repository (without `.env`, `data/`, or `.backups/`) to GitHub.
2. Connect the repo in Netlify and run the first deploy.
3. Verify live endpoints:
   - `GET https://<your-domain>/api/health` → must return `HTTP 200` with `"ok": true`, `"database": "postgres"`, `"storage": "netlify-blobs"`, `"envOk": true`, `"courierMode": "manual"`, `"paymentMode": "manual_verification"`.
   - `GET https://<your-domain>/api/bootstrap` → returns categories, payment methods, delivery zones, and settings.
   - `GET https://<your-domain>/robots.txt` and `/sitemap.xml` → return canonical `APP_URL` entries.
4. Sign in to the Admin Console using your `ADMIN_PASSCODE` (this initializes the first admin account safely on first use). Immediately configure:
   - Receiving accounts & instructions for **bKash**, **Nagad**, **Rocket**, **Bank Transfer**, and **COD**.
   - Delivery zones & charges.
   - Manual courier defaults.
5. Smoke-test:
   - Customer registration, cart, checkout with a manual TrxID (verify duplicate TrxID is rejected with `409`).
   - Seller registration, admin approval, product image upload (verify image URL loads after redeploy via Netlify Blobs).
   - Admin manual payment verification (verify approve/reject audit log) and manual courier tracking update.
   - Mobile layout on an Android phone (Chrome).

---

## Local Development vs Production Separation
| Aspect | Local Development | Netlify Production |
|---|---|---|
| Entrypoint | `npm run dev` (`server.ts`) | `netlify/functions/api.ts` |
| Database | SQLite (`data/nexora.db`) if `DATABASE_URL` unset; Postgres if set | Supabase PostgreSQL **required** (no SQLite fallback) |
| File Storage | Local disk (`data/uploads`, `data/private/receipts`) | Netlify Blobs (`nexora-uploads`) **required** |
| First Admin Setup | `ADMIN_PASSCODE` or `/api/auth/admin-claim` (dev only) | `ADMIN_PASSCODE` **required** (`/api/auth/admin-claim` blocked) |
| Cookies | `HttpOnly; SameSite=Lax` (HTTP) | `HttpOnly; Secure; SameSite=None; Partitioned` (HTTPS) |
