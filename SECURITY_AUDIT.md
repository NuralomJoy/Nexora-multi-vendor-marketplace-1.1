# NEXORA 0.8 — Security Audit

**Audit Date:** 2026-12-19  
**Scope:** Authentication, RBAC, secrets handling, database safety, manual payments, file uploads, headers, CSRF/rate limiting, and serverless error handling.

---

## Controls Verified

### 1. Secrets & Environment Handling
- All secrets (`DATABASE_URL`, `SESSION_SECRET`, `ADMIN_PASSCODE`, `GEMINI_API_KEY`) are read **only server-side**.
- Frontend bundle check (`dist/`) confirmed **zero** occurrences of `SESSION_SECRET`, `ADMIN_PASSCODE`, `GEMINI_API_KEY`, or removed courier credentials.
- `.env` is ignored and absent from the workspace; only `.env.example` with blank placeholders is tracked.
- `sanitizeDatabaseErrorMessage()` redacts `postgres://` / `postgresql://` URLs and emits only structural diagnostics (e.g., bracketed password, leading/trailing whitespace, pooler username missing `.`) without revealing any password characters.
- Both `server/routes.ts` and `netlify/functions/api.ts` global error handlers now sanitize database errors before logging and return HTTP `503` on connectivity/auth failures.

### 2. Authentication & Session Security
- Passwords hashed with Node `crypto.scryptSync` using per-user 16-byte random salt and verified with `crypto.timingSafeEqual`.
- Sessions use HMAC-SHA256 signed tokens with server-side secret (`SESSION_SECRET` required `>= 32` chars in production), expiration capped at `<= 168h`, and `token_version` revocation support.
- Cookies set `HttpOnly`, `Path=/`, `Max-Age`, and on HTTPS add `Secure; SameSite=None; Partitioned`.
- `ADMIN_PASSCODE` verified via SHA-256 + `crypto.timingSafeEqual`.
- **Fixed in 0.8 audit:** `POST /api/auth/admin-claim` and `adminNeedsClaim` (`GET /api/auth/me`) are now **blocked in production and serverless runtimes** when `ADMIN_PASSCODE` is unset, preventing unauthorized first-admin takeover on public deployments.

### 3. RBAC & Multi-Vendor Isolation
- 19 granular admin permission keys (`orders`, `products`, `categories`, `sellers`, `customers`, `payouts`, `commissions`, `delivery`, `coupons`, `reviews`, `payments`, `fraud`, `reports`, `audit`, `content`, `settings`, `admins`, `support`, `ai_pro`).
- Admin endpoints enforce role and permission middleware independently.
- Seller endpoints verify store ownership so Seller A cannot read, edit, or delete Seller B's products, orders, images, or wallet data (verified in integration test suites 2, 8, and 9).

### 4. Manual Payment Verification Security
- No automatic payment gateway keys or webhooks exist in the codebase.
- Server validates payment method status, receiving account snapshot, and allowed status transitions (`pending`, `under_review`, `rejected`, `approved`, `refund_pending`, `refunded`).
- Atomic partial unique index prevents duplicate transaction ID race conditions (`201` + `409` verified in test suite 4).
- Private payment receipts are denied on public `/uploads/receipts/*` (`403`) and served only through authenticated `/api/payments/receipts/:filename` with authorization checks.
- All payment reviews are logged in `payment_audit_logs`.

### 5. Upload Security (Netlify Blobs / Local Dev)
- `multer.memoryStorage()` avoids writing temporary files to serverless disk.
- Limit: **4 MB max per file** (chosen to fit safely below Netlify Functions' 6 MB binary payload limit) and max 10 files per product request.
- Magic-byte signature checks validate JPG, PNG, WEBP, AVIF (and optional ICO for favicons) — spoofed MIME headers are rejected.
- Image dimension validation rejects corrupt images or images exceeding `4096 × 4096 px`.
- Key segment sanitizer blocks path traversal (`..`, `/`, `\`, non-alphanumeric chars).
- Base64 database storage is avoided; files persist in Netlify Blobs (`nexora-uploads`).

### 6. Headers, CSP & Injection Protection
- CSP configured in both `netlify.toml` and `netlify/functions/api.ts`: `default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security`, `Permissions-Policy`.
- SQL queries are parameterized; CSV exports neutralize formula-injection prefixes (`=`, `+`, `-`, `@`).

---

## Remaining Security Recommendations
1. **Rotate the previously pasted Supabase password** and update `DATABASE_URL` in both AI Studio Secrets and Netlify without brackets `[ ]` or extra spaces.
2. **Set a strong `ADMIN_PASSCODE` (12+ chars)** and **`SESSION_SECRET` (64 hex chars)** in Netlify production.
3. **Distributed rate limiting:** Current rate limiters are in-memory per runtime instance; consider an edge/KV-backed limiter (e.g., Upstash Redis or Netlify Edge rate limiting) if traffic scales significantly.
4. **External penetration test:** Perform a manual security review against the deployed live Netlify URL once Supabase is connected.
