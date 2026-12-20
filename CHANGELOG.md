# CHANGELOG — NEXORA Production Upgrade

All changes preserve existing marketplace functionality, orders, users, settings, and historical records using strictly additive migrations.

## [2026-12-20] — NEXORA Premium Admin Dashboard (Dark-Navy Glassmorphism SaaS)
- **Dark-Navy Glassmorphism Admin Shell (`/src/components/AdminDashboard.tsx`, `/src/index.css`):**
  - Redesigned the Admin Dashboard on a `#050D25` ambient dark-navy canvas with electric blue (`#0066FF`), cyan (`#38BDF8`), and purple (`#7C3AED`) gradients, frosted glass panels (`nx-admin-card`), `rounded-2xl` geometry, and scoped `.nx-admin-legacy-adapt` styling across all nested tabs and `AdminSettingsCenter`.
  - Built a fixed, collapsible sidebar covering all 14 operational sections (`Dashboard`, `Products`, `Orders`, `Sellers`, `Customers`, `Categories`, `Marketing`, `Coupons`, `Analytics`, `Delivery`, `Messages`, `Reports`, `Settings`, `Revenue`) plus live count badges, `NEXORA AI PRO` upgrade card, and admin footer.
  - Added a sticky glass top navigation bar with live cross-entity **Global Search** (products, orders, customers, sellers), **Notification Center** popover, **Fullscreen** toggle, **Date Range Selector** (`Today`, `7D`, `30D`, `90D`, `Custom Date`), and **Admin Profile** dropdown.
- **Real PostgreSQL Analytics, Order Inspection & Commission Controls (`/server/routes.ts`, `/src/types.ts`, `/src/components/AdminAnalyticsCharts.tsx`, `/src/components/AdminOrderDetailModal.tsx`):**
  - Added `GET /api/admin/analytics` returning real period KPIs with period-over-period growth `%`, sparkbars, `SalesOverviewLineChart` dual spline time-series, `TopCategoriesDonutChart` category breakdown, `Order Fulfillment Pipeline`, `Payment Gateway Mix`, `Top Performing Products`, and real `Recent Activities` timeline.
  - Added `AdminOrderDetailModal` allowing one-click order inspection, line-item & seller commission breakdown, phone copy, receipt inspection, payment/order status updates, and manual courier/tracking assignment from both Overview and Orders tabs.
  - Added `PATCH /api/admin/commission-rate` (`1%–50%`, audit-logged & broadcast live) with UI controls inside Revenue & Commission, plus interactive Support Tickets Inbox (`PATCH /admin/support/tickets/:id`) and Campaigns CRUD (`/admin/campaigns`) under Marketing.
- **Verification (`/tests/verify-nexora.ts` Suite 11):** Added integration test coverage verifying RBAC guards (`403` non-admin), all analytics date ranges, and commission rate validation bounds (`13/13 checks across 11 suites passing`).

## [2026-12-20] — NEXORA Premium Authentication System
- **Four Dedicated Blue-and-White Split-Screen Portals (`/src/components/NexoraAuth.tsx`, `/src/components/NexoraAuthIllustrations.tsx`):**
  - Recreated the curved navy-blue welcome panel (`#061B59` -> `#0645D9` -> `#0875FF`) + white form card layout with custom animated Framer Motion 3D-style shopping, gift box, seller growth chart, and security laptop illustrations (respecting `prefers-reduced-motion`).
  - Implemented separate experiences for **Customer Login**, **Customer Registration**, **Seller Login & Seller Application**, and an **isolated Admin Login** portal (with zero customer/seller links exposed inside Admin access).
  - Added password show/hide toggles, live 4-bar password strength indicator, Confirm Password matching, `Remember me` identifier persistence & server session expiry, and conditional Google OAuth visibility (`googleOAuthEnabled` from `/api/auth/me`).
- **Routing & Backend Support (`/src/App.tsx`, `/src/types.ts`, `/server/auth.ts`, `/server/routes.ts`):**
  - Added dedicated auth views (`/login`, `/register`, `/seller-login`, `/seller-apply`, `/admin-login`, `/forgot-password`) and upgraded unauthenticated `/admin` and `/seller` route gates to render full-screen split-screen portals alongside seamless modal checkout/wishlist sign-in.
  - Added `storeStatus` to authenticated Seller user payloads, `confirmPassword` server validation, and Seller store slug / unambiguous phone identifier login support.

