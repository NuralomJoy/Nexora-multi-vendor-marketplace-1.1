# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 6

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Passcode-Only Admin Sign-In | `server/routes.ts` | 848 | A legacy endpoint allowed administrator sign-in using only a shared passcode without matching an administrator email or password. | High | Fixed | Disabled the legacy passcode-only sign-in endpoint (`403`) and introduced `/api/auth/admin-login` enforcing Email + Password + Admin Passcode verification. |
| Non-Portal Admin Login Bypass | `server/routes.ts` | 1107 | Submitting administrator email and password to `/api/auth/login` without specifying `portal: 'admin'` could bypass the Admin Passcode check. | High | Fixed | Restricted `/api/auth/login` so any account with `role = 'admin'` is denied (`403`) unless verified through the 3-factor Admin Login flow. |
| Missing Per-Admin Brute-Force Lockout | `server/routes.ts` | 620 | Repeated invalid password or passcode attempts against an administrator account relied solely on IP-level rate limiting. | Medium | Fixed | Added per-admin failure tracking in `admin_security` (`failed_attempts`, `locked_until`) locking out targeted administrator sign-ins for 15 minutes after 5 consecutive invalid attempts (`429`). |
| Admin Email Change & Credential Rotation Lifecycle | `server/routes.ts` | 6406 | Administrators lacked a dedicated self-service route requiring current-password confirmation before updating admin login email, rotating their hashed Admin Passcode, or revoking active sessions. | Medium | Fixed | Added `/api/admin/security/me`, `/api/admin/security/profile` (requiring `currentPassword` on email updates), `/api/admin/security/password`, `/api/admin/security/passcode`, and `/api/admin/security/revoke-sessions`, incrementing `token_version` and storing scrypt hashes in `admin_security`. |
| Unimplemented Google OAuth Link Trigger | `server/routes.ts` | 721 | `/api/auth/me` returned `googleOAuthEnabled: true` when `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` were set even though no `/api/auth/google` route exists, exposing a broken login link. | Low | Fixed | Set `googleOAuthEnabled` to `false` until a real server-verified OAuth flow is intentionally added. |
| SSR HTML Template Replacement & DB-Failure Fallback | `server/seo.ts`, `server/serverlessApp.ts` | 1006, 169 | String replacement without callback functions could expand `$&` tokens in dynamic text, and running DB init before HTML rendering could expose JSON error responses on `/` during DB outages. | Low | Fixed | Switched all HTML meta/JSON-LD replacements to callback replacers, escaped HTML & `<` in JSON-LD (`\u003c`), and ordered HTML rendering ahead of API DB initialization so `/` degrades cleanly. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Passwords & Admin Passcodes | `server/auth.ts`, `server/routes.ts` | Both passwords and rotated/claimed Admin Passcodes are hashed server-side using random-salt `scrypt` (`timingSafeEqual` verification) and never sent to browser code or included in `dist/`. |
| Client Bundle & Backup Redaction | `server/db.ts`, `src/` | `admin_roles` and `admin_security` are excluded from `BACKUP_TABLES`, and client source (`src/`) contains zero fallback admin passcodes, passwords, or service keys. |
| Database Queries & Supabase RLS | `server/db.ts`, `supabase/admin_security_and_roles.sql`, `supabase/rls_hardening.sql` | All SQL queries use parameterized placeholders (`?` / `$1..$N`), and Row-Level Security is enabled on `admin_roles` and `admin_security` with no anonymous/public access policies. |
| Session Cookies & CSRF Defense | `server/auth.ts`, `server/index.ts` | Administrator tokens are signed with HMAC-SHA256 including `token_version`, stored in `HttpOnly; SameSite=None; Partitioned` cookies (over HTTPS), and cookie mutations check Origin/Host headers. |
| Role-Based Route Guards | `server/auth.ts`, `server/routes.ts` | Protected `/api/admin/*` endpoints verify `role = 'admin'`, active `admin_roles.is_active`, non-suspended account status, and granular feature permissions on every request. |
| Private Receipts & Order Tracking | `server/routesExtended.ts`, `server/routes.ts` | Private payment receipts require admin `payments` permission, customer ownership, or a signed `previewToken`; order tracking requires owner sign-in or matching phone digits and rate limiting. |
| Dead Asset & Bundle Hygiene | `public/`, `src/assets/images/` | Removed 5.2 MB of unreferenced screenshots from `public/assets/aistudio/` and converted oversized hero/promo JPGs to compressed WebP so production assets stay lean. |

