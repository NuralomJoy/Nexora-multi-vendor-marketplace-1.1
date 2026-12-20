# NEXORA 0.8 — Environment Variables Setup Guide

All secrets remain **strictly server-side** (never prefix any secret with `VITE_`).  
**Never commit `.env` files or paste real passwords into chat or GitHub.**

---

## Final Minimal Environment Variable Table

| Variable | Status | Where to Obtain | Where to Set |
|---|---|---|---|
| `DATABASE_URL` | **Required** (Production & Preview) | Supabase Dashboard → Project Settings → Database → **Connection string → Transaction Pooler (port 6543)** | Netlify Site Environment Variables & AI Studio Secrets |
| `SESSION_SECRET` | **Required** (Production) | Generate 64 random hex chars: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` | Netlify Site Environment Variables |
| `ADMIN_PASSCODE` | **Required** (Production initial admin setup) | Choose a strong random passcode (12+ characters, letters/numbers/symbols) | Netlify Site Environment Variables |
| `NODE_ENV` | **Recommended** (Production) | Set literally to `production` | Netlify Site Environment Variables |
| `APP_URL` | **Recommended** (Production) | Your canonical public HTTPS URL (e.g. `https://your-site.netlify.app` or `https://nexora.com.bd`) | Netlify Site Environment Variables |
| `GEMINI_API_KEY` | **Optional** | Google AI Studio API Key (only needed for NEXORA AI PRO live chat/voice) | Netlify Site Environment Variables / AI Studio Secrets |

> **Auto-managed / Not Required:**
> - **Netlify Blobs:** Automatically authenticated inside Netlify Functions via `connectLambda(event)` — no storage keys needed.
> - **Manual Payments (bKash, Nagad, Rocket, Bank Transfer, COD):** No payment gateway API credentials required.
> - **Manual Courier Management:** No Steadfast or courier API keys required.
> - **Supabase Storage / Service Role Key:** Not required (`SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_URL` are unused).
> - **`DATABASE_SSL_CA`:** Not required (`sslmode=require` is preserved automatically via `buildPostgresSslConfig`).
> - **`PORT`:** Automatically supplied by Node hosting / AI Studio Preview (defaults to `3000`).
> - **`STORAGE_PROVIDER`:** Optional internal override only; Netlify Blobs is auto-detected on Netlify and local disk is used only in local non-serverless development.

---

## Exact `DATABASE_URL` Format (Supabase Transaction Pooler)

```
postgresql://postgres.<project-ref>:<url-encoded-password>@aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require
```

### Critical Formatting Checklist
- **Remove square brackets `[` and `]`** around the password (`[YOUR-PASSWORD]` is a template placeholder, not literal syntax).
- **No extra space** after the colon (`postgres.<ref>:<password>`, NOT `postgres.<ref>: <password>`).
- **URL-encode special characters** inside passwords (or generate an alphanumeric password in Supabase to avoid encoding issues):
  - `@` → `%40`
  - `?` → `%3F`
  - `#` → `%23`
  - `:` → `%3A`
  - `/` → `%2F`
  - `%` → `%25`
  - Space → `%20`
- Keep `?sslmode=require` at the end.
- **Note:** AI Studio Preview Secrets do **not** automatically transfer to Netlify. Configure the variables separately in both places.

---

## Where to Enter `DATABASE_URL` in Google AI Studio (Preview)

1. In Google AI Studio Build, open **Settings** (gear icon) → **Secrets** (Environment Variables).
2. Find the existing **`DATABASE_URL`** entry (exact key with an underscore, not `DATABASE URL`).
3. Replace its value with your new Supabase Transaction Pooler connection string:
   ```
   postgresql://postgres.PROJECT_REF:ACTUAL_PASSWORD@POOLER_HOST:6543/postgres?sslmode=require
   ```
4. Confirm there are **no square brackets `[ ]`**, **no outer quotes**, and **no extra spaces** after `:` or before `@`.
5. Save the secret and restart the preview if prompted, then verify `GET /api/health` returns `HTTP 200` with `"ok": true`.

---

## Where to Enter Variables in Netlify (Production)

1. Open **Netlify Dashboard → Your Site → Site configuration → Environment variables**.
2. Click **Add a variable → Add a single variable**.
3. Enter each key (`DATABASE_URL`, `SESSION_SECRET`, `ADMIN_PASSCODE`, `NODE_ENV`, `APP_URL`, and optionally `GEMINI_API_KEY`).
4. Mark secret variables (`DATABASE_URL`, `SESSION_SECRET`, `ADMIN_PASSCODE`, `GEMINI_API_KEY`) as **Contains secret values** and scope them to **Functions** & **Runtime** (and **All scopes** where appropriate).
5. Trigger a **Clear cache and deploy site** after updating variables so Netlify Functions load the updated environment.