## [2026-12-20] — NEXORA 0.10 Full Production Audit, Security & Mobile UX Upgrade
- **Live PostgreSQL Schema & Health Verification:** Confirmed live Supabase Transaction Pooler connection (`006_postgres_schema_fk_order_fix`, `HTTP 200 ok: true`).
- **Bangladesh 64-District Coverage (`/src/lib/api.ts`, `CartDrawerAndCheckout.tsx`, `CustomerPortal.tsx`, `SellerDashboard.tsx`, `NexoraAiPro.tsx`, `tests/verify-nexora.ts`):**
  - Exported `BD_DISTRICTS_BY_DIVISION` covering all 64 districts across Bangladesh's 8 divisions plus `getDistrictsForDivision()`, wired `<datalist>` autocomplete to District inputs across Checkout, Saved Addresses, Seller Store Settings, and AI Order Drafts.
  - Fixed Saved Addresses bug in `CustomerPortal.tsx` where `handleAddAddress` previously stored `pDivision` as `district`; added dedicated Division selector and District field.
- **Security & CSRF Consistency (`/src/components/NexoraAiPro.tsx`):** Added `X-Requested-With: XMLHttpRequest`, `x-guest-session`, and `Authorization` Bearer headers to `/api/ai/tts` and `/api/ai/chat/stream` requests.
- **Accessibility, Heading Hierarchy & Copy Consistency (`CustomerPortal.tsx`, `AdminDashboard.tsx`, `SellerDashboard.tsx`, `NexoraAiPro.tsx`, `HeaderAndNav.tsx`, `App.tsx`):**
  - Added semantic `<h1>` heading to `CustomerPortal.tsx`.
  - Replaced remaining legacy Steadfast dispatch copy in UI labels/prompts with Manual Courier Management copy.
  - Refined `320px–390px` header spacing, `text-sm` mobile input sizing (preventing auto-zoom), search dropdown viewport bounds, and floating Compare tray placement on product pages.

## [2026-12-19] — NEXORA 0.8 Master Production Correction & Audit
- **Backup Created:** `.backups/nexora-0.8-pre-audit-backup.zip` (75 files, 3,622,774 bytes).
- **Environment Hardening (`/server/env.ts`, `/.env.example`):**
  - Restored `ADMIN_PASSCODE` to `ENV_CATALOG` and `.env.example` for protected initial admin setup and admin passcode login, with `< 12` character strength warning and production notice.
  - Added non-secret structural validation in `getEnvValidationReport()` for `DATABASE_URL` (detecting malformed URLs, bracket-wrapped `[ ]` passwords, and leading/trailing password whitespace without printing any characters).
- **First-Admin Claim Lock (`/server/routes.ts`):**
  - Disabled unauthenticated `POST /api/auth/admin-claim` and set `adminNeedsClaim: false` in `GET /api/auth/me` when running in production or serverless mode without `ADMIN_PASSCODE`, preventing unauthorized first-admin takeover.
  - Normalized `ADMIN_PASSCODE` lookups via `getAppConfig().adminPasscode`.
- **Database & Serverless Error Sanitization (`/server/db.ts`, `/server/routes.ts`, `/netlify/functions/api.ts`, `/tests/verify-nexora.ts`):**
  - Added `hasPasswordWhitespace` diagnostic check in `server/db.ts` and unit coverage in `tests/verify-nexora.ts`.
  - Updated global error handlers in both Express (`server/routes.ts`) and Netlify Functions (`netlify/functions/api.ts`, plus sitemap error log) to sanitize errors with `sanitizeDatabaseErrorMessage()` and return HTTP `503` on PostgreSQL auth/connectivity failures instead of logging raw errors or returning generic `500`.
- **Documentation Added/Updated:** `NEXORA_AUDIT_REPORT.md`, `ENV_SETUP_GUIDE.md`, `PRODUCTION_DEPLOYMENT_GUIDE.md`, `SECURITY_AUDIT.md`, `DATABASE_SETUP_GUIDE.md`, `FINAL_TEST_REPORT.md`, `CHANGELOG.md`.