---

## PoC Verification

### 1. Blocking Legacy Passcode-Only & Non-Portal Admin Bypasses
#### Summary
| Field | Value |
|---|---|
| Issue Type | Multi-Factor Authentication Bypass |
| Impact | High |
| Affected File | `server/routes.ts:848`, `server/routes.ts:1107` |
| Test Scenario | `POST /api/auth/admin-passcode-login` with `{ passcode: 'AdminPasscode!2026' }` and `POST /api/auth/login` with `{ identifier: 'admin@nexora.test', password: 'StrongPassword123' }` (omitting `portal` and `passcode`). |

#### How It Was Fixed
Removed the active passcode-only login handler and closed the non-portal branch in `/api/auth/login` so administrator accounts can only authenticate through 3-factor verification (`performAdminThreeFactorLogin`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/auth/admin-passcode-login` arrives at `server/routes.ts:848` | Handler logs `ADMIN_PASSCODE_BYPASS_BLOCKED` and returns HTTP `403` without issuing a token or cookie. |
| 2 | `POST /api/auth/login` with admin credentials (no `portal: 'admin'`) reaches `server/routes.ts:1107` | `row.role === 'admin'` triggers `ADMIN_LOGIN_DENIED` audit entry and returns HTTP `403`. |
| 3 | `POST /api/auth/admin-login` receives valid Admin Email + Password + Passcode (`server/routes.ts:832`) | All three factors verify via `verifyPassword` and `verifyAdminPasscodeForUser`, issuing a signed token and `HttpOnly` cookie (`200`). |

#### Conclusion
**Fix Verified** - Administrator authentication cannot bypass either password verification or Admin Passcode verification on any route.

---

### 2. Enforcing 3-Factor Validation, Brute-Force Lockout & Session Revocation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Account Lockout & Session Invalidations |
| Impact | Medium |
| Affected File | `server/routes.ts:620-710`, `server/routes.ts:6528-6588` |
| Test Scenario | Rotating passcode (`PUT /api/admin/security/passcode`), revoking sessions (`POST /api/admin/security/revoke-sessions`), replaying an earlier JWT, and submitting 5 consecutive failed logins to `POST /api/auth/admin-login`. |

#### How It Was Fixed
`performAdminThreeFactorLogin` tracks per-administrator `failed_attempts` in `admin_security`, sets a 15-minute `locked_until` timestamp upon the 5th failure, and credential rotation / session revocation increment `users.token_version` so prior tokens immediately fail server verification.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `PUT /api/admin/security/passcode` saves new scrypt `passcode_hash` (`passcode_source = 'rotated'`) and increments `token_version` | Old passcode immediately fails with `401`, and stale tokens fail `/api/admin/dashboard` with `403` (`/api/auth/me` returns `user: null`). |
| 2 | 5 consecutive failed password/passcode attempts hit `performAdminThreeFactorLogin` (`server/routes.ts:647-681`) | On attempt 5, `locked_until` is persisted (+15 min) and response returns HTTP `429`. |
| 3 | A 6th attempt using valid password + passcode arrives while locked (`server/routes.ts:626-635`) | `secState.locked_until > nowMs` rejects sign-in with HTTP `429` until cooldown expires. |

#### Conclusion
**Fix Verified** - Automated integration checks (`npm test`, all 17 checks across 15 suites passing) confirmed 3-factor enforcement, session revocation, rotated passcode verification, secret redaction, 5-attempt lockout behavior, SSR SEO escaping, API mirror integrity, and HTTP 404 handling.