## [2026-12-19] — NEXORA 0.7 Final Audit, Resilience & Netlify Readiness
- **Netlify Build & Runtime Pinning (`/netlify.toml`):** Updated Netlify build command to `npm run build:netlify` (`npm run lint && npm run build`) with `NODE_VERSION = "20"`, ensuring TypeScript checks always gate production deployments.
- **Single Authoritative Lockfile:** Removed duplicate `bun.lock` so Netlify and CI execute `npm ci` deterministically against `package-lock.json` (`0` vulnerabilities verified by `npm audit`).
- **Environment & PostgreSQL Startup Resilience (`/server/env.ts`, `/server/db.ts`, `/server.ts`, `/src/App.tsx`, `/.env.example`):**
  - Fixed `NODE_ENV=production` default in `/.env.example`.
  - Normalized accidental outer quotes and `DATABASE_URL=` / `SESSION_SECRET=` prefixes in `server/env.ts`.
  - Added credential-redacted `sanitizeDatabaseErrorMessage()` diagnostics and non-fatal dev-preview `HTTP 503` recovery guard in `/server.ts` so remote DB authentication issues never leave the local dev preview process dead while keeping production/serverless fail-closed.
  - Preserved actionable database error messages in `/src/App.tsx` notice banners.
- **Verification Expansion (`/tests/verify-nexora.ts` Suite 10):** Added automated assertions for `netlify.toml` config, Node 20 pinning, single lockfile hygiene, `NETLIFY` -> `netlify-blobs` auto-detection, `DATABASE_URL` normalization, and DB secret-redaction checks.

## [2026-12-18] — NEXORA Ultimate Upgrade (Phases 1–7)

### Phase 1: Runtime Stability & Environment Validation
- Added `/server/env.ts` with startup environment validation (`getEnvValidationReport()`, `isProductionRuntime()`, `isServerlessEnv()`).
- Updated `/vite.config.ts` to replace `__dirname` with `import.meta.dirname` (clean Vite build with zero warnings).
- Updated `/.env.example` with complete documentation for PostgreSQL, SSL CA, storage providers, session secret, Steadfast courier, optional separate bKash tokenized checkout, and `GEMINI_API_KEY`.
- Updated `/server.ts`, `/api/index.ts`, `/netlify/functions/api.ts`, `/netlify.toml`, and `/vercel.json` to validate env at startup, disable gzip compression on SSE `text/event-stream`, and permit microphone recording (`Permissions-Policy: microphone=(self)`) plus `media-src 'self' blob: data:`.

### Phase 2: Database Hardening & Safe Additive Migrations
- Enforced strict PostgreSQL mode in production/serverless (`isStrictPostgresMode()`) unless `ALLOW_SQLITE_IN_PROD=true` is explicitly set.
- Enforced verified TLS SSL on PostgreSQL connections (`rejectUnauthorized: true` + optional `DATABASE_SSL_CA`).
- Added 8 missing tables to `TABLES_WITH_ID` for PostgreSQL `RETURNING id` accuracy (`courier_shipments`, `courier_webhook_logs`, `ai_conversations`, `ai_messages`, `ai_knowledge_base`, `ai_order_requests`, `ai_admin_logs`, `ai_usage_logs`).
- Added `schema_migrations` tracking (`001_baseline_marketplace`, `002_five_manual_payments`, `003_ai_pro_voice_telemetry`).
- Added `ai_usage_logs` table and additive columns on `ai_conversations`, `ai_messages`, and `support_tickets` (`conversation_id`, `assigned_admin_id`, `assigned_admin_name`, `ai_paused`, `internal_note`, `context_summary`, `resolution_rating`, `resolution_comment`).
- Safely widened `ai_order_requests` CHECK constraints on both PostgreSQL and SQLite to allow `('cod', 'bkash', 'nagad', 'rocket', 'bank')`.
- Added `checkDatabaseHealth()` and included `ai_usage_logs` in backup/restore tables.

### Phase 3: Storage Reliability
- Added explicit `STORAGE_PROVIDER` selection in `/server/storage.ts`.
- Implemented missing `vercel-blob` read path and fixed `supabase-storage` private receipt deletion.

### Phase 4: Five Manual & COD Payment Methods Restored
- Restored exactly 5 active primary payment methods in `/server/seed.ts` (idempotent upserts; removed destructive `DELETE FROM payment_methods`):
  1. **bKash Personal** (Manual Verification)
  2. **Nagad Personal** (Manual Verification)
  3. **Rocket Personal** (Manual Verification)
  4. **Bank Transfer** (Manual Verification)
  5. **Cash on Delivery (COD)**
- Kept official merchant gateways (`sslcommerz`, bKash Tokenized Checkout) separate and disabled until configured.
- Added `isMfsPaymentCode()` and extended manual config checks across `/server/payments.ts`, `/server/routes.ts`, `/server/routesExtended.ts`, `/src/lib/api.ts`, `/src/types.ts`, `/src/components/CartDrawerAndCheckout.tsx`, `/src/components/CustomerPortal.tsx`, and `/src/components/SellerDashboard.tsx`.
- Fixed AI order conversion in `/server/routesCourierAi.ts` so `payment_submissions` records the actual selected method instead of hardcoding `'bkash'`.

### Phase 5: Performance, SEO & Media Audit
- Verified dynamic `/sitemap.xml` and `/robots.txt` using `APP_URL`, and verified hero eager/priority loading & below-the-fold lazy loading in `/src/components/HomeView.tsx`.
- Documented 7 unreferenced screenshot PNGs in `public/assets/aistudio/` (~1.7 MB) as safe optional cleanup candidates (not deleted automatically).

### Phase 6: System Health & Support Handover
- Upgraded `GET /api/health` to report live DB ping latency, migration version, env validation status, Gemini/Steadfast readiness, and `paymentMode: 'manual_verification'` (returns HTTP 503 if DB ping fails).
- Added System Health & Migrations status strip to Admin Dashboard Overview.
- Enhanced `PATCH /admin/support/tickets/:id` with admin assignment, internal notes, and `aiPaused` synchronization.

### Phase 7: NEXORA AI PRO — Advanced EN/BN/Banglish Text + Voice
- Rebuilt `/server/nexoraAi.ts` with separate `v1` and `v1beta` Gemini clients (`User-Agent: 'aistudio-build'`, `store: false`), 12-step grounded reasoning pipeline, Banglish normalization, 11 issue categories + urgency + missing-info detection, live DB grounding across products, stores, delivery zones, orders/Steadfast, payments, returns, FAQs, and KB articles.
- Added SSE streaming (`POST /api/ai/chat/stream`), Gemini STT (`gemini-3.5-transcribe` via `POST /api/ai/transcribe`), Gemini TTS (`gemini-3.8-flash-lite-tts` via `POST /api/ai/tts`), first-open bilingual language gate (`POST /api/ai/language`), agent availability (`GET /api/ai/agent-availability`), ticket feedback with ownership validation (`POST /api/ai/tickets/:id/feedback`), and 30-second duplicate AI order draft guard.
- Added Admin AI Governance switches (`PATCH /api/admin/ai/settings`), live usage/cost/quality telemetry (`GET /api/admin/ai/analytics`), and conversation handover pause/resume controls (`PATCH /api/admin/ai/conversations/:id/pause`). No API key fields are exposed in UI.
- Upgraded `/src/components/NexoraAiPro.tsx` with language selection, SSE streaming + Stop/Copy/Retry, voice input with editable preview & confirmation checkbox before order submission, TTS playback with auto-read toggle & barge-in interruption, 5-method order draft form, handover banner, and 1–5 star ticket rating.
- Fixed Admin Dashboard AI module list rendering bug (`ADMIN_AI_MODULES` string array & `res.summary`).

### Verification
- Expanded `/tests/verify-nexora.ts` to cover all 5 payment methods, disabled `sslcommerz` guard, health & `schema_migrations`, SSE streaming, EN/BN/Banglish, 30s duplicate AI order guard, Nagad AI order draft, governance switches, analytics telemetry, handover pause/resume, and ticket rating ownership checks.

## [2026-12-18] — Production Transformation Audit & Hardening Pass
- **Centralized Environment Config (`/server/env.ts`):** Added authoritative `ENV_CATALOG` classifying every variable (`required_production`, `hosting_specific`, `optional_service`, `optional_gateway`, `development_only`), typed `getAppConfig()`, and secret-free `getSanitizedEnvSummary()`. Updated `/server/db.ts` to delegate serverless/prod/URL checks to `./env.ts` and updated `/server.ts` to abort production startup on **any** required env validation error (`!envReport.ok`).
- **Environment Setup Guide (`/ENV_SETUP_GUIDE.md`):** Documented minimal 4-var production setup, hosting-specific storage options, optional services, and explicit confirmation that manual payments require zero merchant gateway credentials.
- **5-Method Admin Settings & Bank Details UI (`/src/components/AdminSettingsCenter.tsx`, `/src/components/AdminDashboard.tsx`, `/index.html`):** Updated stale "bKash and COD" copy and hardcoded `"bKash"` labels to accurately reflect all 5 primary methods (`bKash Personal`, `Nagad Personal`, `Rocket Personal`, `Bank Transfer`, `COD`), and added structured Bank Transfer fields (`bankName`, `branchName`, `accountTitle`, `accountNumber`, `routingNumber`) wired to `PUT /api/admin/payment-methods/:id`.
- **PostgreSQL Relative Datetime Fix (`/server/db.ts`, `/server/routesCourierAi.ts`):** Added `datetime('now', '+/-N unit')` -> PostgreSQL `INTERVAL` translation in `translateSqlForPostgres()` and replaced SQLite-only `datetime('now', '-30 seconds')` in the AI order duplicate guard with a DB-agnostic UTC cutoff parameter.
- **Expanded Integration Tests (`/tests/verify-nexora.ts` Suite 8):** Added end-to-end checkout -> pending -> Admin verify tests for Nagad Personal, Rocket Personal, and Bank Transfer; Seller B order-item mutation isolation; Seller payment verification RBAC block; CSRF cross-site cookie mutation rejection (403); centralized env fail-safe & secret redaction checks; and PostgreSQL SQL translator verification.

## [2026-12-18] — Transaction-ID-Only Manual Payments, Account Snapshots & Hosting-Neutral Guide
- **Transaction ID Only Workflow (Default OFF Screenshot Upload):** Added `payment_receipt_upload_enabled: false` in `/server/settingsDefaults.ts`, enforced HTTP `403` on `POST /api/payments/upload-receipt` when disabled (keeping `GET /api/payments/receipts/:fileName` alive for legacy records), ignored incoming `paymentReceiptUrl` on checkout/resubmission when disabled, hid upload controls in `CartDrawerAndCheckout.tsx` and `CustomerPortal.tsx`, and added an Admin toggle in `AdminSettingsCenter.tsx`.
- **Immutable Receiving Account Snapshots (`004_manual_payment_trxid_snapshot`):** Added `payment_account_snapshot` column to `orders` and `payment_submissions` on PostgreSQL and SQLite, populated atomically on order creation and payment resubmission so changing Admin receiving accounts never alters historical orders.
- **Full 6-Status Manual Payment Lifecycle & Filter Repair (`005_payment_review_refund_pending`):** Added `under_review` and `refund_pending` statuses across PostgreSQL/SQLite schemas, partial unique TrxID index (`pending`, `under_review`, `verified`, `refund_pending`), bilingual i18n labels, Admin endpoints (`POST /api/admin/payments/:submissionId/review`, `POST /api/admin/payments/:submissionId/refund-pending`), Admin Orders dropdown, Customer badge styling, and fixed Admin Payment Center filters (`bKash Personal`, `Nagad Personal`, `Rocket Personal`, `Bank Transfer`) plus historical receiving-account snapshot display per row.
- **Hosting-Neutral Guide (`/DEPLOYMENT_AND_RECOVERY.md`):** Added provider-neutral Node/Container/Serverless compatibility matrix, PostgreSQL setup, migration & rollback strategy, and backup/restore commands.

