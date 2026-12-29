import crypto from 'crypto';
import express from 'express';
import multer from 'multer';
import { checkDatabaseHealth, db, DatabaseNotConfiguredError, type DbExecutor, exportDatabaseBackupSnapshot, isServerlessRuntime, restoreDatabaseBackupSnapshot, sanitizeDatabaseErrorMessage } from './db.ts';
import { getAppConfig, getConfiguredDatabaseUrlSource, getEnvValidationReport, isProductionRuntime } from './env.ts';
import {
  ADMIN_PERMISSION_KEYS,
  ADMIN_ROLE_PRESETS,
  attachUser,
  clearSessionCookie,
  GUEST_COOKIE_NAME,
  hashPassword,
  hashPasswordAsync,
  isSafeAssetOrHttpUrl,
  loadUserById,
  logActivity,
  parseAdminPermissions,
  parseCookies,
  requireAdmin,
  requireAdminPermission,
  requireAuth,
  requireSeller,
  setGuestCookie,
  setSessionCookie,
  signToken,
  verifyPassword,
  verifyPasswordAsync,
} from './auth.ts';
import {
  awardOrderCompletionLoyalty,
  buildReferralCode,
  creditLoyaltyPoints,
  evaluateOrderFraud,
  recordOrderSellerLedgerCredit,
  recordOrderSellerLedgerRefundDebit,
  recordPaymentAuditLog,
} from './marketplaceHelpers.ts';
import {
  isMfsPaymentCode,
  validateManualPaymentMethodConfigured,
} from './payments.ts';
import { registerExtendedMarketplaceRoutes } from './routesExtended.ts';
import { registerCourierAndAiRoutes } from './routesCourierAi.ts';
import { invalidateAiReadCache } from './nexoraAi.ts';
import { getPerformanceSnapshot, recordWebVitals } from './perfMonitor.ts';
import { registerFacebookSyncRoutes } from './routesFacebookSync.ts';
import { registerCommerceHubRoutes } from './routesCommerceHub.ts';
import { registerUpgradeRoutes } from './routesUpgrades.ts';
import {
  generateTicketCode,
  normalizeTicketCategory,
  normalizeTicketPriority,
  recalculateRanksForOrder,
} from './marketplaceUpgrades.ts';
import {
  PRODUCT_LIFECYCLE_STATUSES,
  type ProductLifecycleStatus,
  registerCentralProductManagerRoutes,
} from './routesProductManager.ts';
import { broadcastOrderChange, broadcastProductEvent, broadcastPublicEvent } from './realtime.ts';
import {
  ALLOWED_SETTINGS_KEYS,
  DEFAULT_SITE_SETTINGS,
  getAllSettingsMap,
  getPublicSettingsMap,
} from './settingsDefaults.ts';
import {
  deleteUploadedFile,
  getStorageBackendName,
  sanitizeReceiptFilename,
  saveUploadedFile,
  StorageNotConfiguredError,
  validateImageDimensionsLimit,
  validateImageMagicBytes,
} from './storage.ts';

class HttpError extends Error {
  public readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }
}

function asyncHandler(
  fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>
): express.RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function normalizeBangladeshPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('8801') && digits.length === 13) {
    return digits.slice(2);
  }
  if (digits.startsWith('1') && digits.length === 10) {
    return `0${digits}`;
  }
  return digits;
}

function isValidBangladeshPhone(raw: string): boolean {
  return /^01[3-9]\d{8}$/.test(normalizeBangladeshPhone(raw));
}

function isValidGuestSessionId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{12,128}$/.test(id);
}

function parsePositiveIntId(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function escapeSqlLike(raw: string): string {
  return String(raw || '').replace(/[\\%_]/g, '\\$&');
}

function stripPublicProductInternals<T extends Record<string, unknown>>(row: T): T {
  const copy = { ...row };
  delete (copy as Record<string, unknown>).source_reference;
  delete (copy as Record<string, unknown>).fb_post_id;
  delete (copy as Record<string, unknown>).rejection_reason;
  delete (copy as Record<string, unknown>).reviewed_by;
  delete (copy as Record<string, unknown>).reviewed_at;
  delete (copy as Record<string, unknown>).fb_caption_en;
  delete (copy as Record<string, unknown>).fb_caption_bn;
  delete (copy as Record<string, unknown>).fb_post_url;
  delete (copy as Record<string, unknown>).fb_page_name;
  delete (copy as Record<string, unknown>).fb_posted_at;
  delete (copy as Record<string, unknown>).fb_post_count;
  return copy;
}

function isCouponExpired(expiresAt: unknown): boolean {
  const str = String(expiresAt || '').trim();
  if (!str) return false;
  const parsedMs = /^\d{4}-\d{2}-\d{2}$/.test(str) ? Date.parse(`${str}T23:59:59.999Z`) : Date.parse(str);
  return Number.isFinite(parsedMs) && parsedMs < Date.now();
}

async function fetchEnrichedProductById(productId: number): Promise<Record<string, unknown> | undefined> {
  return (await db.get(`SELECT p.*, c.name as category_name, c.slug as category_slug,
              s.name as store_name, s.slug as store_slug, s.verified as store_verified,
              s.description as store_description, s.division as store_division, s.rating_avg as store_rating,
              COALESCE((
                SELECT SUM(oi.quantity)
                FROM order_items oi
                JOIN orders o ON o.id = oi.order_id
                WHERE oi.product_id = p.id AND o.order_status != 'cancelled' AND o.payment_status != 'refunded'
              ), 0) as sold_count
       FROM products p
       JOIN categories c ON c.id = p.category_id
       JOIN stores s ON s.id = p.store_id
       WHERE p.id = ?`, productId)) as Record<string, unknown> | undefined;
}

function detectImageFormat(buf: Buffer): { ext: 'jpg' | 'png' | 'webp' | 'avif'; mime: string } | null {
  const detected = validateImageMagicBytes(buf, { allowIco: false });
  if (!detected || detected.ext === 'ico') return null;
  return detected as { ext: 'jpg' | 'png' | 'webp' | 'avif'; mime: string };
}

function detectAssetFormat(buf: Buffer): { ext: 'jpg' | 'png' | 'webp' | 'avif' | 'ico'; mime: string } | null {
  return validateImageMagicBytes(buf, { allowIco: true });
}

function isManagedUploadUrl(url: string): boolean {
  const clean = String(url || '').trim();
  return clean.startsWith('/uploads/products/');
}

function sanitizeProductImagesList(
  images: unknown,
  fallbackImageUrl?: unknown
): { ok: true; urls: string[] } | { ok: false; error: string } {
  let rawList: string[] = [];
  if (Array.isArray(images)) {
    rawList = images.map((item) => String(item || '').trim()).filter(Boolean);
  } else if (typeof fallbackImageUrl === 'string' && fallbackImageUrl.trim()) {
    rawList = [fallbackImageUrl.trim()];
  }

  const deduped: string[] = [];
  for (const url of rawList) {
    if (url.startsWith('data:')) {
      return { ok: false, error: 'Base64 images cannot be stored in the product database. Upload image files instead.' };
    }
    if (!isSafeAssetOrHttpUrl(url)) {
      return { ok: false, error: 'Invalid image path or URL protocol.' };
    }
    if (!deduped.includes(url)) {
      deduped.push(url);
    }
  }
  if (deduped.length > 10) {
    return { ok: false, error: 'Maximum 10 images are allowed per product.' };
  }
  return { ok: true, urls: deduped };
}

function extractProductImageUrls(productRow: Record<string, unknown> | undefined): string[] {
  if (!productRow) return [];
  const urls = new Set<string>();
  const main = String(productRow.image_url || '').trim();
  if (main) urls.add(main);
  try {
    const parsed = JSON.parse(String(productRow.gallery_json || '[]'));
    if (Array.isArray(parsed)) {
      for (const u of parsed) {
        const s = String(u || '').trim();
        if (s) urls.add(s);
      }
    }
  } catch {
    // ignore invalid json
  }
  return Array.from(urls);
}

async function cleanupUnusedProductImageFiles(urls: string[]): Promise<void> {
  for (const url of urls) {
    const clean = String(url || '').trim();
    if (!isManagedUploadUrl(clean)) continue;
    const likePattern = `%${escapeSqlLike(clean)}%`;
    const refRow = await db.get(
      "SELECT id FROM products WHERE image_url = ? OR gallery_json LIKE ? ESCAPE '\\' LIMIT 1",
      clean,
      likePattern
    );
    if (refRow) continue;
    await deleteUploadedFile(clean);
  }
}

const productImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 4 * 1024 * 1024,
    files: 10,
  },
});

const profileAvatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 4 * 1024 * 1024,
    files: 1,
  },
});

async function getOrderStoreIds(orderId: number): Promise<number[]> {
  const rows = (await db.all('SELECT DISTINCT store_id FROM order_items WHERE order_id = ?', orderId)) as Array<{ store_id: number }>;
  return rows.map((r) => r.store_id);
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getEffectiveUnitPrice(sellingPrice: number, discountPercent: number): number {
  if (!discountPercent || discountPercent <= 0) return sellingPrice;
  return Math.max(1, Math.round(sellingPrice * (1 - discountPercent / 100)));
}

async function getStoreFinancials(storeId: number, executor: DbExecutor = db) {
  const rows = (await executor.all(`SELECT oi.line_total, oi.commission_amount, oi.seller_earning, o.payment_status, o.order_status
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE oi.store_id = ?`, storeId)) as Array<{
    line_total: number;
    commission_amount: number;
    seller_earning: number;
    payment_status: string;
    order_status: string;
  }>;

  let grossSales = 0;
  let platformCommission = 0;
  let netEarnings = 0;
  let pendingEarnings = 0;
  let verifiedEarnings = 0;

  for (const r of rows) {
    if (r.order_status === 'cancelled' || r.payment_status === 'failed' || r.payment_status === 'refunded') {
      continue;
    }
    grossSales += r.line_total;
    platformCommission += r.commission_amount;
    netEarnings += r.seller_earning;
    if (r.payment_status === 'verified' && r.order_status === 'delivered') {
      verifiedEarnings += r.seller_earning;
    } else {
      pendingEarnings += r.seller_earning;
    }
  }

  const payoutRows = (await executor.get("SELECT COALESCE(SUM(amount), 0) as total FROM payouts WHERE store_id = ? AND status IN ('pending', 'approved', 'paid')", storeId)) as { total: number };

  const paidRows = (await executor.get("SELECT COALESCE(SUM(amount), 0) as total FROM payouts WHERE store_id = ? AND status = 'paid'", storeId)) as { total: number };

  const availableBalance = Math.max(0, verifiedEarnings - payoutRows.total);

  return {
    grossSales,
    platformCommission,
    netEarnings,
    pendingEarnings,
    verifiedEarnings,
    totalPaidOut: paidRows.total,
    reservedPayouts: payoutRows.total,
    availableBalance,
  };
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function getAdminSessionHours(): Promise<number> {
  const settings = await getAllSettingsMap();
  const hrs = Number(settings.admin_session_hours || 168);
  return Math.min(168, Math.max(1, Number.isFinite(hrs) ? hrs : 168));
}

interface RateBucket {
  timestamps: number[];
}

function createRateLimiter(options: { windowMs: number; max: number; keyPrefix: string; message: string }) {
  const memoryBuckets = new Map<string, RateBucket>();
  let lastDbPruneAt = 0;

  const checkMemory = (key: string, now: number): boolean => {
    const cutoff = now - options.windowMs;
    const bucket = memoryBuckets.get(key) || { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    if (bucket.timestamps.length >= options.max) {
      memoryBuckets.set(key, bucket);
      return false;
    }
    bucket.timestamps.push(now);
    if (memoryBuckets.size > 2000) {
      memoryBuckets.clear();
    }
    memoryBuckets.set(key, bucket);
    return true;
  };

  return async (req: express.Request, res: express.Response, next: express.NextFunction): Promise<void> => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 80);
    const now = Date.now();
    const bucketSlot = Math.floor(now / options.windowMs);
    const key = `${options.keyPrefix}:${ip}:${bucketSlot}`;
    const resetAt = (bucketSlot + 1) * options.windowMs;

    try {
      await db.run(
        `INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET count = rate_limits.count + 1, reset_at = excluded.reset_at`,
        key,
        resetAt
      );
      const row = await db.get<{ count: number }>('SELECT count FROM rate_limits WHERE key = ?', key);
      if (now - lastDbPruneAt > 60_000) {
        lastDbPruneAt = now;
        db.run('DELETE FROM rate_limits WHERE reset_at < ?', now).catch(() => {});
      }
      if ((row?.count || 0) > options.max) {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil((resetAt - now) / 1000))));
        res.status(429).json({ error: options.message });
        return;
      }
      next();
    } catch {
      // Fallback to in-memory limiter when DB is unavailable (e.g. unconfigured preview mode)
      if (!checkMemory(`${options.keyPrefix}:${ip}`, now)) {
        res.setHeader('Retry-After', String(Math.ceil(options.windowMs / 1000)));
        res.status(429).json({ error: options.message });
        return;
      }
      next();
    }
  };
}

async function recalculateProductRating(productId: number): Promise<void> {
  const agg = (await db.get("SELECT AVG(rating) as avg_rating, COUNT(*) as cnt FROM reviews WHERE product_id = ? AND status = 'approved'", productId)) as { avg_rating: number | null; cnt: number };
  (await db.run("UPDATE products SET rating_avg = ?, review_count = ?, updated_at = datetime('now') WHERE id = ?", agg.cnt > 0 ? Math.round((agg.avg_rating || 0) * 10) / 10 : 0,
    agg.cnt,
    productId));
}

const PUBLIC_CACHE_TTL_MS = 20_000;
const PUBLIC_CACHE_MAX_ENTRIES = 250;
const publicResponseCache = new Map<string, { expiresAt: number; payload: unknown }>();
const ALLOWED_PRODUCTS_CACHE_PARAMS = [
  'q',
  'category',
  'subcategory',
  'brand',
  'store',
  'minPrice',
  'maxPrice',
  'minRating',
  'minDiscount',
  'inStock',
  'hasDiscount',
  'freeDelivery',
  'condition',
  'flag',
  'sort',
  'page',
  'limit',
  'includeFacets',
] as const;

function buildCanonicalProductsCacheKey(query: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const key of ALLOWED_PRODUCTS_CACHE_PARAMS) {
    const val = String(query[key] ?? '').trim();
    if (val) sp.set(key, val);
  }
  return `products:${sp.toString()}`;
}

function getPublicCached<T>(key: string): T | undefined {
  const entry = publicResponseCache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    publicResponseCache.delete(key);
    return undefined;
  }
  return entry.payload as T;
}

function setPublicCached(key: string, payload: unknown, ttlMs = PUBLIC_CACHE_TTL_MS): void {
  if (publicResponseCache.size >= PUBLIC_CACHE_MAX_ENTRIES) {
    publicResponseCache.clear();
  }
  publicResponseCache.set(key, { expiresAt: Date.now() + ttlMs, payload });
}

let adminSetupCache: { expiresAt: number; realAdminExists: boolean; dbPasscodeConfigured: boolean } | null = null;
const ADMIN_SETUP_CACHE_TTL_MS = 30_000;

function invalidateAdminSetupCache(): void {
  adminSetupCache = null;
}

function invalidatePublicCache(): void {
  publicResponseCache.clear();
  invalidateAiReadCache();
  invalidateAdminSetupCache();
}

export function computePopularCategories(
  categories: Array<Record<string, unknown>>,
  settings: Record<string, unknown>
): Array<Record<string, unknown>> {
  if (settings.popular_categories_enabled === false) {
    return [];
  }
  const sections = Array.isArray(settings.homepage_sections) ? (settings.homepage_sections as Array<{ key?: string; enabled?: boolean }>) : [];
  const secEntry = sections.find((s) => s?.key === 'popular_categories');
  if (secEntry && secEntry.enabled === false) {
    return [];
  }

  const rawLimit = Number(settings.popular_categories_limit ?? 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(10, Math.max(1, Math.floor(rawLimit))) : 10;
  const autoRank = settings.popular_categories_auto_rank !== false;

  const visible = categories.filter((c) => Number(c.is_visible ?? 1) === 1);

  if (autoRank) {
    const withProducts = visible.filter((c) => Number(c.product_count || 0) > 0);
    const pool = withProducts.length > 0 ? withProducts : visible;
    return pool
      .sort((a, b) => {
        const countDiff = Number(b.product_count || 0) - Number(a.product_count || 0);
        if (countDiff !== 0) return countDiff;
        const featDiff = Number(b.is_featured || 0) - Number(a.is_featured || 0);
        if (featDiff !== 0) return featDiff;
        const sortDiff = Number(a.sort_order || 0) - Number(b.sort_order || 0);
        if (sortDiff !== 0) return sortDiff;
        const nameDiff = String(a.name || '').localeCompare(String(b.name || ''));
        if (nameDiff !== 0) return nameDiff;
        return Number(a.id || 0) - Number(b.id || 0);
      })
      .slice(0, limit);
  }

  const featured = visible.filter((c) => Number(c.is_featured || 0) === 1);
  const pool = featured.length > 0 ? featured : visible;
  return pool
    .sort((a, b) => {
      const sortDiff = Number(a.sort_order || 0) - Number(b.sort_order || 0);
      if (sortDiff !== 0) return sortDiff;
      const countDiff = Number(b.product_count || 0) - Number(a.product_count || 0);
      if (countDiff !== 0) return countDiff;
      return Number(a.id || 0) - Number(b.id || 0);
    })
    .slice(0, limit);
}

function setPublicCacheHeaders(res: express.Response, maxAge = 30, swr = 120): void {
  res.removeHeader('Pragma');
  res.removeHeader('Expires');
  res.setHeader('Cache-Control', `public, max-age=${maxAge}, stale-while-revalidate=${swr}`);
}

const SOLD_COUNT_SUBQUERY = `LEFT JOIN (
  SELECT oi.product_id, COALESCE(SUM(oi.quantity), 0) AS sold_qty
  FROM order_items oi
  JOIN orders o ON o.id = oi.order_id
  WHERE o.order_status != 'cancelled' AND o.payment_status != 'refunded'
  GROUP BY oi.product_id
) sc ON sc.product_id = p.id`;

export function createApiRouter() {
  const router = express.Router();
  const apiBurstLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 600,
    keyPrefix: 'api',
    message: 'Too many requests. Please slow down and try again shortly.',
  });
  const authLimiter = createRateLimiter({
    windowMs: 10 * 60_000,
    max: 40,
    keyPrefix: 'auth',
    message: 'Too many authentication attempts. Please wait a few minutes and try again.',
  });
  const trackLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    max: 30,
    keyPrefix: 'track',
    message: 'Too many order tracking lookups. Please try again in a few minutes.',
  });
  const orderLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    max: 20,
    keyPrefix: 'order',
    message: 'Too many order submissions. Please wait a moment before trying again.',
  });
  const aiAssistantLimiter = createRateLimiter({
    windowMs: 10 * 60_000,
    max: 60,
    keyPrefix: 'ai-prod-assist',
    message: 'Too many AI product assistant requests. Please wait a moment and try again.',
  });

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });
  router.use(apiBurstLimiter);
  router.use(attachUser);
  router.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.on('finish', () => {
        if (
          res.statusCode < 400 &&
          !req.path.startsWith('/cart') &&
          !req.path.startsWith('/wishlist') &&
          !req.path.startsWith('/addresses') &&
          !req.path.startsWith('/notifications') &&
          !req.path.startsWith('/auth/login')
        ) {
          invalidatePublicCache();
        }
      });
    }
    next();
  });

  router.get('/health', asyncHandler(async (_req, res) => {
    const dbHealth = await checkDatabaseHealth();
    const envReport = getEnvValidationReport();
    const statusCode = dbHealth.ok ? 200 : 503;
    res.status(statusCode).json({
      ok: dbHealth.ok,
      service: 'nexora-marketplace',
      runtime: isServerlessRuntime() ? 'serverless' : 'node',
      realtime: isServerlessRuntime() ? 'polling' : 'ws',
      database: dbHealth.dialect,
      databaseEnvSource: getConfiguredDatabaseUrlSource() || 'none',
      dbLatencyMs: dbHealth.latencyMs,
      migrationVersion: dbHealth.migrationVersion,
      dbError: dbHealth.ok ? undefined : dbHealth.error,
      storage: getStorageBackendName(),
      envOk: envReport.ok,
      envWarnings: envReport.warnings.length,
      envErrors: envReport.errors.length,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      courierMode: 'manual',
      paymentMode: 'manual_verification',
      timestamp: new Date().toISOString(),
    });
  }));

  function timingSafePasscodeEqual(suppliedPasscode: string, expectedPasscode: string): boolean {
    const digestInput = crypto.createHash('sha256').update(suppliedPasscode).digest();
    const digestExpected = crypto.createHash('sha256').update(expectedPasscode).digest();
    return crypto.timingSafeEqual(digestInput, digestExpected);
  }

  async function verifyAdminPasscodeForUser(
    userId: number | null,
    suppliedPasscode: string
  ): Promise<{ ok: boolean; unconfigured?: boolean }> {
    const envPass = getAppConfig().adminPasscode;
    if (envPass) {
      return { ok: timingSafePasscodeEqual(suppliedPasscode, envPass) };
    }
    if (userId) {
      const secRow = await db.get<{ passcode_hash?: string }>(
        'SELECT passcode_hash FROM admin_security WHERE user_id = ? LIMIT 1',
        userId
      );
      const dbHash = String(secRow?.passcode_hash || '').trim();
      if (dbHash) {
        return { ok: await verifyPasswordAsync(suppliedPasscode, dbHash) };
      }
    }
    return { ok: false, unconfigured: true };
  }

  async function getRealAdminCount(
    executor: { get: <T = Record<string, unknown>>(sql: string, ...params: unknown[]) => Promise<T | undefined> } = db
  ): Promise<number> {
    const row = await executor.get<{ c: number }>(
      `SELECT COUNT(*) as c
       FROM users u
       LEFT JOIN admin_security s ON s.user_id = u.id
       WHERE u.role = 'admin'
         AND NOT (u.email LIKE 'admin+%@nexora.local' AND COALESCE(s.password_updated_at, '') = '')`
    );
    return Number(row?.c || 0);
  }

  async function performAdminLogin(
    req: express.Request,
    res: express.Response,
    params: { email?: string; identifier?: string; password?: string; passcode?: string; rememberMe?: boolean }
  ): Promise<void> {
    const rawEmail = String(params.email || params.identifier || '').trim().toLowerCase();
    const password = String(params.password || '');
    const passcode = String(params.passcode || '').trim();

    if (!rawEmail || !EMAIL_REGEX.test(rawEmail)) {
      res.status(400).json({ error: 'Valid Admin Email (Gmail) is required.' });
      return;
    }
    if (!password || password.length > 128) {
      res.status(400).json({ error: 'Admin Password is required.' });
      return;
    }
    if (!passcode || passcode.length > 128) {
      res.status(400).json({ error: 'Admin Passcode is required.' });
      return;
    }

    type AdminCandidateRow = {
      id: number;
      name: string;
      email: string;
      password_hash: string;
      role: 'customer' | 'seller' | 'admin';
      token_version?: number;
      is_suspended?: number;
      role_active?: number;
    };

    const matchedUser = await db.get<AdminCandidateRow>(
      `SELECT u.id, u.name, u.email, u.password_hash, u.role, u.token_version, u.is_suspended, COALESCE(ar.is_active, 1) AS role_active
       FROM users u
       LEFT JOIN admin_roles ar ON ar.user_id = u.id
       WHERE LOWER(u.email) = ?
       LIMIT 1`,
      rawEmail
    );

    if (!matchedUser) {
      await logActivity(null, rawEmail, 'guest', 'ADMIN_LOGIN_FAILED', 'auth', rawEmail, 'Unknown admin email');
      res.status(401).json({ error: 'Invalid Admin Email or Password.' });
      return;
    }

    if (matchedUser.role !== 'admin') {
      await logActivity(matchedUser.id, matchedUser.name, matchedUser.role, 'ADMIN_LOGIN_DENIED', 'auth', String(matchedUser.id), 'Non-admin account attempted admin login');
      res.status(403).json({ error: 'Access denied. Only authorized Administrator accounts can sign in here.' });
      return;
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const secState = await db.get<{ failed_attempts?: number; locked_until?: string }>(
      'SELECT failed_attempts, locked_until FROM admin_security WHERE user_id = ? LIMIT 1',
      matchedUser.id
    );

    if (secState?.locked_until) {
      const lockMs = Date.parse(secState.locked_until);
      if (Number.isFinite(lockMs) && lockMs > nowMs) {
        const retryMins = Math.max(1, Math.ceil((lockMs - nowMs) / 60000));
        await logActivity(matchedUser.id, matchedUser.name, 'admin', 'ADMIN_LOGIN_LOCKED', 'user', String(matchedUser.id), `Locked for ${retryMins}m`);
        res.status(429).json({
          error: `Too many failed admin login attempts. Try again in ${retryMins} minute${retryMins === 1 ? '' : 's'}.`,
        });
        return;
      }
    }

    const recordAdminFailure = async (reason: string, responseStatus: number, responseMessage: string): Promise<void> => {
      const prevLockExpired = secState?.locked_until && Date.parse(secState.locked_until) <= nowMs;
      const prevFails = prevLockExpired ? 0 : Number(secState?.failed_attempts || 0);
      const nextFails = prevFails + 1;
      const nextLockedUntil = nextFails >= 5 ? new Date(nowMs + 15 * 60 * 1000).toISOString() : '';

      await db.run(
        `INSERT INTO admin_security (user_id, failed_attempts, locked_until, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           failed_attempts = excluded.failed_attempts,
           locked_until = excluded.locked_until,
           updated_at = excluded.updated_at`,
        matchedUser.id,
        nextFails,
        nextLockedUntil,
        nowIso
      );
      await logActivity(matchedUser.id, matchedUser.name, 'admin', 'ADMIN_LOGIN_FAILED', 'user', String(matchedUser.id), reason);
      if (nextLockedUntil) {
        res.status(429).json({
          error: 'Too many failed admin login attempts. Admin login has been locked for 15 minutes.',
        });
        return;
      }
      res.status(responseStatus).json({ error: responseMessage });
    };

    if (!(await verifyPasswordAsync(password, matchedUser.password_hash))) {
      await recordAdminFailure('Invalid admin password', 401, 'Invalid Admin Email or Password.');
      return;
    }

    if (Number(matchedUser.is_suspended || 0) === 1) {
      res.status(403).json({ error: 'The administrator account is currently suspended.' });
      return;
    }
    if (Number(matchedUser.role_active ?? 1) === 0) {
      res.status(403).json({ error: 'Administrator role access is currently disabled.' });
      return;
    }

    const passcodeCheck = await verifyAdminPasscodeForUser(matchedUser.id, passcode);
    if (passcodeCheck.unconfigured) {
      res.status(503).json({
        error: 'Admin Passcode is not configured on the server. Set ADMIN_PASSCODE in server environment variables.',
      });
      return;
    }

    if (!passcodeCheck.ok) {
      await recordAdminFailure('Invalid admin passcode', 401, 'Invalid Admin Passcode.');
      return;
    }

    const clientIp = String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 80);
    await db.run(
      `INSERT INTO admin_security (user_id, failed_attempts, locked_until, last_login_at, last_login_ip, updated_at)
       VALUES (?, 0, '', ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         failed_attempts = 0,
         locked_until = '',
         last_login_at = excluded.last_login_at,
         last_login_ip = excluded.last_login_ip,
         updated_at = excluded.updated_at`,
      matchedUser.id,
      nowIso,
      clientIp,
      nowIso
    );

    const user = (await loadUserById(matchedUser.id))!;
    const adminHours = await getAdminSessionHours();
    const sessionHours = params.rememberMe === false ? Math.min(12, adminHours) : adminHours;
    const token = await signToken(user.id, 'admin', sessionHours, matchedUser.token_version ?? 1);
    setSessionCookie(req, res, token, sessionHours, { isSessionCookie: params.rememberMe === false });
    await logActivity(user.id, user.name, 'admin', 'ADMIN_LOGIN', 'user', String(user.id), 'Signed in via 3-factor Admin Email + Password + Passcode');
    res.json({ token, user });
  }

  // ==================== AUTH ROUTES ====================
  router.get('/auth/me', asyncHandler(async (req, res) => {
    const hasEnvPasscode = Boolean(getAppConfig().adminPasscode);
    let realAdminExists = false;
    let dbPasscodeConfigured = false;
    if (adminSetupCache && adminSetupCache.expiresAt > Date.now()) {
      realAdminExists = adminSetupCache.realAdminExists;
      dbPasscodeConfigured = adminSetupCache.dbPasscodeConfigured;
    } else {
      const [realAdminCount, dbPasscodeRow] = await Promise.all([
        getRealAdminCount(),
        db.get<{ c: number }>("SELECT COUNT(*) as c FROM admin_security WHERE passcode_hash <> ''"),
      ]);
      realAdminExists = realAdminCount > 0;
      dbPasscodeConfigured = Number(dbPasscodeRow?.c || 0) > 0;
      adminSetupCache = {
        expiresAt: Date.now() + ADMIN_SETUP_CACHE_TTL_MS,
        realAdminExists,
        dbPasscodeConfigured,
      };
    }
    const adminPasscodeConfigured = hasEnvPasscode || dbPasscodeConfigured;
    const strictAdminInit = isProductionRuntime() || isServerlessRuntime();
    // Google OAuth redirect handler (/api/auth/google) is not implemented; keep disabled to avoid a broken 404 link.
    const googleOAuthEnabled = false;
    res.json({
      user: req.user || null,
      adminNeedsClaim: !realAdminExists && !hasEnvPasscode && !strictAdminInit,
      adminNeedsSetup: !realAdminExists && (hasEnvPasscode || !strictAdminInit),
      adminHasEnvPasscode: hasEnvPasscode,
      adminPasscodeConfigured,
      googleOAuthEnabled,
    });
  }));

  router.post('/auth/admin-claim', authLimiter, asyncHandler(async (req, res) => {
    const envPass = getAppConfig().adminPasscode;
    const hasEnvPasscode = Boolean(envPass);
    const strictAdminInit = isProductionRuntime() || isServerlessRuntime();
    if (!hasEnvPasscode && strictAdminInit) {
      res.status(403).json({
        error: 'Unauthenticated first-admin setup is disabled in production. Configure ADMIN_PASSCODE in server environment variables.',
      });
      return;
    }

    const { name, email, password, passcode } = (req.body || {}) as {
      name?: string;
      email?: string;
      password?: string;
      passcode?: string;
    };
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPasscode = String(passcode || '').trim();
    if (
      !name?.trim() ||
      !EMAIL_REGEX.test(cleanEmail) ||
      !password ||
      password.length < 8 ||
      password.length > 128 ||
      cleanPasscode.length < 8 ||
      cleanPasscode.length > 128
    ) {
      res.status(400).json({
        error: 'Name, valid email, password (8-128 chars), and Admin Passcode (8-128 chars) are required.',
      });
      return;
    }

    if (hasEnvPasscode && !timingSafePasscodeEqual(cleanPasscode, envPass)) {
      res.status(401).json({ error: 'Invalid Admin Passcode.' });
      return;
    }

    const pwHash = await hashPasswordAsync(password);
    const passcodeHash = hasEnvPasscode ? '' : await hashPasswordAsync(cleanPasscode);
    const passcodeSource = hasEnvPasscode ? 'env' : 'claim';
    const nowIso = new Date().toISOString();
    let userId = 0;

    await db.transaction(async (tx) => {
      if (db.dialect === 'postgres') {
        await tx.get('SELECT pg_advisory_xact_lock(904201)');
      }
      const realAdmins = await getRealAdminCount(tx);
      if (realAdmins > 0) {
        throw new HttpError(409, 'Primary admin account has already been claimed.');
      }
      const existingByEmail = await tx.get<{ id: number }>(
        'SELECT id FROM users WHERE LOWER(email) = ?',
        cleanEmail
      );
      if (existingByEmail) {
        throw new HttpError(409, 'Email is already registered.');
      }

      const placeholderAdmin = await tx.get<{ id: number }>(
        `SELECT u.id
         FROM users u
         LEFT JOIN admin_security s ON s.user_id = u.id
         WHERE u.role = 'admin'
           AND u.email LIKE 'admin+%@nexora.local'
           AND COALESCE(s.password_updated_at, '') = ''
         ORDER BY u.id ASC
         LIMIT 1`
      );

      if (placeholderAdmin) {
        userId = placeholderAdmin.id;
        await tx.run(
          'UPDATE users SET name = ?, email = ?, username = ?, password_hash = ?, division = ?, district = ? WHERE id = ?',
          name.trim(),
          cleanEmail,
          'admin',
          pwHash,
          'Dhaka',
          'Dhaka',
          userId
        );
      } else {
        const result = await tx.run(
          'INSERT INTO users (name, email, username, phone, password_hash, role, division, district, admin_label, admin_permissions) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          name.trim(),
          cleanEmail,
          'admin',
          '',
          pwHash,
          'admin',
          'Dhaka',
          'Dhaka',
          'Super Admin',
          '["*"]'
        );
        userId = Number(result.lastInsertRowid);
      }

      await tx.run(
        `INSERT INTO profiles (user_id, full_name, email, phone)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           full_name = excluded.full_name,
           email = excluded.email`,
        userId,
        name.trim(),
        cleanEmail,
        ''
      );
      await tx.run(
        `INSERT INTO admin_roles (user_id, role_name, permissions_json, is_active)
         VALUES (?, 'Super Admin', '["*"]', 1)
         ON CONFLICT(user_id) DO NOTHING`,
        userId
      );
      await tx.run(
        `INSERT INTO admin_security (user_id, passcode_hash, passcode_source, passcode_updated_at, password_updated_at, last_login_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           passcode_hash = excluded.passcode_hash,
           passcode_source = excluded.passcode_source,
           passcode_updated_at = excluded.passcode_updated_at,
           password_updated_at = excluded.password_updated_at,
           last_login_at = excluded.last_login_at,
           updated_at = excluded.updated_at`,
        userId,
        passcodeHash,
        passcodeSource,
        hasEnvPasscode ? '' : nowIso,
        nowIso,
        nowIso,
        nowIso
      );
    });

    invalidateAdminSetupCache();
    const user = (await loadUserById(userId))!;
    const adminHours = await getAdminSessionHours();
    const token = await signToken(userId, 'admin', adminHours);
    setSessionCookie(req, res, token, adminHours);
    await logActivity(userId, user.name, 'admin', 'ADMIN_CLAIMED', 'user', String(userId), `Primary admin initialized (${cleanEmail})`);
    res.status(201).json({ token, user });
  }));

  router.post('/auth/admin-login', authLimiter, asyncHandler(async (req, res) => {
    const { email, identifier, password, passcode, rememberMe } = (req.body || {}) as {
      email?: string;
      identifier?: string;
      password?: string;
      passcode?: string;
      rememberMe?: boolean;
    };
    await performAdminLogin(req, res, {
      email,
      identifier,
      password,
      passcode,
      rememberMe,
    });
  }));

  router.post('/auth/admin-passcode-login', authLimiter, asyncHandler(async (req, res) => {
    const { email, identifier, password, passcode, rememberMe } = (req.body || {}) as {
      email?: string;
      identifier?: string;
      password?: string;
      passcode?: string;
      rememberMe?: boolean;
    };
    await performAdminLogin(req, res, {
      email,
      identifier,
      password,
      passcode,
      rememberMe,
    });
  }));

  router.post('/auth/register', authLimiter, asyncHandler(async (req, res) => {
    const { name, email, phone, password, confirmPassword, role, storeName, storeDescription, division, district, referralCode } = (req.body || {}) as {
      name?: string;
      email?: string;
      phone?: string;
      password?: string;
      confirmPassword?: string;
      role?: string;
      storeName?: string;
      storeDescription?: string;
      division?: string;
      district?: string;
      referralCode?: string;
    };

    if (String(role || '').trim().toLowerCase() === 'admin') {
      res.status(403).json({ error: 'Administrator accounts cannot be publicly registered.' });
      return;
    }

    const settings = await getAllSettingsMap();
    const targetRole = role === 'seller' ? 'seller' : 'customer';

    if (targetRole === 'customer' && settings.allow_customer_registration === false) {
      res.status(403).json({ error: 'Customer self-registration is currently paused by marketplace administration.' });
      return;
    }
    if (targetRole === 'seller' && settings.seller_registration_enabled === false) {
      res.status(403).json({ error: 'New seller registrations are currently paused by marketplace administration.' });
      return;
    }

    const cleanName = String(name || '').trim().slice(0, 120);
    const cleanEmail = String(email || '').trim().toLowerCase();
    const rawPhone = String(phone || '').trim();
    if (cleanName.length < 2 || !EMAIL_REGEX.test(cleanEmail) || !password || password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Name (min 2 characters), valid email, and password (6-128 characters) are required.' });
      return;
    }
    if (confirmPassword !== undefined && password !== String(confirmPassword)) {
      res.status(400).json({ error: 'Password and confirm password do not match.' });
      return;
    }
    if (rawPhone && !isValidBangladeshPhone(rawPhone)) {
      res.status(400).json({ error: 'Please enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX).' });
      return;
    }
    const cleanPhone = rawPhone ? normalizeBangladeshPhone(rawPhone) : '';

    const cleanStoreName = String(storeName || '').trim().slice(0, 120);
    if (targetRole === 'seller' && cleanStoreName.length < 2) {
      res.status(400).json({ error: 'Store name (min 2 characters) is required for seller registration.' });
      return;
    }

    const existing = (await db.get('SELECT id FROM users WHERE LOWER(email) = LOWER(?)', cleanEmail));
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const cleanReferralInput = String(referralCode || '').trim().toUpperCase();
    let referrerUser: { id: number; name: string } | undefined;
    if (cleanReferralInput && targetRole === 'customer') {
      referrerUser = await db.get<{ id: number; name: string }>(
        'SELECT id, name FROM users WHERE UPPER(referral_code) = ? AND is_suspended = 0 LIMIT 1',
        cleanReferralInput
      );
      if (!referrerUser) {
        res.status(400).json({ error: 'Referral code was not found. Leave blank or check the code.' });
        return;
      }
    }

    const pwHash = await hashPasswordAsync(password);
    const initialStoreStatus = settings.seller_auto_approve === false ? 'pending' : 'active';
    let createdUserId = 0;

    try {
      await db.transaction(async (tx) => {
        const resUser = (await tx.run(
          'INSERT INTO users (name, email, phone, password_hash, role, division, district, referred_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          cleanName,
          cleanEmail,
          cleanPhone,
          pwHash,
          targetRole,
          String(division || 'Dhaka').trim().slice(0, 60) || 'Dhaka',
          String(district || division || 'Dhaka').trim().slice(0, 60) || 'Dhaka',
          referrerUser?.id ?? null
        ));
        createdUserId = Number(resUser.lastInsertRowid);
        const ownRefCode = buildReferralCode(createdUserId);
        await tx.run('UPDATE users SET referral_code = ? WHERE id = ?', ownRefCode, createdUserId);
        await tx.run(
          'INSERT INTO profiles (user_id, full_name, email, phone) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO NOTHING',
          createdUserId,
          cleanName,
          cleanEmail,
          cleanPhone
        );

        if (referrerUser && targetRole === 'customer' && settings.loyalty_enabled !== false) {
          const bonusPts = Math.max(10, Number(settings.referral_bonus_points ?? 50));
          const welcomePts = Math.max(5, Math.round(bonusPts / 2));
          await tx.run(
            "INSERT INTO referrals (referrer_user_id, referred_user_id, referral_code, bonus_points, status) VALUES (?, ?, ?, ?, 'pending')",
            referrerUser.id,
            createdUserId,
            cleanReferralInput,
            bonusPts
          );
          await creditLoyaltyPoints(tx, {
            userId: createdUserId,
            delta: welcomePts,
            reason: `Referral welcome bonus (${cleanReferralInput})`,
          });
        }

        if (targetRole === 'seller') {
          const baseSlug = slugify(cleanStoreName) || `store-${createdUserId}`;
          const slugExists = (await tx.get('SELECT id FROM stores WHERE slug = ?', baseSlug));
          const finalSlug = slugExists ? `${baseSlug}-${createdUserId}` : baseSlug;
          (await tx.run('INSERT INTO stores (owner_user_id, name, slug, description, division, district, verified, status) VALUES (?, ?, ?, ?, ?, ?, 0, ?)', createdUserId,
            cleanStoreName,
            finalSlug,
            String(storeDescription || '').trim().slice(0, 1000),
            String(division || 'Dhaka').trim().slice(0, 60) || 'Dhaka',
            String(district || division || 'Dhaka').trim().slice(0, 60) || 'Dhaka',
            initialStoreStatus));

          if (settings.notify_new_seller !== false) {
            (await tx.run('INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)', 'admin',
              initialStoreStatus === 'pending' ? 'New Seller Store Pending Approval' : 'New Seller Registered',
              `${cleanStoreName} (${cleanEmail}) registered as a marketplace vendor.`));
          }
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/unique|constraint/i.test(msg)) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }
      throw err;
    }

    const user = (await loadUserById(createdUserId))!;
    const token = await signToken(createdUserId, user.role);
    setSessionCookie(req, res, token, 168);
    await logActivity(createdUserId, user.name, user.role, 'USER_REGISTERED', 'user', String(createdUserId), `Registered as ${user.role}`);
    res.status(201).json({ token, user });
  }));

  router.post('/auth/login', authLimiter, asyncHandler(async (req, res) => {
    const { email, identifier, password, rememberMe, portal } = (req.body || {}) as {
      email?: string;
      identifier?: string;
      password?: string;
      rememberMe?: boolean;
      portal?: 'customer' | 'seller' | 'admin';
    };
    if (portal === 'admin') {
      res.status(403).json({
        error: 'Administrator accounts must sign in through the Admin Login portal with Admin Passcode.',
      });
      return;
    }
    const rawIdentifier = String(email || identifier || '').trim();
    if (!rawIdentifier || !password || password.length > 128) {
      res.status(400).json({ error: 'Email or username and password are required.' });
      return;
    }
    const cleanIdentifier = rawIdentifier.toLowerCase();
    type LoginUserRow = {
      id: number;
      password_hash: string;
      role: 'customer' | 'seller' | 'admin';
      token_version?: number;
      is_suspended?: number;
    };

    let row = (await db.get(
      'SELECT id, password_hash, role, token_version, is_suspended FROM users WHERE LOWER(email) = ?',
      cleanIdentifier
    )) as LoginUserRow | undefined;

    if (!row && !cleanIdentifier.includes('@')) {
      const usernameMatch = (await db.get(
        "SELECT id, password_hash, role, token_version, is_suspended FROM users WHERE LOWER(username) = ? AND username <> '' LIMIT 1",
        cleanIdentifier
      )) as LoginUserRow | undefined;
      if (usernameMatch) {
        row = usernameMatch;
      } else if (cleanIdentifier === 'admin') {
        const adminMatches = (await db.all(
          "SELECT id, password_hash, role, token_version, is_suspended FROM users WHERE role = 'admin' LIMIT 2"
        )) as LoginUserRow[];
        if (adminMatches.length === 1) {
          row = adminMatches[0];
        }
      } else {
        // Allow unique store slug lookup for Seller Username sign-in
        const slugMatch = (await db.get(
          `SELECT u.id, u.password_hash, u.role, u.token_version, u.is_suspended
           FROM users u
           JOIN stores s ON s.owner_user_id = u.id
           WHERE LOWER(s.slug) = ?
           LIMIT 1`,
          cleanIdentifier
        )) as LoginUserRow | undefined;
        if (slugMatch) {
          row = slugMatch;
        } else if (isValidBangladeshPhone(rawIdentifier)) {
          const cleanPhone = normalizeBangladeshPhone(rawIdentifier);
          const phoneMatches = (await db.all(
            'SELECT id, password_hash, role, token_version, is_suspended FROM users WHERE phone = ? LIMIT 2',
            cleanPhone
          )) as LoginUserRow[];
          if (phoneMatches.length === 1) {
            row = phoneMatches[0];
          }
        }
      }
    }

    if (!row || !(await verifyPasswordAsync(password, row.password_hash))) {
      if (row?.role === 'admin') {
        await logActivity(row.id, cleanIdentifier, row.role, 'ADMIN_LOGIN_FAILED', 'auth', String(row.id), 'Failed login attempt');
      }
      res.status(401).json({ error: 'Invalid credentials. Check your email/username and password.' });
      return;
    }

    if (Number(row.is_suspended || 0) === 1) {
      res.status(403).json({ error: 'Your account has been suspended by marketplace administration. Please contact support.' });
      return;
    }

    if (portal === 'seller' && row.role !== 'seller') {
      res.status(403).json({ error: 'This portal is restricted to Seller accounts.' });
      return;
    }
    if (row.role === 'admin') {
      await logActivity(row.id, cleanIdentifier, row.role, 'ADMIN_LOGIN_DENIED', 'auth', String(row.id), 'Admin account attempted login without Admin Passcode');
      res.status(403).json({ error: 'Administrator accounts must sign in through the Admin Login portal with Admin Passcode.' });
      return;
    }

    const user = (await loadUserById(row.id))!;
    const adminHours = user.role === 'admin' ? await getAdminSessionHours() : 168;
    const sessionHours = user.role === 'admin' ? (rememberMe === false ? Math.min(12, adminHours) : adminHours) : rememberMe === false ? 12 : 168;
    const token = await signToken(user.id, user.role, sessionHours, row.token_version ?? 1);
    setSessionCookie(req, res, token, sessionHours, { isSessionCookie: rememberMe === false });
    if (user.role === 'admin') {
      await logActivity(user.id, user.name, 'admin', 'ADMIN_LOGIN', 'user', String(user.id), 'Signed in via admin credentials');
    }
    res.json({ token, user });
  }));

  router.post('/auth/logout', asyncHandler(async (req, res) => {
    if (req.user?.role === 'admin') {
      await logActivity(req.user.id, req.user.name, 'admin', 'ADMIN_LOGOUT', 'user', String(req.user.id), 'Signed out');
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  }));

  router.post('/auth/forgot-password', authLimiter, asyncHandler(async (req, res) => {
    const { email, resetCode, newPassword } = (req.body || {}) as { email?: string; resetCode?: string; newPassword?: string };
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanCode = String(resetCode || '').trim().toUpperCase();
    if (!EMAIL_REGEX.test(cleanEmail) || !cleanCode || !newPassword || newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'Valid email, Admin-issued reset code, and a new password (6-128 chars) are required.' });
      return;
    }
    const row = (await db.get("SELECT id, role FROM users WHERE LOWER(email) = LOWER(?) AND role != 'admin'", cleanEmail)) as
      | { id: number; role: string }
      | undefined;

    if (!row) {
      res.status(400).json({ error: 'Invalid or expired password reset code.' });
      return;
    }

    const tokenHash = crypto.createHash('sha256').update(cleanCode).digest('hex');
    const nowIso = new Date().toISOString();
    const tokenRow = (await db.get(
      "SELECT id, expires_at FROM password_reset_tokens WHERE user_id = ? AND token_hash = ? AND used_at = '' ORDER BY id DESC LIMIT 1",
      row.id,
      tokenHash
    )) as { id: number; expires_at: string } | undefined;

    if (!tokenRow || tokenRow.expires_at < nowIso) {
      res.status(400).json({ error: 'Invalid or expired password reset code. Contact marketplace support to obtain a fresh code.' });
      return;
    }

    const nextPwHash = await hashPasswordAsync(newPassword);
    await db.transaction(async (tx) => {
      await tx.run('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', nextPwHash, row.id);
      await tx.run('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?', nowIso, tokenRow.id);
    });
    res.json({ ok: true, message: 'Password updated successfully. You may now sign in.' });
  }));

  const formatProfileResponse = (user: NonNullable<express.Request['user']>) => ({
    user_id: user.id,
    full_name: user.name,
    email: user.email,
    phone: user.phone,
    gender: user.gender || '',
    date_of_birth: user.date_of_birth || '',
    address: user.address || '',
    avatar_url: user.avatar_url || '',
    division: user.division,
    district: user.district,
    updated_at: user.updated_at || '',
  });

  const getProfileHandler = asyncHandler(async (req, res) => {
    const freshUser = await loadUserById(req.user!.id);
    if (!freshUser) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ user: freshUser, profile: formatProfileResponse(freshUser) });
  });

  router.get('/auth/profile', requireAuth, getProfileHandler);
  router.get('/profile', requireAuth, getProfileHandler);

  const updateProfileHandler = asyncHandler(async (req, res) => {
    const body = req.body as {
      name?: string;
      full_name?: string;
      email?: string;
      phone?: string;
      gender?: string;
      date_of_birth?: string;
      address?: string;
      division?: string;
      district?: string;
      currentPassword?: string;
    };

    const cleanName = String(body.full_name ?? body.name ?? '').trim().slice(0, 120);
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }

    const targetEmail =
      body.email !== undefined ? String(body.email || '').trim().toLowerCase() : req.user!.email;
    if (!EMAIL_REGEX.test(targetEmail) || targetEmail.length > 160) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (targetEmail !== req.user!.email.toLowerCase()) {
      if (req.user!.role === 'admin') {
        const pwRow = await db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', req.user!.id);
        if (!body.currentPassword || !pwRow || !verifyPassword(String(body.currentPassword), pwRow.password_hash)) {
          res.status(401).json({ error: 'Current password is required to change your administrator email.' });
          return;
        }
      }
      const emailOwner = await db.get('SELECT id FROM users WHERE LOWER(email) = ? AND id != ? LIMIT 1', targetEmail, req.user!.id);
      if (emailOwner) {
        res.status(409).json({ error: 'This email address is already linked to another account.' });
        return;
      }
    }

    const rawPhone = body.phone !== undefined ? String(body.phone || '').trim() : req.user!.phone;
    if (rawPhone && !isValidBangladeshPhone(rawPhone)) {
      res.status(400).json({ error: 'Please enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX).' });
      return;
    }
    const normalizedPhone = rawPhone ? normalizeBangladeshPhone(rawPhone) : '';

    const rawGender =
      body.gender !== undefined ? String(body.gender || '').trim().toLowerCase() : String(req.user!.gender || '');
    const allowedGenders = new Set(['', 'male', 'female', 'other', 'prefer_not_to_say']);
    if (!allowedGenders.has(rawGender)) {
      res.status(400).json({ error: 'Invalid gender selection.' });
      return;
    }

    const rawDob =
      body.date_of_birth !== undefined ? String(body.date_of_birth || '').trim() : String(req.user!.date_of_birth || '');
    if (rawDob) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDob)) {
        res.status(400).json({ error: 'Date of birth must be formatted as YYYY-MM-DD.' });
        return;
      }
      const parsedDob = new Date(`${rawDob}T00:00:00.000Z`);
      const todayIso = new Date().toISOString().slice(0, 10);
      if (
        Number.isNaN(parsedDob.getTime()) ||
        parsedDob.toISOString().slice(0, 10) !== rawDob ||
        rawDob < '1900-01-01' ||
        rawDob > todayIso
      ) {
        res.status(400).json({ error: 'Please enter a valid non-future date of birth.' });
        return;
      }
    }

    const cleanAddress =
      body.address !== undefined ? String(body.address || '').trim().slice(0, 500) : String(req.user!.address || '');
    const cleanDivision = String(body.division || req.user!.division || 'Dhaka').trim().slice(0, 60) || 'Dhaka';
    const cleanDistrict = String(body.district || req.user!.district || 'Dhaka').trim().slice(0, 60) || 'Dhaka';
    const nowTs = new Date().toISOString().slice(0, 19).replace('T', ' ');

    try {
      await db.transaction(async (tx) => {
        await tx.run(
          'UPDATE users SET name = ?, email = ?, phone = ?, division = ?, district = ? WHERE id = ?',
          cleanName,
          targetEmail,
          normalizedPhone,
          cleanDivision,
          cleanDistrict,
          req.user!.id
        );
        await tx.run(
          `INSERT INTO profiles (user_id, full_name, email, phone, gender, date_of_birth, address, avatar_url, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             full_name = excluded.full_name,
             email = excluded.email,
             phone = excluded.phone,
             gender = excluded.gender,
             date_of_birth = excluded.date_of_birth,
             address = excluded.address,
             updated_at = excluded.updated_at`,
          req.user!.id,
          cleanName,
          targetEmail,
          normalizedPhone,
          rawGender,
          rawDob,
          cleanAddress,
          req.user!.avatar_url || '',
          nowTs
        );
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/unique|constraint/i.test(msg)) {
        res.status(409).json({ error: 'This email address is already linked to another account.' });
        return;
      }
      throw err;
    }

    const updatedUser = (await loadUserById(req.user!.id))!;
    res.json({ ok: true, user: updatedUser, profile: formatProfileResponse(updatedUser) });
  });

  router.put('/auth/profile', requireAuth, updateProfileHandler);
  router.put('/profile', requireAuth, updateProfileHandler);

  const uploadAvatarHandler = asyncHandler(async (req, res) => {
    const filesMap = req.files as Record<string, Express.Multer.File[]> | undefined;
    const singleFile = req.file || filesMap?.avatar?.[0] || filesMap?.file?.[0];
    if (!singleFile || !Buffer.isBuffer(singleFile.buffer) || singleFile.buffer.byteLength === 0) {
      res.status(400).json({ error: 'Please select a valid profile photo (JPG, PNG, or WEBP).' });
      return;
    }
    const detected = validateImageMagicBytes(singleFile.buffer);
    if (!detected || !['jpg', 'png', 'webp'].includes(detected.ext)) {
      res.status(400).json({ error: 'Only JPG, JPEG, PNG, or WEBP image files are accepted for profile photos.' });
      return;
    }
    const dimCheck = validateImageDimensionsLimit(singleFile.buffer, detected.ext, 4096);
    if (dimCheck.ok === false) {
      res.status(400).json({ error: dimCheck.error });
      return;
    }

    const fileName = `avatar-${req.user!.id}-${crypto.randomUUID()}.${detected.ext}`;
    const avatarUrl = await saveUploadedFile({
      folder: 'profile-images',
      fileName,
      buffer: singleFile.buffer,
      mimeType: detected.mime,
    });

    const existingProfile = await db.get<{ avatar_url?: string }>('SELECT avatar_url FROM profiles WHERE user_id = ?', req.user!.id);
    const oldAvatarUrl = String(existingProfile?.avatar_url || req.user!.avatar_url || '').trim();
    const nowTs = new Date().toISOString().slice(0, 19).replace('T', ' ');

    await db.run(
      `INSERT INTO profiles (user_id, full_name, email, phone, gender, date_of_birth, address, avatar_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         avatar_url = excluded.avatar_url,
         updated_at = excluded.updated_at`,
      req.user!.id,
      req.user!.name,
      req.user!.email,
      req.user!.phone,
      req.user!.gender || '',
      req.user!.date_of_birth || '',
      req.user!.address || '',
      avatarUrl,
      nowTs
    );

    const ownedPrefix = `/uploads/profile-images/avatar-${req.user!.id}-`;
    if (oldAvatarUrl && oldAvatarUrl.startsWith(ownedPrefix) && oldAvatarUrl !== avatarUrl) {
      await deleteUploadedFile(oldAvatarUrl);
    }

    const updatedUser = (await loadUserById(req.user!.id))!;
    res.json({ ok: true, avatarUrl, user: updatedUser, profile: formatProfileResponse(updatedUser) });
  });

  const avatarMulterFields = profileAvatarUpload.fields([
    { name: 'avatar', maxCount: 1 },
    { name: 'file', maxCount: 1 },
  ]);
  router.post('/profile/avatar', requireAuth, avatarMulterFields, uploadAvatarHandler);
  router.post('/auth/profile/avatar', requireAuth, avatarMulterFields, uploadAvatarHandler);

  const deleteAvatarHandler = asyncHandler(async (req, res) => {
    const existingProfile = await db.get<{ avatar_url?: string }>('SELECT avatar_url FROM profiles WHERE user_id = ?', req.user!.id);
    const oldAvatarUrl = String(existingProfile?.avatar_url || req.user!.avatar_url || '').trim();
    const nowTs = new Date().toISOString().slice(0, 19).replace('T', ' ');

    await db.run(
      `INSERT INTO profiles (user_id, full_name, email, phone, gender, date_of_birth, address, avatar_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '', ?)
       ON CONFLICT(user_id) DO UPDATE SET
         avatar_url = '',
         updated_at = excluded.updated_at`,
      req.user!.id,
      req.user!.name,
      req.user!.email,
      req.user!.phone,
      req.user!.gender || '',
      req.user!.date_of_birth || '',
      req.user!.address || '',
      nowTs
    );

    const ownedPrefix = `/uploads/profile-images/avatar-${req.user!.id}-`;
    if (oldAvatarUrl && oldAvatarUrl.startsWith(ownedPrefix)) {
      await deleteUploadedFile(oldAvatarUrl);
    }

    const updatedUser = (await loadUserById(req.user!.id))!;
    res.json({ ok: true, avatarUrl: '', user: updatedUser, profile: formatProfileResponse(updatedUser) });
  });

  router.delete('/profile/avatar', requireAuth, deleteAvatarHandler);
  router.delete('/auth/profile/avatar', requireAuth, deleteAvatarHandler);

  // ==================== PUBLIC CATALOG & STOREFRONT ====================
  const CATEGORY_GROUP_ALIASES: Record<string, string[]> = {
    fashion: ['mens-fashion', 'womens-fashion', 'kids-fashion', 'womens-accessories', 'shoes', 'watches', 'bags-wallets'],
    tech: ['electronics', 'mobile-phones', 'mobile-accessories', 'computers-laptops', 'computer-accessories', 'gaming-accessories', 'cameras-photography'],
    beauty: ['beauty-personal-care', 'skincare', 'hair-care', 'mens-grooming'],
    home: ['home-living', 'furniture', 'kitchen-appliances', 'home-appliances', 'lighting-decoration'],
  };

  async function fetchVisibleCategoriesWithCounts(): Promise<Array<Record<string, unknown>>> {
    const rows = (await db.all(
      `SELECT c.*, COUNT(DISTINCT CASE WHEN p.status IN ('approved', 'published') AND s.status = 'active' THEN p.id END) as direct_product_count
       FROM categories c
       LEFT JOIN products p ON p.category_id = c.id
       LEFT JOIN stores s ON s.id = p.store_id
       WHERE COALESCE(c.is_visible, 1) = 1
       GROUP BY c.id
       ORDER BY c.sort_order ASC, c.id ASC`
    )) as Array<Record<string, unknown>>;

    const childrenByParent = new Map<number, number[]>();
    const directCountById = new Map<number, number>();
    for (const r of rows) {
      const id = Number(r.id);
      const count = Number(r.direct_product_count ?? r.product_count ?? 0);
      directCountById.set(id, count);
      const parentId = r.parent_id !== null && r.parent_id !== undefined ? Number(r.parent_id) : null;
      if (parentId && Number.isFinite(parentId) && parentId !== id) {
        const list = childrenByParent.get(parentId) || [];
        list.push(id);
        childrenByParent.set(parentId, list);
      }
    }

    const computeSubtreeCount = (rootId: number): number => {
      let total = directCountById.get(rootId) || 0;
      const visited = new Set<number>([rootId]);
      const stack = [...(childrenByParent.get(rootId) || [])];
      while (stack.length > 0) {
        const curr = stack.pop()!;
        if (visited.has(curr)) continue;
        visited.add(curr);
        total += directCountById.get(curr) || 0;
        const kids = childrenByParent.get(curr);
        if (kids) stack.push(...kids);
      }
      return total;
    };

    return rows.map((r) => {
      const id = Number(r.id);
      const direct = directCountById.get(id) || 0;
      const rolled = childrenByParent.has(id) ? computeSubtreeCount(id) : direct;
      const next: Record<string, unknown> = { ...r, product_count: rolled };
      delete next.direct_product_count;
      return next;
    });
  }

  async function resolveCategoryFilterIds(rawCategory: string): Promise<{
    ids: number[];
    matchedCategory: Record<string, unknown> | null;
  } | null> {
    let clean = String(rawCategory || '').trim();
    if (!clean) return null;
    try {
      clean = decodeURIComponent(clean).trim();
    } catch {
      // keep raw trimmed value if malformed percent-encoding
    }
    if (!clean) return null;

    const allVisible = (await db.all(
      'SELECT id, name, slug, parent_id, description, icon_name, image_url FROM categories WHERE COALESCE(is_visible, 1) = 1 ORDER BY sort_order ASC, id ASC'
    )) as Array<Record<string, unknown>>;

    const lowerClean = clean.toLowerCase();
    const slugClean = slugify(clean);
    const isNumeric = /^\d+$/.test(clean);

    const matched = allVisible.find((c) => {
      if (isNumeric && Number(c.id) === Number(clean)) return true;
      const cSlug = String(c.slug || '').trim().toLowerCase();
      const cName = String(c.name || '').trim().toLowerCase();
      return cSlug === lowerClean || cName === lowerClean || (slugClean && cSlug === slugClean);
    });

    if (matched) {
      const rootId = Number(matched.id);
      const childrenByParent = new Map<number, number[]>();
      for (const c of allVisible) {
        const pid = c.parent_id !== null && c.parent_id !== undefined ? Number(c.parent_id) : null;
        const cid = Number(c.id);
        if (pid && Number.isFinite(pid) && pid !== cid) {
          const list = childrenByParent.get(pid) || [];
          list.push(cid);
          childrenByParent.set(pid, list);
        }
      }
      const ids: number[] = [];
      const visited = new Set<number>();
      const stack = [rootId];
      while (stack.length > 0) {
        const curr = stack.pop()!;
        if (visited.has(curr)) continue;
        visited.add(curr);
        ids.push(curr);
        const kids = childrenByParent.get(curr);
        if (kids) stack.push(...kids);
      }
      return { ids, matchedCategory: matched };
    }

    const aliasSlugs = CATEGORY_GROUP_ALIASES[lowerClean] || CATEGORY_GROUP_ALIASES[slugClean];
    if (aliasSlugs && aliasSlugs.length > 0) {
      const aliasSet = new Set(aliasSlugs);
      const ids = allVisible
        .filter((c) => aliasSet.has(String(c.slug || '').trim().toLowerCase()))
        .map((c) => Number(c.id));
      return { ids, matchedCategory: null };
    }

    return { ids: [], matchedCategory: null };
  }

  router.get('/categories', asyncHandler(async (_req, res) => {
    const cacheKey = 'categories:public';
    const cached = getPublicCached<Record<string, unknown>>(cacheKey);
    if (cached) {
      setPublicCacheHeaders(res, 30, 120);
      res.json(cached);
      return;
    }
    const [categories, settings] = await Promise.all([
      fetchVisibleCategoriesWithCounts(),
      getPublicSettingsMap(),
    ]);
    const popularCategories = computePopularCategories(categories, settings);
    const payload = { categories, popularCategories, total: categories.length };
    setPublicCached(cacheKey, payload);
    setPublicCacheHeaders(res, 30, 120);
    res.json(payload);
  }));

  router.get('/bootstrap', asyncHandler(async (req, res) => {
    const includeProducts = req.query.includeProducts === '1' || req.query.includeProducts === 'true';
    const cacheKey = `bootstrap:${includeProducts ? '1' : '0'}`;
    const cached = getPublicCached<Record<string, unknown>>(cacheKey);
    if (cached) {
      setPublicCacheHeaders(res, 30, 120);
      res.json(cached);
      return;
    }

    const [
      categories,
      banners,
      stores,
      deliveryZones,
      paymentMethods,
      faqs,
      rawCampaigns,
      settings,
      stats,
      recentReviews,
      homeProducts,
    ] = await Promise.all([
      fetchVisibleCategoriesWithCounts(),
      db.all('SELECT * FROM banners WHERE is_active = 1 ORDER BY sort_order ASC, id ASC'),
      db.all(`SELECT s.*, COUNT(CASE WHEN p.status IN ('approved', 'published') THEN 1 END) as product_count
         FROM stores s
         LEFT JOIN products p ON p.store_id = s.id
         WHERE s.status = 'active'
         GROUP BY s.id
         ORDER BY s.verified DESC, s.rating_avg DESC`),
      db.all('SELECT * FROM delivery_zones WHERE is_enabled = 1 ORDER BY id ASC'),
      db.all('SELECT * FROM payment_methods WHERE is_enabled = 1 ORDER BY sort_order ASC, id ASC'),
      db.all('SELECT * FROM faqs WHERE is_active = 1 ORDER BY sort_order ASC, id ASC'),
      db.all('SELECT * FROM campaigns WHERE is_active = 1 ORDER BY sort_order ASC, id ASC') as Promise<Array<Record<string, unknown>>>,
      getPublicSettingsMap(),
      db.get(`SELECT
           COUNT(*) as total_products,
           COALESCE(SUM(CASE WHEN p.verification_status = 'verified_reference' THEN 1 ELSE 0 END), 0) as verified_count,
           COALESCE(SUM(CASE WHEN p.verification_status = 'awaiting_verification' THEN 1 ELSE 0 END), 0) as awaiting_count
         FROM products p
         JOIN stores s ON s.id = p.store_id
         JOIN categories c ON c.id = p.category_id
         WHERE p.status IN ('approved', 'published') AND COALESCE(c.is_visible, 1) = 1 AND s.status = 'active'`),
      db.all(`SELECT r.*, p.name as product_name, p.slug as product_slug
         FROM reviews r
         JOIN products p ON p.id = r.product_id
         JOIN stores s ON s.id = p.store_id
         WHERE r.status = 'approved' AND p.status IN ('approved', 'published') AND s.status = 'active'
         ORDER BY r.created_at DESC LIMIT 6`),
      includeProducts
        ? (async () => {
            const rows = (await db.all(
              `SELECT p.*, c.name as category_name, c.slug as category_slug,
                      s.name as store_name, s.slug as store_slug, s.verified as store_verified,
                      COALESCE(sc.sold_qty, 0) as sold_count
               FROM products p
               JOIN categories c ON c.id = p.category_id
               JOIN stores s ON s.id = p.store_id
               ${SOLD_COUNT_SUBQUERY}
               WHERE p.status IN ('approved', 'published') AND COALESCE(c.is_visible, 1) = 1 AND s.status = 'active'
               ORDER BY p.is_featured DESC, p.is_best_seller DESC, p.is_flash_sale DESC, p.is_new_arrival DESC, p.is_trending DESC, p.rating_avg DESC, p.id DESC
               LIMIT 140`
            )) as Array<Record<string, unknown>>;

            const featuredRows = rows.slice(0, 30);
            const flashRows = rows
              .filter((r) => Number(r.is_flash_sale || 0) === 1 || Number(r.discount_percent || 0) >= 8)
              .sort((a, b) => Number(b.discount_percent || 0) - Number(a.discount_percent || 0) || Number(b.id) - Number(a.id))
              .slice(0, 12);
            const newRows = [...rows]
              .sort((a, b) => Number(b.is_new_arrival || 0) - Number(a.is_new_arrival || 0) || Number(b.id) - Number(a.id))
              .slice(0, 12);
            const trendingRows = [...rows]
              .sort(
                (a, b) =>
                  Number(b.is_trending || 0) - Number(a.is_trending || 0) ||
                  Number(b.sold_count || 0) - Number(a.sold_count || 0) ||
                  Number(b.id) - Number(a.id)
              )
              .slice(0, 12);
            const topRatedRows = [...rows]
              .sort(
                (a, b) =>
                  Number(b.rating_avg || 0) - Number(a.rating_avg || 0) ||
                  Number(b.review_count || 0) - Number(a.review_count || 0) ||
                  Number(a.id) - Number(b.id)
              )
              .slice(0, 12);

            const byId = new Map<number, Record<string, unknown>>();
            for (const list of [featuredRows, flashRows, newRows, trendingRows, topRatedRows]) {
              for (const item of list) {
                const pid = Number(item.id);
                if (!byId.has(pid)) {
                  byId.set(pid, stripPublicProductInternals(item));
                }
              }
            }
            return Array.from(byId.values());
          })()
        : Promise.resolve(undefined),
    ]);

    const nowMs = Date.now();
    const campaigns = rawCampaigns.filter((c) => {
      const startStr = String(c.start_at || '').trim();
      const endStr = String(c.end_at || '').trim();
      const startMs = startStr ? Date.parse(startStr) : NaN;
      const endMs = endStr ? Date.parse(endStr) : NaN;
      if (Number.isFinite(startMs) && startMs > nowMs) return false;
      if (Number.isFinite(endMs) && endMs < nowMs) return false;
      return true;
    });

    const popularCategories = computePopularCategories(categories, settings);

    const payload: Record<string, unknown> = {
      categories,
      popularCategories,
      banners,
      stores,
      deliveryZones,
      paymentMethods,
      faqs,
      campaigns,
      settings,
      stats,
      recentReviews,
    };
    if (includeProducts) {
      payload.homeProducts = homeProducts || [];
    }

    setPublicCached(cacheKey, payload);
    setPublicCacheHeaders(res, 30, 120);
    res.json(payload);
  }));

  router.get('/products', asyncHandler(async (req, res) => {
    const cacheKey = buildCanonicalProductsCacheKey(req.query as Record<string, unknown>);
    const cached = getPublicCached<Record<string, unknown>>(cacheKey);
    if (cached) {
      setPublicCacheHeaders(res, 30, 120);
      res.json(cached);
      return;
    }

    const {
      q = '',
      category = '',
      subcategory = '',
      brand = '',
      store = '',
      minPrice = '',
      maxPrice = '',
      minRating = '',
      minDiscount = '',
      inStock = '',
      hasDiscount = '',
      freeDelivery = '',
      condition = '',
      flag = '',
      sort = 'popular',
      page = '1',
      limit = '24',
      includeFacets = '1',
    } = req.query as Record<string, string>;

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(200, Math.max(1, Number(limit) || 24));
    const offset = (pageNum - 1) * limitNum;
    const withFacets = includeFacets !== '0' && includeFacets !== 'false';

    const resolvedCategory = category.trim() ? await resolveCategoryFilterIds(category.trim()) : null;
    if (resolvedCategory && resolvedCategory.ids.length === 0) {
      const emptyPayload = {
        items: [],
        total: 0,
        page: pageNum,
        limit: limitNum,
        totalPages: 1,
        brands: [],
        subcategories: [],
        sellers: [],
        resolvedCategory: null,
      };
      setPublicCached(cacheKey, emptyPayload);
      setPublicCacheHeaders(res, 30, 120);
      res.json(emptyPayload);
      return;
    }

    const where: string[] = ["p.status IN ('approved', 'published')", 'COALESCE(c.is_visible, 1) = 1', "s.status = 'active'"];
    const params: unknown[] = [];
    const facetWhere: string[] = ["p.status IN ('approved', 'published')", 'COALESCE(c.is_visible, 1) = 1', "s.status = 'active'"];
    const facetParams: unknown[] = [];

    if (resolvedCategory && resolvedCategory.ids.length > 0) {
      if (resolvedCategory.ids.length === 1) {
        where.push('p.category_id = ?');
        params.push(resolvedCategory.ids[0]);
        facetWhere.push('p.category_id = ?');
        facetParams.push(resolvedCategory.ids[0]);
      } else {
        const placeholders = resolvedCategory.ids.map(() => '?').join(',');
        where.push(`p.category_id IN (${placeholders})`);
        params.push(...resolvedCategory.ids);
        facetWhere.push(`p.category_id IN (${placeholders})`);
        facetParams.push(...resolvedCategory.ids);
      }
    }

    if (q.trim()) {
      const escaped = q.trim().replace(/[\\%_]/g, '\\$&');
      const like = `%${escaped}%`;
      where.push("(p.name LIKE ? ESCAPE '\\' OR p.brand LIKE ? ESCAPE '\\' OR COALESCE(p.subcategory, '') LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')");
      params.push(like, like, like, like, like);
    }

    if (subcategory.trim()) {
      where.push("LOWER(COALESCE(p.subcategory, '')) = LOWER(?)");
      params.push(subcategory.trim());
    }

    if (brand.trim()) {
      const brandList = brand
        .split(',')
        .map((b) => b.trim())
        .filter(Boolean);
      if (brandList.length === 1) {
        where.push('LOWER(TRIM(p.brand)) = LOWER(?)');
        params.push(brandList[0]);
      } else if (brandList.length > 1) {
        where.push(`LOWER(TRIM(p.brand)) IN (${brandList.map(() => 'LOWER(?)').join(',')})`);
        params.push(...brandList);
      }
    }

    if (store.trim()) {
      if (/^\d+$/.test(store.trim())) {
        where.push('p.store_id = ?');
        params.push(Number(store.trim()));
      } else {
        where.push('LOWER(s.slug) = LOWER(?)');
        params.push(store.trim());
      }
    }

    const effectivePriceExpr = 'ROUND(CAST(p.selling_price * (1.0 - COALESCE(p.discount_percent, 0) / 100.0) AS NUMERIC))';

    if (minPrice !== '' && !Number.isNaN(Number(minPrice))) {
      where.push(`${effectivePriceExpr} >= ?`);
      params.push(Number(minPrice));
    }

    if (maxPrice !== '' && !Number.isNaN(Number(maxPrice))) {
      where.push(`${effectivePriceExpr} <= ?`);
      params.push(Number(maxPrice));
    }

    if (minRating !== '' && !Number.isNaN(Number(minRating))) {
      where.push('COALESCE(p.rating_avg, 0) >= ?');
      params.push(Number(minRating));
    }

    if (minDiscount !== '' && !Number.isNaN(Number(minDiscount))) {
      where.push('COALESCE(p.discount_percent, 0) >= ?');
      params.push(Number(minDiscount));
    }

    if (inStock === 'true' || inStock === '1') {
      where.push('p.stock_qty > 0');
    }

    if (hasDiscount === 'true' || hasDiscount === '1') {
      where.push('COALESCE(p.discount_percent, 0) > 0');
    }

    if (freeDelivery === 'true' || freeDelivery === '1') {
      where.push('p.free_delivery = 1');
    }

    if (condition === 'new' || condition === 'refurbished') {
      where.push('p.condition = ?');
      params.push(condition);
    }

    if (flag === 'featured') where.push('p.is_featured = 1');
    else if (flag === 'flash') where.push('(p.is_flash_sale = 1 OR COALESCE(p.discount_percent, 0) >= 8)');
    else if (flag === 'trending') where.push('p.is_trending = 1');
    else if (flag === 'best') where.push('p.is_best_seller = 1');
    else if (flag === 'new') where.push('p.is_new_arrival = 1');
    else if (flag === 'special') where.push('COALESCE(p.discount_percent, 0) > 0');

    let orderBy = 'COALESCE(sc.sold_qty, 0) DESC, p.is_best_seller DESC, p.is_featured DESC, p.rating_avg DESC, p.id DESC';
    if (sort === 'recommended') orderBy = 'p.is_featured DESC, p.is_best_seller DESC, COALESCE(sc.sold_qty, 0) DESC, p.id DESC';
    else if (sort === 'popular') orderBy = 'COALESCE(sc.sold_qty, 0) DESC, p.is_best_seller DESC, p.is_featured DESC, p.rating_avg DESC, p.id DESC';
    else if (sort === 'price_asc') orderBy = `${effectivePriceExpr} ASC, p.id ASC`;
    else if (sort === 'price_desc') orderBy = `${effectivePriceExpr} DESC, p.id DESC`;
    else if (sort === 'rating') orderBy = 'COALESCE(p.rating_avg, 0) DESC, COALESCE(p.review_count, 0) DESC, p.id DESC';
    else if (sort === 'newest') orderBy = 'p.id DESC';
    else if (sort === 'discount') orderBy = 'COALESCE(p.discount_percent, 0) DESC, p.id DESC';

    const whereSql = where.join(' AND ');

    const [countRow, items, brandRows, subcategoryRows, sellerRows] = await Promise.all([
      db.get(`SELECT COUNT(*) as total
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         WHERE ${whereSql}`, ...params) as Promise<{ total: number }>,
      db.all(`SELECT p.*, c.name as category_name, c.slug as category_slug,
                s.name as store_name, s.slug as store_slug, s.verified as store_verified,
                COALESCE(sc.sold_qty, 0) as sold_count
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         ${SOLD_COUNT_SUBQUERY}
         WHERE ${whereSql}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`, ...params, limitNum, offset),
      withFacets
        ? (db.all(`SELECT TRIM(p.brand) as brand
             FROM products p
             JOIN categories c ON c.id = p.category_id
             JOIN stores s ON s.id = p.store_id
             WHERE ${facetWhere.join(' AND ')} AND COALESCE(TRIM(p.brand), '') != ''
             GROUP BY TRIM(p.brand)
             ORDER BY LOWER(TRIM(p.brand)) ASC`, ...facetParams) as Promise<Array<{ brand: string }>>)
        : Promise.resolve([] as Array<{ brand: string }>),
      withFacets
        ? db.all(`SELECT TRIM(p.subcategory) as name, COUNT(*) as product_count, MIN(p.image_url) as sample_image
             FROM products p
             JOIN categories c ON c.id = p.category_id
             JOIN stores s ON s.id = p.store_id
             WHERE ${facetWhere.join(' AND ')} AND COALESCE(TRIM(p.subcategory), '') != ''
             GROUP BY TRIM(p.subcategory)
             ORDER BY product_count DESC, TRIM(p.subcategory) ASC`, ...facetParams)
        : Promise.resolve([]),
      withFacets
        ? db.all(`SELECT s.slug, s.name, COUNT(*) as product_count
             FROM products p
             JOIN categories c ON c.id = p.category_id
             JOIN stores s ON s.id = p.store_id
             WHERE ${facetWhere.join(' AND ')}
             GROUP BY s.id, s.slug, s.name
             ORDER BY product_count DESC, s.name ASC`, ...facetParams)
        : Promise.resolve([]),
    ]);

    // Deduplicate case-insensitive brand labels while keeping clean display casing
    const seenBrands = new Set<string>();
    const dedupedBrands: string[] = [];
    for (const row of brandRows) {
      const cleanBrand = String(row.brand || '').trim();
      if (!cleanBrand) continue;
      const key = cleanBrand.toLowerCase();
      if (!seenBrands.has(key)) {
        seenBrands.add(key);
        dedupedBrands.push(cleanBrand);
      }
    }

    const totalNum = Number(countRow?.total || 0);
    const payload = {
      items: (items as Array<Record<string, unknown>>).map((row) => stripPublicProductInternals(row)),
      total: totalNum,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.max(1, Math.ceil(totalNum / limitNum)),
      brands: dedupedBrands,
      subcategories: subcategoryRows,
      sellers: sellerRows,
      resolvedCategory: resolvedCategory?.matchedCategory
        ? {
            id: Number(resolvedCategory.matchedCategory.id),
            name: String(resolvedCategory.matchedCategory.name || ''),
            slug: String(resolvedCategory.matchedCategory.slug || ''),
          }
        : null,
    };

    setPublicCached(cacheKey, payload);
    setPublicCacheHeaders(res, 30, 120);
    res.json(payload);
  }));

  router.get('/products/:slugOrId', asyncHandler(async (req, res) => {
    const key = req.params.slugOrId;
    const cacheKey = `product:${key}`;
    const cached = getPublicCached<Record<string, unknown>>(cacheKey);
    if (cached && !req.user) {
      setPublicCacheHeaders(res, 30, 120);
      res.json(cached);
      return;
    }

    const isId = /^\d+$/.test(key);
    const product = (await db.get(`SELECT p.*, c.name as category_name, c.slug as category_slug, s.name as store_name, s.slug as store_slug, s.description as store_description, s.division as store_division, s.verified as store_verified, s.status as store_status, s.rating_avg as store_rating,
                COALESCE(sc.sold_qty, 0) as sold_count
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         ${SOLD_COUNT_SUBQUERY}
         WHERE ${isId ? 'p.id = ?' : 'p.slug = ?'}`, isId ? Number(key) : key)) as Record<string, unknown> | undefined;

    if (!product) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }

    const isApproved = (product.status === 'approved' || product.status === 'published') && product.store_status === 'active';
    const isAdmin = req.user?.role === 'admin';
    const isOwningSeller = Boolean(req.user?.role === 'seller' && req.user.id === Number(product.seller_id));
    if (!isApproved && !isAdmin && !isOwningSeller) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }

    const [reviews, related, frequentlyBought] = await Promise.all([
      db.all("SELECT * FROM reviews WHERE product_id = ? AND status = 'approved' ORDER BY created_at DESC", product.id),
      db.all(`SELECT p.*, c.name as category_name, c.slug as category_slug, s.name as store_name, s.slug as store_slug, s.verified as store_verified,
                COALESCE(sc.sold_qty, 0) as sold_count
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         ${SOLD_COUNT_SUBQUERY}
         WHERE p.category_id = ? AND p.id != ? AND p.status IN ('approved', 'published') AND s.status = 'active'
         LIMIT 5`, product.category_id, product.id),
      db.all(`SELECT p.*, c.name as category_name, c.slug as category_slug, s.name as store_name, s.slug as store_slug, s.verified as store_verified,
                COALESCE(sc.sold_qty, 0) as sold_count
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         ${SOLD_COUNT_SUBQUERY}
         WHERE p.store_id = ? AND p.id != ? AND p.status IN ('approved', 'published') AND s.status = 'active'
         LIMIT 5`, product.store_id, product.id),
    ]);

    const cleanProduct = isAdmin || isOwningSeller ? product : stripPublicProductInternals(product);
    const cleanRelated = (related as Array<Record<string, unknown>>).map((row) => stripPublicProductInternals(row));
    const cleanFreq = (frequentlyBought as Array<Record<string, unknown>>).map((row) => stripPublicProductInternals(row));

    const payload = { product: cleanProduct, reviews, related: cleanRelated, frequentlyBought: cleanFreq };
    if (isApproved && !isAdmin && !isOwningSeller) {
      setPublicCached(cacheKey, payload);
      setPublicCacheHeaders(res, 30, 120);
    }
    res.json(payload);
  }));

  router.post('/products/:id/reviews', requireAuth, orderLimiter, asyncHandler(async (req, res) => {
    const productId = Number(req.params.id);
    const { rating, comment } = req.body as { rating?: number; comment?: string };
    const cleanRating = Number(rating);
    const cleanComment = String(comment || '').trim();
    if (!Number.isInteger(productId) || productId <= 0 || !Number.isInteger(cleanRating) || cleanRating < 1 || cleanRating > 5 || !cleanComment || cleanComment.length > 2000) {
      res.status(400).json({ error: 'Valid rating (1-5) and comment (1-2000 characters) are required.' });
      return;
    }

    await db.transaction(async (tx) => {
      const product = (await tx.get(
        `SELECT p.id, p.store_id
         FROM products p
         JOIN stores s ON s.id = p.store_id
         WHERE p.id = ? AND p.status IN ('approved', 'published') AND s.status = 'active'`,
        productId
      )) as { id: number; store_id: number } | undefined;
      if (!product) {
        throw new HttpError(404, 'Product not found.');
      }
      if (req.user!.storeId && req.user!.storeId === Number(product.store_id)) {
        throw new HttpError(403, 'Sellers cannot review products from their own store.');
      }
      const existingReview = await tx.get(
        'SELECT id FROM reviews WHERE product_id = ? AND user_id = ? LIMIT 1',
        productId,
        req.user!.id
      );
      if (existingReview) {
        throw new HttpError(409, 'You have already submitted a review for this product.');
      }
      if (req.user!.role !== 'admin') {
        const verifiedPurchase = await tx.get(
          `SELECT oi.id
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
           WHERE o.customer_id = ? AND oi.product_id = ? AND o.order_status != 'cancelled' AND o.payment_status != 'failed'
           LIMIT 1`,
          req.user!.id,
          productId
        );
        if (!verifiedPurchase) {
          throw new HttpError(403, 'Only verified buyers who have ordered this product can submit a review.');
        }
      }

      await tx.run(
        'INSERT INTO reviews (product_id, user_id, user_name, rating, comment, status) VALUES (?, ?, ?, ?, ?, ?)',
        productId,
        req.user!.id,
        req.user!.name,
        cleanRating,
        cleanComment,
        'approved'
      );

      const agg = (await tx.get(
        "SELECT AVG(rating) as avg_rating, COUNT(*) as cnt FROM reviews WHERE product_id = ? AND status = 'approved'",
        productId
      )) as { avg_rating: number; cnt: number };

      await tx.run(
        "UPDATE products SET rating_avg = ?, review_count = ?, updated_at = datetime('now') WHERE id = ?",
        Math.round((agg.avg_rating || 0) * 10) / 10,
        agg.cnt,
        productId
      );
    });
    const updated = await fetchEnrichedProductById(productId);
    if (updated) {
      broadcastProductEvent('product:updated', { product: updated }, { status: String(updated.status), storeId: Number(updated.store_id) });
    }
    res.status(201).json({ ok: true });
  }));

  router.get('/reviews/my', requireAuth, asyncHandler(async (req, res) => {
    const items = await db.all(
      `SELECT r.*, p.name as product_name, p.slug as product_slug, p.image_url as product_image_url
       FROM reviews r
       JOIN products p ON p.id = r.product_id
       WHERE r.user_id = ?
       ORDER BY r.created_at DESC`,
      req.user!.id
    );
    res.json({ items });
  }));

  router.post('/newsletter', trackLimiter, asyncHandler(async (req, res) => {
    const rawEmail = String((req.body as { email?: string })?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) || rawEmail.length > 160) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    const row = (await db.get('SELECT value FROM site_settings WHERE key = ?', 'newsletter_subscribers')) as
      | { value?: string }
      | undefined;
    let list: Array<{ email: string; subscribedAt: string }> = [];
    if (row?.value) {
      try {
        const parsed = JSON.parse(row.value);
        if (Array.isArray(parsed)) list = parsed;
      } catch {
        list = [];
      }
    }
    const alreadyExists = list.some((entry) => String(entry?.email || '').toLowerCase() === rawEmail);
    if (!alreadyExists) {
      list.unshift({ email: rawEmail, subscribedAt: new Date().toISOString() });
      const capped = list.slice(0, 2000);
      await db.run(
        'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        'newsletter_subscribers',
        JSON.stringify(capped)
      );
    }
    res.status(alreadyExists ? 200 : 201).json({ ok: true, alreadySubscribed: alreadyExists });
  }));

  router.get('/stores/:slug', asyncHandler(async (req, res) => {
    const cacheKey = `store:${req.params.slug}`;
    const cached = getPublicCached<Record<string, unknown>>(cacheKey);
    if (cached) {
      setPublicCacheHeaders(res, 30, 120);
      res.json(cached);
      return;
    }

    const store = (await db.get("SELECT * FROM stores WHERE slug = ? AND status = 'active'", req.params.slug)) as
      | Record<string, unknown>
      | undefined;
    if (!store) {
      res.status(404).json({ error: 'Store not found' });
      return;
    }
    const products = (await db.all(`SELECT p.*, c.name as category_name, c.slug as category_slug, s.name as store_name, s.slug as store_slug, s.verified as store_verified,
                COALESCE(sc.sold_qty, 0) as sold_count
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         ${SOLD_COUNT_SUBQUERY}
         WHERE p.store_id = ? AND p.status IN ('approved', 'published')
         ORDER BY p.is_featured DESC, p.id DESC`, store.id)) as Array<Record<string, unknown>>;
    const payload = { store, products: products.map((row) => stripPublicProductInternals(row)) };
    setPublicCached(cacheKey, payload);
    setPublicCacheHeaders(res, 30, 120);
    res.json(payload);
  }));

  // ==================== CART & WISHLIST ROUTES ====================
  function getGuestSessionFromReq(req: express.Request): string {
    const headerGuest = String(req.headers['x-guest-session'] || '').trim();
    if (headerGuest && isValidGuestSessionId(headerGuest)) return headerGuest;
    const cookieGuest = parseCookies(req.headers.cookie)[GUEST_COOKIE_NAME] || '';
    if (cookieGuest && isValidGuestSessionId(cookieGuest)) return cookieGuest;
    return '';
  }

  function getCartFilter(req: express.Request): { clause: string; value: number | string } | null {
    if (req.user) return { clause: 'ci.user_id = ?', value: req.user.id };
    const guestId = getGuestSessionFromReq(req);
    if (guestId) return { clause: 'ci.guest_session_id = ?', value: guestId };
    return null;
  }

  async function fetchCart(req: express.Request) {
    const filter = getCartFilter(req);
    if (!filter) return [];
    return (await db.all(`SELECT ci.id, ci.product_id, ci.variant_label, ci.quantity,
                p.name, p.slug, p.brand, p.selling_price, p.discount_percent, p.stock_qty, p.image_url,
                s.name as store_name
         FROM cart_items ci
         JOIN products p ON p.id = ci.product_id
         JOIN stores s ON s.id = p.store_id
         WHERE ${filter.clause} AND p.status IN ('approved', 'published') AND s.status = 'active'
         ORDER BY ci.id DESC`, filter.value));
  }

  router.get('/cart', asyncHandler(async (req, res) => {
    res.json({ items: await fetchCart(req) });
  }));

  router.post('/cart', asyncHandler(async (req, res) => {
    const { productId, quantity = 1, variantLabel = 'Standard' } = req.body as {
      productId?: number;
      quantity?: number;
      variantLabel?: string;
    };
    const pid = parsePositiveIntId(productId);
    if (!pid) {
      res.status(400).json({ error: 'Valid productId is required.' });
      return;
    }
    const qty = Math.min(100, Math.max(1, Math.floor(Number(quantity) || 1)));
    const prod = (await db.get(`SELECT p.id, p.stock_qty, p.status
         FROM products p
         JOIN stores s ON s.id = p.store_id
         WHERE p.id = ? AND p.status IN ('approved', 'published') AND s.status = 'active'`, pid)) as { id: number; stock_qty: number; status: string } | undefined;

    if (!prod) {
      res.status(404).json({ error: 'Product unavailable.' });
      return;
    }
    if (prod.stock_qty < 1) {
      res.status(400).json({ error: 'This product is currently out of stock.' });
      return;
    }

    const userId = req.user ? req.user.id : null;
    const guestId = !req.user ? getGuestSessionFromReq(req) : null;
    if (!userId && !guestId) {
      res.status(400).json({ error: 'Invalid or missing guest session header.' });
      return;
    }

    const cleanVariant = String(variantLabel || 'Standard').trim().slice(0, 80) || 'Standard';
    const existing = userId
      ? ((await db.get('SELECT id, quantity FROM cart_items WHERE user_id = ? AND product_id = ? AND variant_label = ?', userId, prod.id, cleanVariant)) as { id: number; quantity: number } | undefined)
      : ((await db.get('SELECT id, quantity FROM cart_items WHERE guest_session_id = ? AND product_id = ? AND variant_label = ?', guestId, prod.id, cleanVariant)) as { id: number; quantity: number } | undefined);

    if (existing) {
      const nextQty = Math.min(prod.stock_qty, existing.quantity + qty);
      (await db.run("UPDATE cart_items SET quantity = ?, updated_at = datetime('now') WHERE id = ?", nextQty, existing.id));
    } else {
      const nextQty = Math.min(prod.stock_qty, qty);
      (await db.run('INSERT INTO cart_items (user_id, guest_session_id, product_id, variant_label, quantity) VALUES (?, ?, ?, ?, ?)', userId,
        guestId,
        prod.id,
        cleanVariant,
        nextQty));
    }

    if (guestId) {
      setGuestCookie(req, res, guestId);
    }
    res.json({ items: await fetchCart(req) });
  }));

  router.patch('/cart/:id', asyncHandler(async (req, res) => {
    const cartId = parsePositiveIntId(req.params.id);
    if (!cartId) {
      res.status(400).json({ error: 'Invalid cart item ID.' });
      return;
    }
    const qty = Math.floor(Number(req.body.quantity) || 0);
    const filter = getCartFilter(req);
    if (!filter) {
      res.status(401).json({ error: 'Session required' });
      return;
    }
    const row = (await db.get(`SELECT ci.id, p.stock_qty FROM cart_items ci JOIN products p ON p.id = ci.product_id WHERE ci.id = ? AND ${filter.clause}`, cartId, filter.value)) as { id: number; stock_qty: number } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Cart item not found' });
      return;
    }
    if (qty <= 0) {
      await db.run('DELETE FROM cart_items WHERE id = ?', cartId);
    } else if (row.stock_qty < 1) {
      await db.run('DELETE FROM cart_items WHERE id = ?', cartId);
      res.status(409).json({ error: 'This product is now out of stock.', items: await fetchCart(req) });
      return;
    } else {
      const clamped = Math.min(row.stock_qty, qty);
      await db.run("UPDATE cart_items SET quantity = ?, updated_at = datetime('now') WHERE id = ?", clamped, cartId);
    }
    res.json({ items: await fetchCart(req) });
  }));

  router.delete('/cart', asyncHandler(async (req, res) => {
    const filter = getCartFilter(req);
    if (!filter) {
      res.json({ items: [] });
      return;
    }
    await db.run(`DELETE FROM cart_items WHERE ${req.user ? 'user_id = ?' : 'guest_session_id = ?'}`, filter.value);
    res.json({ items: [] });
  }));

  router.delete('/cart/:id', asyncHandler(async (req, res) => {
    const cartId = parsePositiveIntId(req.params.id);
    if (!cartId) {
      res.status(400).json({ error: 'Invalid cart item ID.' });
      return;
    }
    const filter = getCartFilter(req);
    if (!filter) {
      res.status(401).json({ error: 'Session required' });
      return;
    }
    (await db.run(`DELETE FROM cart_items WHERE id = ? AND ${req.user ? 'user_id = ?' : 'guest_session_id = ?'}`, cartId,
      filter.value));
    res.json({ items: await fetchCart(req) });
  }));

  router.post('/cart/merge', requireAuth, asyncHandler(async (req, res) => {
    const bodyGuest = String(req.body?.guestSessionId || '').trim();
    const guestId = getGuestSessionFromReq(req) || (isValidGuestSessionId(bodyGuest) ? bodyGuest : '');
    if (guestId) {
      const guestItems = (await db.all('SELECT id, product_id, variant_label, quantity FROM cart_items WHERE guest_session_id = ?', guestId)) as Array<{ id: number; product_id: number; variant_label: string; quantity: number }>;

      await db.transaction(async (tx) => {
        for (const gi of guestItems) {
          const prod = (await tx.get(
            `SELECT p.stock_qty, p.status, s.status as store_status
             FROM products p
             JOIN stores s ON s.id = p.store_id
             WHERE p.id = ?`,
            gi.product_id
          )) as { stock_qty: number; status: string; store_status: string } | undefined;
          if (!prod || (prod.status !== 'approved' && prod.status !== 'published') || prod.store_status !== 'active' || prod.stock_qty < 1) {
            await tx.run('DELETE FROM cart_items WHERE id = ?', gi.id);
            continue;
          }
          const existing = (await tx.get('SELECT id, quantity FROM cart_items WHERE user_id = ? AND product_id = ? AND variant_label = ?', req.user!.id, gi.product_id, gi.variant_label)) as { id: number; quantity: number } | undefined;
          if (existing) {
            const clampedQty = Math.min(prod.stock_qty, existing.quantity + gi.quantity);
            await tx.run("UPDATE cart_items SET quantity = ?, updated_at = datetime('now') WHERE id = ?", clampedQty, existing.id);
            await tx.run('DELETE FROM cart_items WHERE id = ?', gi.id);
          } else {
            const clampedQty = Math.min(prod.stock_qty, gi.quantity);
            await tx.run("UPDATE cart_items SET user_id = ?, guest_session_id = NULL, quantity = ?, updated_at = datetime('now') WHERE id = ?", req.user!.id, clampedQty, gi.id);
          }
        }
      });
    }
    res.json({ items: await fetchCart(req) });
  }));

  router.post('/coupons/validate', asyncHandler(async (req, res) => {
    const { code, subtotal } = req.body as { code?: string; subtotal?: number };
    if (!code?.trim()) {
      res.status(400).json({ error: 'Enter a coupon code.' });
      return;
    }
    const coupon = (await db.get('SELECT * FROM coupons WHERE UPPER(code) = UPPER(?) AND is_active = 1', code.trim())) as
      | { id: number; code: string; discount_type: 'percent' | 'fixed'; discount_value: number; min_order_amount: number; max_discount: number; max_uses?: number; used_count?: number; per_user_limit?: number; expires_at: string }
      | undefined;

    if (!coupon) {
      res.status(404).json({ error: 'Invalid or inactive coupon code.' });
      return;
    }
    if (isCouponExpired(coupon.expires_at)) {
      res.status(400).json({ error: `Coupon "${coupon.code}" has expired.` });
      return;
    }
    const maxUses = Number(coupon.max_uses || 0);
    const usedCount = Number(coupon.used_count || 0);
    if (maxUses > 0 && usedCount >= maxUses) {
      res.status(400).json({ error: `Coupon "${coupon.code}" has reached its maximum redemption limit.` });
      return;
    }
    const perUserLimit = Number(coupon.per_user_limit || 0);
    if (perUserLimit > 0 && req.user) {
      const userUses = ((await db.get(
        'SELECT COUNT(*) as c FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?',
        coupon.id,
        req.user.id
      )) as { c: number }).c;
      if (userUses >= perUserLimit) {
        res.status(400).json({ error: `You have already used coupon "${coupon.code}" the maximum allowed number of times.` });
        return;
      }
    }
    const orderSub = Math.max(0, Number(subtotal) || 0);
    if (orderSub < coupon.min_order_amount) {
      res.status(400).json({ error: `Minimum order of ৳${coupon.min_order_amount.toLocaleString()} required for ${coupon.code}.` });
      return;
    }
    let discount = coupon.discount_type === 'percent' ? Math.round((orderSub * coupon.discount_value) / 100) : coupon.discount_value;
    if (coupon.max_discount > 0) {
      discount = Math.min(discount, coupon.max_discount);
    }
    discount = Math.min(discount, orderSub);
    res.json({ coupon, discount });
  }));

  router.get('/coupons/active', asyncHandler(async (_req, res) => {
    const rows = (await db.all(
      'SELECT id, code, discount_type, discount_value, min_order_amount, max_discount, expires_at FROM coupons WHERE is_active = 1 ORDER BY id DESC'
    )) as Array<{
      id: number;
      code: string;
      discount_type: 'percent' | 'fixed';
      discount_value: number;
      min_order_amount: number;
      max_discount: number;
      expires_at: string;
    }>;
    const active = rows.filter((c) => !isCouponExpired(c.expires_at));
    res.json({ items: active });
  }));

  // ==================== WISHLIST & ADDRESSES ====================
  router.get('/wishlist', requireAuth, asyncHandler(async (req, res) => {
    const items = (await db.all(`SELECT p.*, c.name as category_name, c.slug as category_slug, s.name as store_name, s.slug as store_slug, s.verified as store_verified
         FROM wishlists w
         JOIN products p ON p.id = w.product_id
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         WHERE w.user_id = ?
         ORDER BY w.created_at DESC`, req.user!.id));
    res.json({ items });
  }));

  router.post('/wishlist/toggle', requireAuth, asyncHandler(async (req, res) => {
    const productId = Number(req.body.productId);
    if (!Number.isInteger(productId) || productId <= 0) {
      res.status(400).json({ error: 'Valid productId is required.' });
      return;
    }
    const prod = (await db.get("SELECT id FROM products WHERE id = ? AND status IN ('approved', 'published')", productId));
    if (!prod) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const exists = (await db.get('SELECT id FROM wishlists WHERE user_id = ? AND product_id = ?', req.user!.id, productId)) as
      | { id: number }
      | undefined;
    if (exists) {
      (await db.run('DELETE FROM wishlists WHERE id = ?', exists.id));
      res.json({ wished: false });
    } else {
      (await db.run('INSERT INTO wishlists (user_id, product_id) VALUES (?, ?)', req.user!.id, productId));
      res.json({ wished: true });
    }
  }));

  router.delete('/wishlist', requireAuth, asyncHandler(async (req, res) => {
    await db.run('DELETE FROM wishlists WHERE user_id = ?', req.user!.id);
    res.json({ items: [] });
  }));

  router.get('/addresses', requireAuth, asyncHandler(async (req, res) => {
    const items = (await db.all('SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC', req.user!.id));
    res.json({ items });
  }));

  router.post('/addresses', requireAuth, asyncHandler(async (req, res) => {
    const { label, fullName, phone, division, district, upazila, fullAddress, isDefault } = req.body as Record<string, string | boolean>;
    const cleanFullName = String(fullName || '').trim().slice(0, 120);
    const cleanPhoneRaw = String(phone || '').trim();
    const cleanDivision = String(division || '').trim().slice(0, 60);
    const cleanDistrict = String(district || '').trim().slice(0, 60);
    const cleanUpazila = String(upazila || '').trim().slice(0, 80);
    const cleanFullAddress = String(fullAddress || '').trim().slice(0, 400);
    if (!cleanFullName || !cleanPhoneRaw || !cleanDivision || !cleanDistrict || !cleanUpazila || !cleanFullAddress) {
      res.status(400).json({ error: 'All address fields are required.' });
      return;
    }
    if (!isValidBangladeshPhone(cleanPhoneRaw)) {
      res.status(400).json({ error: 'Please enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX).' });
      return;
    }
    const cleanPhone = normalizeBangladeshPhone(cleanPhoneRaw);
    const cleanLabel = String(label || 'Home').trim().slice(0, 40) || 'Home';
    await db.transaction(async (tx) => {
      if (isDefault) {
        (await tx.run('UPDATE addresses SET is_default = 0 WHERE user_id = ?', req.user!.id));
      }
      (await tx.run(
        'INSERT INTO addresses (user_id, label, full_name, phone, division, district, upazila, full_address, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        req.user!.id,
        cleanLabel,
        cleanFullName,
        cleanPhone,
        cleanDivision,
        cleanDistrict,
        cleanUpazila,
        cleanFullAddress,
        isDefault ? 1 : 0
      ));
    });
    res.status(201).json({ items: (await db.all('SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC', req.user!.id)) });
  }));

  router.delete('/addresses/:id', requireAuth, asyncHandler(async (req, res) => {
    const addrId = parsePositiveIntId(req.params.id);
    if (!addrId) {
      res.status(400).json({ error: 'Invalid address ID.' });
      return;
    }
    (await db.run('DELETE FROM addresses WHERE id = ? AND user_id = ?', addrId, req.user!.id));
    res.json({ ok: true });
  }));

  // ==================== REAL TRANSACTIONAL ORDER CREATION ====================
  router.post('/orders', orderLimiter, asyncHandler(async (req, res) => {
    const {
      customerName,
      phone,
      division,
      district,
      upazila,
      fullAddress,
      deliveryInstructions = '',
      paymentMethod,
      bkashTxId = '',
      bkashSenderNumber = '',
      senderBankName = '',
      paymentReceiptUrl = '',
      paymentNote = '',
      couponCode = '',
      loyaltyPointsToUse = 0,
      directItems,
    } = req.body as {
      customerName?: string;
      phone?: string;
      division?: string;
      district?: string;
      upazila?: string;
      fullAddress?: string;
      deliveryInstructions?: string;
      paymentMethod?: 'cod' | 'bkash' | 'nagad' | 'rocket' | 'bank';
      bkashTxId?: string;
      bkashSenderNumber?: string;
      senderBankName?: string;
      paymentReceiptUrl?: string;
      paymentNote?: string;
      couponCode?: string;
      loyaltyPointsToUse?: number;
      directItems?: Array<{ productId: number; variantLabel?: string; quantity: number }>;
    };

    const liveSettings = await getAllSettingsMap();
    if (liveSettings.allow_guest_checkout === false && !req.user) {
      res.status(401).json({ error: 'Please sign in to place an order (guest checkout is disabled by admin).' });
      return;
    }

    if (!customerName?.trim() || !phone?.trim() || !division?.trim() || !district?.trim() || !upazila?.trim() || !fullAddress?.trim()) {
      res.status(400).json({ error: 'Please complete all customer name, phone, and Bangladesh delivery address fields.' });
      return;
    }

    const normalizedPhone = normalizeBangladeshPhone(phone);
    if (!/^01[3-9]\d{8}$/.test(normalizedPhone)) {
      res.status(400).json({ error: 'Please enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX or +88017XXXXXXXX).' });
      return;
    }

    const activeMethod = (await db.get('SELECT * FROM payment_methods WHERE code = ? AND is_enabled = 1', String(paymentMethod || ''))) as
      | { id: number; code: string; display_name: string; payment_type: string; merchant_account?: string; account_type?: string; bank_details?: string }
      | undefined;

    if (!activeMethod || !['cod', 'bkash', 'nagad', 'rocket', 'bank'].includes(activeMethod.code)) {
      res.status(400).json({ error: 'Selected payment method is unavailable or disabled.' });
      return;
    }

    if (activeMethod.payment_type === 'manual') {
      const cfgCheck = validateManualPaymentMethodConfigured(activeMethod);
      if (!cfgCheck.configured) {
        res.status(400).json({ error: cfgCheck.reason || `${activeMethod.display_name} receiving account is not configured yet.` });
        return;
      }
    }


    const cleanTxId = String(bkashTxId || '').trim().toUpperCase().replace(/\s+/g, '');
    const rawSender = String(bkashSenderNumber || '').trim();
    const isMfsMethod = isMfsPaymentCode(activeMethod.code);
    const cleanSender = isMfsMethod ? normalizeBangladeshPhone(rawSender) : rawSender;
    const cleanSenderBankName = String(senderBankName || '').trim().slice(0, 120);
    const cleanPaymentNote = String(paymentNote || '').trim().slice(0, 500);
    const livePaySettings = await getAllSettingsMap();
    const receiptUploadEnabled = livePaySettings.payment_receipt_upload_enabled === true;
    let cleanReceiptUrl = receiptUploadEnabled ? String(paymentReceiptUrl || '').trim().split('?')[0] : '';

    if (cleanReceiptUrl) {
      if (!cleanReceiptUrl.startsWith('/api/payments/receipts/')) {
        res.status(400).json({ error: 'Invalid payment receipt URL.' });
        return;
      }
      const rName = cleanReceiptUrl.slice('/api/payments/receipts/'.length);
      const safeReceipt = sanitizeReceiptFilename(rName);
      if (!safeReceipt) {
        res.status(400).json({ error: 'Invalid payment receipt file reference.' });
        return;
      }
      cleanReceiptUrl = `/api/payments/receipts/${safeReceipt}`;
    }

    const paymentAccountSnapshot =
      activeMethod.payment_type === 'manual'
        ? JSON.stringify({
            code: activeMethod.code,
            displayName: activeMethod.display_name,
            accountType: activeMethod.account_type || '',
            merchantAccount: activeMethod.merchant_account || '',
            bankDetails: activeMethod.bank_details || '',
            capturedAt: new Date().toISOString(),
          })
        : '';

    if (activeMethod.payment_type === 'manual') {
      if (cleanTxId.length < 4 || cleanTxId.length > 64 || !/^[A-Z0-9._-]+$/i.test(cleanTxId)) {
        res.status(400).json({ error: `Valid Transaction ID / Transfer Reference (4-64 alphanumeric characters) is required for ${activeMethod.display_name}.` });
        return;
      }
      if (isMfsMethod) {
        if (!/^01[3-9]\d{8}$/.test(cleanSender)) {
          res.status(400).json({ error: `Please enter a valid 11-digit sender mobile number for ${activeMethod.display_name} (e.g. 017XXXXXXXX).` });
          return;
        }
      } else if (cleanSender.length < 4 || cleanSender.length > 120) {
        res.status(400).json({ error: `Valid sender account number or account title is required for ${activeMethod.display_name}.` });
        return;
      }
    } else {
      cleanReceiptUrl = '';
    }

    const guestId = getGuestSessionFromReq(req);

    let requestedItems: Array<{ productId: number; variantLabel: string; quantity: number }> = [];
    if (Array.isArray(directItems) && directItems.length > 0) {
      if (directItems.length > 100) {
        res.status(400).json({ error: 'Maximum 100 line items are allowed per order.' });
        return;
      }
      for (const i of directItems) {
        const pid = Number(i?.productId);
        if (!Number.isInteger(pid) || pid <= 0) {
          res.status(400).json({ error: 'Invalid product selection in order items.' });
          return;
        }
        requestedItems.push({
          productId: pid,
          variantLabel: String(i?.variantLabel || 'Standard').trim().slice(0, 80) || 'Standard',
          quantity: Math.min(1000, Math.max(1, Math.floor(Number(i?.quantity) || 1))),
        });
      }
    } else if (req.user) {
      requestedItems = (
        (await db.all('SELECT product_id as productId, variant_label as variantLabel, quantity FROM cart_items WHERE user_id = ?', req.user.id)) as Array<{ productId: number; variantLabel: string; quantity: number }>
      );
    } else if (guestId) {
      requestedItems = (
        (await db.all('SELECT product_id as productId, variant_label as variantLabel, quantity FROM cart_items WHERE guest_session_id = ?', guestId)) as Array<{ productId: number; variantLabel: string; quantity: number }>
      );
    }

    if (requestedItems.length === 0) {
      res.status(400).json({ error: 'Your cart is empty.' });
      return;
    }

    // Check rate limit/duplicate order guard within 5 seconds for same normalized phone
    const fiveSecondsAgo = new Date(Date.now() - 5000).toISOString().slice(0, 19).replace('T', ' ');
    const recentDup = await db.get('SELECT id FROM orders WHERE phone = ? AND created_at > ?', normalizedPhone, fiveSecondsAgo);
    if (recentDup) {
      res.status(429).json({ error: 'Order already submitted. Please wait a moment.' });
      return;
    }

    const commissionRate = Math.min(0.5, Math.max(0.01, Number(liveSettings.platform_commission_rate || 0.1)));
    const minOrderAmt = Math.max(0, Number(liveSettings.order_min_amount || 0));
    const maxOrderAmt = Math.max(0, Number(liveSettings.order_max_amount || 0));
    const lowStockThreshold = Math.max(0, Number(liveSettings.product_low_stock_threshold ?? 5));

    let createdOrder: Record<string, unknown> | undefined;

    try {
      const txResult = await db.transaction(async (tx): Promise<Record<string, unknown>> => {
        let subtotal = 0;
        const lowStockMap = new Map<number, { name: string; stock: number }>();
        const verifiedLines: Array<{
          productId: number;
          storeId: number;
          productName: string;
          variantLabel: string;
          imageUrl: string;
          quantity: number;
          originalPrice: number;
          discountPercent: number;
          discountAmount: number;
          unitPrice: number;
          lineTotal: number;
          commissionAmount: number;
          sellerEarning: number;
        }> = [];

        for (const item of requestedItems) {
          const lockSuffix = db.dialect === 'postgres' ? ' FOR UPDATE OF p' : '';
          const prod = (await tx.get(`SELECT p.id, p.store_id, p.name, p.selling_price, p.discount_percent, p.stock_qty, p.status, p.image_url, s.status as store_status
               FROM products p
               JOIN stores s ON s.id = p.store_id
               WHERE p.id = ?${lockSuffix}`, item.productId)) as
            | {
                id: number;
                store_id: number;
                name: string;
                selling_price: number;
                discount_percent: number;
                stock_qty: number;
                status: string;
                image_url?: string;
                store_status: string;
              }
            | undefined;

          if (!prod || (prod.status !== 'approved' && prod.status !== 'published') || prod.store_status !== 'active') {
            throw new Error(`Product #${item.productId} is no longer available.`);
          }
          if (prod.stock_qty < item.quantity) {
            throw new Error(`Insufficient stock for "${prod.name}" (available: ${prod.stock_qty}).`);
          }

          const unitPrice = getEffectiveUnitPrice(prod.selling_price, prod.discount_percent);
          const lineTotal = unitPrice * item.quantity;
          const originalPrice = Math.max(unitPrice, Math.round(Number(prod.selling_price || unitPrice)));
          const lineDiscountAmount = Math.max(0, (originalPrice - unitPrice) * item.quantity);
          const commissionAmount = Math.round(lineTotal * commissionRate);
          const sellerEarning = lineTotal - commissionAmount;
          subtotal += lineTotal;

          const upd = (await tx.run('UPDATE products SET stock_qty = stock_qty - ? WHERE id = ? AND stock_qty >= ?', item.quantity,
            prod.id,
            item.quantity));
          if (upd.changes === 0) {
            throw new Error(`Stock changed for "${prod.name}". Please refresh cart.`);
          }

          const remainingStock = prod.stock_qty - item.quantity;
          if (remainingStock <= lowStockThreshold) {
            lowStockMap.set(prod.id, { name: prod.name, stock: remainingStock });
          }

          verifiedLines.push({
            productId: prod.id,
            storeId: prod.store_id,
            productName: prod.name,
            variantLabel: item.variantLabel,
            imageUrl: String(prod.image_url || ''),
            quantity: item.quantity,
            originalPrice,
            discountPercent: Math.max(0, Number(prod.discount_percent || 0)),
            discountAmount: lineDiscountAmount,
            unitPrice,
            lineTotal,
            commissionAmount,
            sellerEarning,
          });
        }

        if (minOrderAmt > 0 && subtotal < minOrderAmt) {
          throw new Error(`Minimum order subtotal is ৳${minOrderAmt.toLocaleString()}.`);
        }
        if (maxOrderAmt > 0 && subtotal > maxOrderAmt) {
          throw new Error(`Maximum single order subtotal is ৳${maxOrderAmt.toLocaleString()}.`);
        }

        const zone = (await tx.get('SELECT * FROM delivery_zones WHERE division = ?', division.trim())) as
          | { standard_charge: number; free_threshold: number; is_enabled?: number; courier_name?: string }
          | undefined;
        if (zone && zone.is_enabled === 0) {
          throw new Error(`Delivery to ${division.trim()} is currently paused by marketplace administration.`);
        }
        const baseDelivery = zone ? zone.standard_charge : 120;
        const zoneFreeThreshold = zone ? zone.free_threshold : 5000;
        const promoMin = liveSettings.free_shipping_promo_enabled ? Number(liveSettings.free_shipping_promo_min || 0) : 0;
        const freeThreshold =
          liveSettings.free_shipping_promo_enabled && promoMin > 0
            ? Math.min(zoneFreeThreshold, promoMin)
            : zoneFreeThreshold;
        const deliveryCharge = subtotal >= freeThreshold ? 0 : baseDelivery;

        let discountAmount = 0;
        let appliedCoupon = '';
        let appliedCouponId: number | null = null;
        if (couponCode.trim()) {
          const couponLock = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
          const coupon = (await tx.get(`SELECT * FROM coupons WHERE UPPER(code) = UPPER(?) AND is_active = 1${couponLock}`, couponCode.trim())) as
            | { id: number; code: string; discount_type: 'percent' | 'fixed'; discount_value: number; min_order_amount: number; max_discount: number; max_uses?: number; used_count?: number; per_user_limit?: number; expires_at?: string }
            | undefined;
          if (!coupon) {
            throw new Error('Coupon code is invalid or inactive.');
          }
          if (isCouponExpired(coupon.expires_at)) {
            throw new Error(`Coupon "${coupon.code}" has expired.`);
          }
          const maxUses = Number(coupon.max_uses || 0);
          const usedCount = Number(coupon.used_count || 0);
          if (maxUses > 0 && usedCount >= maxUses) {
            throw new Error(`Coupon "${coupon.code}" has reached its maximum redemption limit.`);
          }
          const perUserLimit = Number(coupon.per_user_limit || 0);
          if (perUserLimit > 0) {
            const priorUses = req.user
              ? ((await tx.get('SELECT COUNT(*) as c FROM coupon_redemptions WHERE coupon_id = ? AND (user_id = ? OR customer_phone = ?)', coupon.id, req.user.id, normalizedPhone)) as { c: number }).c
              : ((await tx.get('SELECT COUNT(*) as c FROM coupon_redemptions WHERE coupon_id = ? AND customer_phone = ?', coupon.id, normalizedPhone)) as { c: number }).c;
            if (priorUses >= perUserLimit) {
              throw new Error(`You have already reached the usage limit for coupon "${coupon.code}".`);
            }
          }
          if (subtotal < coupon.min_order_amount) {
            throw new Error(`Minimum order of ৳${coupon.min_order_amount.toLocaleString()} required for ${coupon.code}.`);
          }
          const claimRes = await tx.run(
            'UPDATE coupons SET used_count = used_count + 1 WHERE id = ? AND is_active = 1 AND (max_uses = 0 OR used_count < max_uses)',
            coupon.id
          );
          if (claimRes.changes !== 1) {
            throw new Error(`Coupon "${coupon.code}" is no longer available.`);
          }
          discountAmount =
            coupon.discount_type === 'percent' ? Math.round((subtotal * coupon.discount_value) / 100) : coupon.discount_value;
          if (coupon.max_discount > 0) discountAmount = Math.min(discountAmount, coupon.max_discount);
          discountAmount = Math.min(discountAmount, subtotal);
          appliedCoupon = coupon.code;
          appliedCouponId = coupon.id;
        }

        if (activeMethod.payment_type === 'manual') {
          const dupSub = await tx.get(
            "SELECT id FROM payment_submissions WHERE payment_method = ? AND trx_id_norm = ? AND status IN ('pending', 'under_review', 'verified', 'refund_pending') LIMIT 1",
            activeMethod.code,
            cleanTxId
          );
          const dupTx = await tx.get(
            "SELECT id FROM orders WHERE UPPER(bkash_tx_id) = ? AND order_status != 'cancelled' AND payment_status NOT IN ('failed', 'rejected') LIMIT 1",
            cleanTxId
          );
          if (dupSub || dupTx) {
            throw new Error('Duplicate transaction ID detected. This TrxID has already been used for another order.');
          }
        }

        let loyaltyPointsUsed = 0;
        let loyaltyDiscount = 0;
        const requestedPts = Math.max(0, Math.floor(Number(loyaltyPointsToUse) || 0));
        if (requestedPts > 0) {
          if (!req.user) {
            throw new Error('Sign in to redeem loyalty reward points.');
          }
          if (liveSettings.loyalty_enabled === false) {
            throw new Error('Loyalty point redemption is currently paused.');
          }
          const userPtsRow = await tx.get<{ loyalty_points: number }>('SELECT loyalty_points FROM users WHERE id = ?', req.user.id);
          const availablePts = Math.max(0, Number(userPtsRow?.loyalty_points || 0));
          const pointVal = Math.max(1, Number(liveSettings.loyalty_point_value_bdt ?? 1));
          const maxPct = Math.min(100, Math.max(5, Number(liveSettings.loyalty_max_redeem_percent ?? 25)));
          const maxRedeemBdt = Math.min(Math.max(0, subtotal - discountAmount), Math.floor((subtotal * maxPct) / 100));
          const maxRedeemPts = Math.floor(maxRedeemBdt / pointVal);
          if (requestedPts > availablePts) {
            throw new Error(`Insufficient loyalty points (available: ${availablePts}).`);
          }
          loyaltyPointsUsed = Math.min(requestedPts, maxRedeemPts);
          loyaltyDiscount = loyaltyPointsUsed * pointVal;
        }

        const additionalFee = 0;
        const totalAmount = Math.max(0, subtotal + deliveryCharge - discountAmount - loyaltyDiscount + additionalFee);
        const nowStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const randomSuffix = crypto.randomInt(1000, 9999);
        const orderNumber = `NXR-${nowStr}-${randomSuffix}`;
        const defaultCourier = zone?.courier_name && zone.courier_name !== 'Steadfast Courier' ? zone.courier_name : '';
        const initialCodStatus = activeMethod.payment_type === 'cod' ? 'pending' : 'none';

        const orderRes = (await tx.run(`INSERT INTO orders (
              order_number, customer_id, customer_name, phone, division, district, upazila, full_address,
              delivery_instructions, payment_method, bkash_tx_id, bkash_sender_number,
              payment_status, order_status, subtotal, delivery_charge, discount_amount, coupon_code,
              loyalty_points_used, loyalty_discount, additional_fee, total_amount, courier_name,
              payment_receipt_url, payment_account_snapshot, cod_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, orderNumber,
            req.user?.id ?? null,
            customerName.trim(),
            normalizedPhone,
            division.trim(),
            district.trim(),
            upazila.trim(),
            fullAddress.trim(),
            deliveryInstructions.trim(),
            activeMethod.code,
            cleanTxId,
            cleanSender,
            subtotal,
            deliveryCharge,
            discountAmount,
            appliedCoupon,
            loyaltyPointsUsed,
            loyaltyDiscount,
            additionalFee,
            totalAmount,
            defaultCourier,
            cleanReceiptUrl,
            paymentAccountSnapshot,
            initialCodStatus));

        const orderId = Number(orderRes.lastInsertRowid);
        if (loyaltyPointsUsed > 0 && req.user) {
          await creditLoyaltyPoints(tx, {
            userId: req.user.id,
            orderId,
            delta: -loyaltyPointsUsed,
            reason: `Redeemed on order ${orderNumber}`,
          });
        }

        if (activeMethod.payment_type === 'manual') {
          const subRes = await tx.run(
            `INSERT INTO payment_submissions (
               order_id, order_number, user_id, payment_method, expected_amount, submitted_amount, received_amount,
               sender_number, trx_id, trx_id_norm, sender_bank_name, receipt_url, payment_account_snapshot, note, status
             ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
            orderId,
            orderNumber,
            req.user?.id ?? null,
            activeMethod.code,
            totalAmount,
            totalAmount,
            cleanSender,
            cleanTxId,
            cleanTxId,
            cleanSenderBankName,
            cleanReceiptUrl,
            paymentAccountSnapshot,
            cleanPaymentNote
          );
          await recordPaymentAuditLog(tx, {
            submissionId: Number(subRes.lastInsertRowid),
            orderId,
            orderNumber,
            actorId: req.user?.id ?? null,
            actorName: customerName.trim(),
            actorRole: req.user ? req.user.role : 'guest',
            action: 'PAYMENT_SUBMITTED',
            previousStatus: '',
            newStatus: 'pending',
            amount: totalAmount,
            details: `${activeMethod.display_name} · Sender: ${cleanSender} · TrxID: ${cleanTxId}${cleanReceiptUrl ? ' · Receipt attached' : ''}`,
          });
        } else if (activeMethod.payment_type === 'cod') {
          await recordPaymentAuditLog(tx, {
            orderId,
            orderNumber,
            actorId: req.user?.id ?? null,
            actorName: customerName.trim(),
            actorRole: req.user ? req.user.role : 'guest',
            action: 'COD_ORDER_CREATED',
            previousStatus: '',
            newStatus: 'pending',
            amount: totalAmount,
            details: `Cash on Delivery order placed for ৳${totalAmount}`,
          });
        }

        if (activeMethod.payment_type !== 'cod') {
          await tx.run(
            `INSERT INTO payment_transactions (order_id, gateway_code, tx_type, amount, currency, merchant_invoice, gateway_trx_id, status)
             VALUES (?, ?, 'payment', ?, 'BDT', ?, ?, ?)`,
            orderId,
            activeMethod.code,
            totalAmount,
            orderNumber,
            cleanTxId,
            activeMethod.payment_type === 'manual' ? 'pending' : 'initiated'
          );
        }

        await evaluateOrderFraud(tx, {
          orderId,
          userId: req.user?.id ?? null,
          phone: normalizedPhone,
          paymentMethod: activeMethod.code,
          paymentType: activeMethod.payment_type,
          senderNumber: cleanSender,
          totalAmount,
        });

        if (appliedCouponId) {
          await tx.run(
            'INSERT INTO coupon_redemptions (coupon_id, user_id, customer_phone, order_id) VALUES (?, ?, ?, ?)',
            appliedCouponId,
            req.user?.id ?? null,
            normalizedPhone,
            orderId
          );
        }
        const sellerLinesByStore = new Map<number, typeof verifiedLines>();
        for (const l of verifiedLines) {
          await tx.run(
            `INSERT INTO order_items (
            order_id, product_id, store_id, product_name, variant_label, quantity,
            unit_price, line_total, commission_rate, commission_amount, seller_earning
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            orderId,
            l.productId,
            l.storeId,
            l.productName,
            l.variantLabel,
            l.quantity,
            l.unitPrice,
            l.lineTotal,
            commissionRate,
            l.commissionAmount,
            l.sellerEarning
          );
          const arr = sellerLinesByStore.get(l.storeId);
          if (arr) arr.push(l);
          else sellerLinesByStore.set(l.storeId, [l]);
        }

        for (const [storeId, storeLines] of sellerLinesByStore.entries()) {
          const storeOwner = (await tx.get('SELECT owner_user_id, name FROM stores WHERE id = ?', storeId)) as
            | { owner_user_id: number; name: string }
            | undefined;
          if (!storeOwner) continue;
          const dupNotif = await tx.get<{ id: number }>(
            'SELECT id FROM notifications WHERE user_id = ? AND role_target = ? AND title = ? LIMIT 1',
            storeOwner.owner_user_id,
            'seller',
            `New Order ${orderNumber}`
          );
          if (dupNotif) continue;

          const storeTotalAmount = storeLines.reduce((sum, x) => sum + x.lineTotal, 0);
          const storeNetEarning = storeLines.reduce((sum, x) => sum + x.sellerEarning, 0);
          const itemSummary = storeLines.map((x) => `${x.productName} (x${x.quantity})`).join(', ').slice(0, 180);
          const metadataPayload = {
            type: 'seller_order',
            orderId,
            orderNumber,
            orderDate: new Date().toISOString(),
            storeId,
            storeName: storeOwner.name,
            paymentMethod: activeMethod.display_name,
            paymentCode: activeMethod.code,
            paymentStatus: 'pending',
            storeTotalAmount,
            storeNetEarning,
            customer: {
              name: customerName.trim(),
              phone: normalizedPhone,
              division: division.trim(),
              district: district.trim(),
              upazila: upazila.trim(),
              fullAddress: fullAddress.trim(),
              deliveryInstructions: deliveryInstructions.trim(),
            },
            items: storeLines.map((x) => ({
              productId: x.productId,
              productName: x.productName,
              variantLabel: x.variantLabel,
              imageUrl: x.imageUrl,
              quantity: x.quantity,
              originalPrice: x.originalPrice,
              discountPercent: x.discountPercent,
              discountAmount: x.discountAmount,
              finalUnitPrice: x.unitPrice,
              lineTotal: x.lineTotal,
            })),
          };
          await tx.run(
            'INSERT INTO notifications (user_id, role_target, title, message, metadata_json) VALUES (?, ?, ?, ?, ?)',
            storeOwner.owner_user_id,
            'seller',
            `New Order ${orderNumber}`,
            `${customerName.trim()} (${division.trim()}) ordered: ${itemSummary} · ৳${storeTotalAmount.toLocaleString()} (${activeMethod.display_name}).`,
            JSON.stringify(metadataPayload)
          );
        }

        if (!Array.isArray(directItems) || directItems.length === 0) {
          if (req.user) {
            (await tx.run('DELETE FROM cart_items WHERE user_id = ?', req.user.id));
          } else if (guestId) {
            (await tx.run('DELETE FROM cart_items WHERE guest_session_id = ?', guestId));
          }
        }

        if (liveSettings.notify_new_order !== false) {
          (await tx.run('INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)', 'admin',
            `New Order ${orderNumber}`,
            `${customerName.trim()} placed a ৳${totalAmount.toLocaleString()} order via ${activeMethod.display_name}.`));
        }
        if (activeMethod.payment_type === 'manual' && liveSettings.notify_payment_submitted !== false) {
          (await tx.run('INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)', 'admin',
            `Payment Verification Required (${orderNumber})`,
            `${activeMethod.display_name} TrxID ${cleanTxId} from ${cleanSender} awaits verification.`));
        }
        const lowStockAlerts = Array.from(lowStockMap.values());
        if (liveSettings.notify_low_stock !== false && lowStockAlerts.length > 0) {
          for (const alert of lowStockAlerts) {
            (await tx.run('INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)', 'admin',
              `Low Stock Alert`,
              `"${alert.name}" has ${alert.stock} units remaining.`));
          }
        }

        const orderRecord = (await tx.get('SELECT * FROM orders WHERE id = ?', orderId)) as Record<string, unknown>;
        orderRecord.items = (await tx.all('SELECT * FROM order_items WHERE order_id = ?', orderId));
        return orderRecord;
      });

      createdOrder = txResult;
      if (createdOrder) {
        const orderId = Number(createdOrder.id);
        broadcastOrderChange({
          orderId,
          orderNumber: String(createdOrder.order_number),
          orderStatus: String(createdOrder.order_status),
          paymentStatus: String(createdOrder.payment_status),
          customerId: req.user?.id ?? null,
          storeIds: await getOrderStoreIds(orderId),
        });
        for (const it of requestedItems) {
          const updatedProd = await fetchEnrichedProductById(it.productId);
          if (updatedProd) {
            broadcastProductEvent('product:updated', { product: updatedProd }, { status: String(updatedProd.status) });
          }
        }
      }
      res.status(201).json({ order: createdOrder });
    } catch (err) {
      if (err instanceof DatabaseNotConfiguredError || err instanceof StorageNotConfiguredError) {
        throw err;
      }
      if (err instanceof HttpError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to complete order.';
      const isDupTrx =
        msg.includes('Duplicate transaction ID') ||
        msg.includes('idx_pay_sub_unique_trx') ||
        msg.includes('UNIQUE constraint failed: payment_submissions') ||
        (err as { code?: string })?.code === '23505';
      res.status(isDupTrx ? 409 : 400).json({
        error: isDupTrx
          ? 'Duplicate transaction ID detected. This TrxID has already been used for another order.'
          : msg,
      });
    }
  }));

  router.get('/orders/my', requireAuth, asyncHandler(async (req, res) => {
    const orders = (await db.all('SELECT * FROM orders WHERE customer_id = ? ORDER BY created_at DESC', req.user!.id)) as Array<
      Record<string, unknown>
    >;
    if (orders.length > 0) {
      const orderIds = orders.map((o) => Number(o.id)).filter((id) => Number.isInteger(id) && id > 0);
      const placeholders = orderIds.map(() => '?').join(',');
      const [allItems, allReturns, allSubs, allShipments] = await Promise.all([
        db.all<Record<string, unknown>>(`SELECT * FROM order_items WHERE order_id IN (${placeholders})`, ...orderIds),
        db.all<Record<string, unknown>>(`SELECT * FROM return_requests WHERE order_id IN (${placeholders})`, ...orderIds),
        db.all<Record<string, unknown>>(
          `SELECT * FROM payment_submissions WHERE order_id IN (${placeholders}) ORDER BY id DESC`,
          ...orderIds
        ),
        db.all<Record<string, unknown>>(
          `SELECT id, order_id, order_number, store_id, courier_code, tracking_code, invoice, courier_status, note, last_synced_at, created_at
           FROM courier_shipments WHERE order_id IN (${placeholders}) ORDER BY id DESC`,
          ...orderIds
        ),
      ]);

      const groupByOrder = (rows: Array<Record<string, unknown>>) => {
        const map = new Map<number, Array<Record<string, unknown>>>();
        for (const r of rows) {
          const oid = Number(r.order_id);
          const list = map.get(oid);
          if (list) list.push(r);
          else map.set(oid, [r]);
        }
        return map;
      };

      const itemsMap = groupByOrder(allItems);
      const returnsMap = groupByOrder(allReturns);
      const subsMap = groupByOrder(allSubs);
      const shipsMap = groupByOrder(allShipments);

      for (const o of orders) {
        const oid = Number(o.id);
        const orderShips = shipsMap.get(oid) || [];
        const latestShip = orderShips[0] as Record<string, unknown> | undefined;
        o.items = itemsMap.get(oid) || [];
        o.returns = returnsMap.get(oid) || [];
        o.payment_submissions = subsMap.get(oid) || [];
        o.courier_shipments = orderShips;
        o.shipment_status = String(latestShip?.courier_status || o.steadfast_status || '');
        o.shipment_note = String(latestShip?.note || '');
        o.shipment_updated_at = String(latestShip?.last_synced_at || latestShip?.created_at || '');
        o.customer_avatar_url = req.user!.avatar_url || '';
      }
    }

    const [notifications, unreadRow, userPtsRow] = await Promise.all([
      db.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30', req.user!.id) as Promise<
        Array<Record<string, unknown>>
      >,
      db.get<{ c: number }>('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0', req.user!.id),
      db.get<{ loyalty_points: number }>('SELECT loyalty_points FROM users WHERE id = ?', req.user!.id),
    ]);
    res.json({
      orders,
      notifications,
      unreadNotificationCount: Number(unreadRow?.c || 0),
      loyaltyPoints: Number(userPtsRow?.loyalty_points || 0),
    });
  }));

  router.get('/orders/track/:orderNumber', trackLimiter, asyncHandler(async (req, res) => {
    const phone = String(req.query.phone || '').trim();
    const order = (await db.get('SELECT * FROM orders WHERE UPPER(order_number) = UPPER(?)', req.params.orderNumber.trim())) as
      | Record<string, unknown>
      | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order number not found.' });
      return;
    }

    const isOwner = req.user && (req.user.role === 'admin' || req.user.id === order.customer_id);
    const cleanInputPhone = phone.replace(/\D/g, '');
    const cleanOrderPhone = String(order.phone || '').replace(/\D/g, '');
    const matchLen = cleanInputPhone.length >= 10 ? 10 : Math.min(cleanInputPhone.length, 8);
    const phoneMatches =
      cleanInputPhone.length >= 6 &&
      cleanOrderPhone.length >= matchLen &&
      cleanOrderPhone.endsWith(cleanInputPhone.slice(-matchLen));

    if (!isOwner && !phoneMatches) {
      res.status(403).json({ error: 'Provide at least the last 6 digits of the matching order phone number.' });
      return;
    }

    const [items, subs, shipments] = await Promise.all([
      db.all('SELECT * FROM order_items WHERE order_id = ?', order.id),
      db.all(
        `SELECT id, payment_method, expected_amount, submitted_amount, received_amount, sender_number, trx_id,
                sender_bank_name, status, rejection_reason, created_at, updated_at
         FROM payment_submissions
         WHERE order_id = ?
         ORDER BY id DESC`,
        order.id
      ),
      db.all<Record<string, unknown>>(
        `SELECT id, order_id, order_number, courier_code, tracking_code, invoice, courier_status, note, last_synced_at, created_at
         FROM courier_shipments
         WHERE order_id = ?
         ORDER BY id DESC`,
        order.id
      ),
    ]);
    const latestShip = shipments[0] as Record<string, unknown> | undefined;
    order.items = items;
    order.payment_submissions = subs;
    order.courier_shipments = shipments;
    order.shipment_status = String(latestShip?.courier_status || order.steadfast_status || '');
    order.shipment_note = String(latestShip?.note || '');
    order.shipment_updated_at = String(latestShip?.last_synced_at || latestShip?.created_at || '');
    if (isOwner && order.customer_id) {
      const custProfile = await db.get<{ avatar_url?: string }>(
        'SELECT avatar_url FROM profiles WHERE user_id = ?',
        Number(order.customer_id)
      );
      order.customer_avatar_url = custProfile?.avatar_url || '';
    }
    if (!isOwner) {
      delete order.payment_receipt_url;
    }
    res.json({ order });
  }));

  router.post('/orders/:id/cancel', requireAuth, asyncHandler(async (req, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const liveSettings = await getAllSettingsMap();
    if (liveSettings.order_allow_customer_cancel === false) {
      res.status(403).json({ error: 'Customer self-cancellation is currently disabled. Please contact support.' });
      return;
    }

    let cancelledOrder: Record<string, unknown> | undefined;
    let items: Array<{ product_id: number; quantity: number }> = [];
    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const order = (await tx.get(`SELECT * FROM orders WHERE id = ?${lockClause}`, orderId)) as Record<string, unknown> | undefined;
      if (!order || Number(order.customer_id) !== req.user!.id) {
        throw new HttpError(404, 'Order not found.');
      }
      if (!['pending', 'confirmed'].includes(String(order.order_status))) {
        throw new HttpError(400, 'Only pending or confirmed orders can be cancelled.');
      }
      const upd = await tx.run(
        "UPDATE orders SET order_status = 'cancelled' WHERE id = ? AND order_status IN ('pending', 'confirmed')",
        orderId
      );
      if (upd.changes !== 1) {
        throw new HttpError(409, 'Order status changed; cancellation skipped.');
      }
      items = (await tx.all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', orderId)) as Array<{
        product_id: number;
        quantity: number;
      }>;
      for (const it of items) {
        await tx.run("UPDATE products SET stock_qty = stock_qty + ?, updated_at = datetime('now') WHERE id = ?", it.quantity, it.product_id);
      }
      await tx.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
        'admin',
        `Order ${order.order_number} Cancelled`,
        `${req.user!.name} cancelled their order.`
      );
      cancelledOrder = order;
    });

    if (cancelledOrder) {
      broadcastOrderChange({
        orderId,
        orderNumber: String(cancelledOrder.order_number),
        orderStatus: 'cancelled',
        paymentStatus: String(cancelledOrder.payment_status),
        customerId: req.user!.id,
        storeIds: await getOrderStoreIds(orderId),
      });
    }
    for (const it of items) {
      const p = await fetchEnrichedProductById(it.product_id);
      if (p) broadcastProductEvent('product:updated', { product: p }, { status: String(p.status) });
    }
    res.json({ ok: true });
  }));

  router.post('/orders/:id/return', requireAuth, asyncHandler(async (req, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const { reason } = req.body as { reason?: string };
    const cleanReason = String(reason || '').trim();
    if (!cleanReason || cleanReason.length > 1000) {
      res.status(400).json({ error: 'Return reason (1-1000 characters) is required.' });
      return;
    }
    const liveSettings = await getAllSettingsMap();
    const returnWindowDays = Math.max(0, Number(liveSettings.order_return_window_days || 0));

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const order = (await tx.get(
        `SELECT id, customer_id, order_number, order_status, created_at FROM orders WHERE id = ?${lockClause}`,
        orderId
      )) as { id: number; customer_id: number; order_number: string; order_status: string; created_at: string } | undefined;

      if (!order || order.customer_id !== req.user!.id) {
        throw new HttpError(404, 'Order not found.');
      }
      if (order.order_status !== 'delivered') {
        throw new HttpError(400, 'Return requests can only be filed for delivered orders.');
      }
      const existingReturn = await tx.get(
        "SELECT id FROM return_requests WHERE order_id = ? AND status IN ('pending', 'approved', 'refunded') LIMIT 1",
        orderId
      );
      if (existingReturn) {
        throw new HttpError(409, 'A return request has already been submitted for this order.');
      }

      if (returnWindowDays > 0 && order.created_at) {
        const createdMs = Date.parse(`${String(order.created_at).replace(' ', 'T')}Z`);
        if (Number.isFinite(createdMs) && (Date.now() - createdMs) / 86_400_000 > returnWindowDays) {
          throw new HttpError(400, `Return window of ${returnWindowDays} days has expired for this order.`);
        }
      }

      await tx.run('INSERT INTO return_requests (order_id, user_id, reason) VALUES (?, ?, ?)', orderId, req.user!.id, cleanReason);
      await tx.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
        'admin',
        `Return Request on ${order.order_number}`,
        `${req.user!.name} requested a return: ${cleanReason.slice(0, 140)}`
      );
    });
    res.status(201).json({ ok: true });
  }));

  // ==================== SUPPORT TICKETS (PUBLIC + CUSTOMER + SELLER) ====================
  router.post('/support/tickets', orderLimiter, asyncHandler(async (req, res) => {
    const {
      customerName,
      customerEmail = '',
      customerPhone = '',
      category = 'Others',
      priority = 'medium',
      attachmentUrl = '',
      subject,
      message,
    } = req.body as {
      customerName?: string;
      customerEmail?: string;
      customerPhone?: string;
      category?: string;
      priority?: string;
      attachmentUrl?: string;
      subject?: string;
      message?: string;
    };
    const finalName = String(customerName || req.user?.name || '').trim();
    const finalEmail = String(customerEmail || req.user?.email || '').trim();
    const finalPhone = String(customerPhone || req.user?.phone || '').trim();
    const cleanSubject = String(subject || '').trim();
    const cleanMessage = String(message || '').trim();
    if (!finalName || !cleanSubject || !cleanMessage) {
      res.status(400).json({ error: 'Name, subject, and message are required to open a support ticket.' });
      return;
    }
    if (finalEmail && !EMAIL_REGEX.test(finalEmail)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (cleanSubject.length > 200 || cleanMessage.length > 4000) {
      res.status(400).json({ error: 'Subject must be under 200 characters and message under 4000 characters.' });
      return;
    }

    let cleanAttachment = String(attachmentUrl || '').trim().split('?')[0];
    if (cleanAttachment) {
      if (!cleanAttachment.startsWith('/api/payments/receipts/') || !sanitizeReceiptFilename(cleanAttachment.slice('/api/payments/receipts/'.length))) {
        res.status(400).json({ error: 'Invalid screenshot attachment reference.' });
        return;
      }
    }

    const accountType = req.user?.role === 'seller' ? 'seller' : 'customer';
    const cleanCategory = normalizeTicketCategory(category);
    const cleanPriority = normalizeTicketPriority(priority);
    const ticketCode = generateTicketCode();

    const r = await db.run(
      `INSERT INTO support_tickets (
         ticket_code, user_id, account_type, customer_name, customer_email, customer_phone,
         category, priority, subject, message, attachment_url, source_channel
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ticketCode,
      req.user?.id ?? null,
      accountType,
      finalName,
      finalEmail,
      finalPhone,
      cleanCategory,
      cleanPriority,
      cleanSubject,
      cleanMessage,
      cleanAttachment,
      accountType === 'seller' ? 'seller_portal' : 'web'
    );
    const ticketId = Number(r.lastInsertRowid);
    await db.run(
      `INSERT INTO support_ticket_messages (ticket_id, sender_user_id, sender_name, sender_role, message, attachment_url)
       VALUES (?, ?, ?, ?, ?, ?)`,
      ticketId,
      req.user?.id ?? null,
      finalName,
      accountType,
      cleanMessage,
      cleanAttachment
    );

    const liveSettings = await getAllSettingsMap();
    if (liveSettings.notify_support_ticket !== false) {
      await db.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
        'admin',
        `New ${accountType === 'seller' ? 'Seller ' : ''}Support Ticket (${ticketCode})`,
        `${finalName} [${cleanPriority.toUpperCase()}]: ${cleanSubject}`
      );
    }

    const ticket = await db.get('SELECT * FROM support_tickets WHERE id = ?', ticketId);
    res.status(201).json({ ticket });
  }));

  router.get('/support/tickets/my', requireAuth, asyncHandler(async (req, res) => {
    const tickets = await db.all(
      `SELECT st.*,
              (SELECT COUNT(*) FROM support_ticket_messages stm WHERE stm.ticket_id = st.id) as message_count
       FROM support_tickets st
       WHERE st.user_id = ? OR (st.customer_email != '' AND LOWER(st.customer_email) = LOWER(?))
       ORDER BY st.updated_at DESC, st.id DESC`,
      req.user!.id,
      req.user!.email
    );
    res.json({ tickets });
  }));

  // ==================== SELLER DASHBOARD ROUTES ====================
  router.get('/seller/dashboard', requireSeller, asyncHandler(async (req, res) => {
    const storeId = req.user!.storeId;
    if (!storeId) {
      res.status(404).json({ error: 'Seller store profile not found.' });
      return;
    }

    const [
      store,
      financials,
      products,
      orders,
      payouts,
      reviews,
      notifications,
      topProducts,
      wallet,
      ledger,
    ] = await Promise.all([
      db.get('SELECT * FROM stores WHERE id = ?', storeId),
      getStoreFinancials(storeId),
      db.all(`SELECT p.*, c.name as category_name
         FROM products p
         JOIN categories c ON c.id = p.category_id
         WHERE p.store_id = ?
         ORDER BY p.id DESC`, storeId),
      db.all(`SELECT oi.*, o.order_number, o.customer_name, o.division, o.district, o.payment_method, o.payment_status, o.order_status, o.created_at
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         WHERE oi.store_id = ?
         ORDER BY o.created_at DESC`, storeId),
      db.all('SELECT * FROM payouts WHERE store_id = ? ORDER BY requested_at DESC', storeId),
      db.all(`SELECT r.*, p.name as product_name
         FROM reviews r
         JOIN products p ON p.id = r.product_id
         WHERE p.store_id = ?
         ORDER BY r.created_at DESC`, storeId),
      db.all("SELECT * FROM notifications WHERE user_id = ? OR (user_id IS NULL AND role_target = 'seller') ORDER BY id DESC LIMIT 30", req.user!.id),
      db.all(`SELECT p.id, p.name, c.name as category_name, p.selling_price, p.stock_qty, p.rating_avg,
                COALESCE(SUM(CASE WHEN o.id IS NOT NULL AND o.order_status != 'cancelled' AND o.payment_status NOT IN ('refunded', 'failed') THEN oi.quantity ELSE 0 END), 0) as units_sold,
                COALESCE(SUM(CASE WHEN o.id IS NOT NULL AND o.order_status != 'cancelled' AND o.payment_status NOT IN ('refunded', 'failed') THEN oi.seller_earning ELSE 0 END), 0) as net_revenue
         FROM products p
         JOIN categories c ON c.id = p.category_id
         LEFT JOIN order_items oi ON oi.product_id = p.id
         LEFT JOIN orders o ON o.id = oi.order_id
         WHERE p.store_id = ?
         GROUP BY p.id, c.name
         ORDER BY units_sold DESC, p.rating_avg DESC
         LIMIT 6`, storeId),
      db.get('SELECT * FROM seller_wallets WHERE store_id = ?', storeId),
      db.all('SELECT * FROM seller_ledger WHERE store_id = ? ORDER BY id DESC LIMIT 40', storeId),
    ]);

    res.json({ store, financials, wallet, ledger, products, orders, payouts, reviews, notifications, topProducts });
  }));

  router.put('/seller/store', requireSeller, asyncHandler(async (req, res) => {
    const storeId = req.user!.storeId;
    if (!storeId) {
      res.status(404).json({ error: 'Store not found.' });
      return;
    }
    const storeRow = (await db.get('SELECT status FROM stores WHERE id = ? AND owner_user_id = ?', storeId, req.user!.id)) as
      | { status: string }
      | undefined;
    if (!storeRow) {
      res.status(403).json({ error: 'Store ownership verification failed.' });
      return;
    }
    if (storeRow.status === 'suspended') {
      res.status(403).json({ error: 'Suspended stores cannot edit their profile.' });
      return;
    }
    const { name, description, division, district, tagline, accentColor, bannerUrl, logoUrl } = req.body as Record<string, string>;
    if (!name?.trim() || name.trim().length > 120) {
      res.status(400).json({ error: 'Valid store name (1-120 chars) is required.' });
      return;
    }
    const cleanBanner = bannerUrl !== undefined ? String(bannerUrl || '').trim() : null;
    const cleanLogo = logoUrl !== undefined ? String(logoUrl || '').trim() : null;
    if ((cleanBanner && !isSafeAssetOrHttpUrl(cleanBanner)) || (cleanLogo && !isSafeAssetOrHttpUrl(cleanLogo))) {
      res.status(400).json({ error: 'Invalid store banner or logo URL.' });
      return;
    }
    const cleanAccent = accentColor !== undefined && /^#[0-9a-fA-F]{6}$/.test(accentColor.trim()) ? accentColor.trim() : null;
    (await db.run(
      `UPDATE stores SET
        name = ?,
        description = ?,
        division = ?,
        district = ?,
        tagline = COALESCE(?, tagline),
        accent_color = COALESCE(?, accent_color),
        banner_url = COALESCE(?, banner_url),
        logo_url = COALESCE(?, logo_url)
       WHERE id = ? AND owner_user_id = ?`,
      name.trim(),
      (description || '').trim().slice(0, 1000),
      (division || 'Dhaka').trim().slice(0, 60) || 'Dhaka',
      (district || 'Dhaka').trim().slice(0, 60) || 'Dhaka',
      tagline !== undefined ? tagline.trim().slice(0, 140) : null,
      cleanAccent,
      cleanBanner,
      cleanLogo,
      storeId,
      req.user!.id
    ));
    await logActivity(req.user!.id, req.user!.name, 'seller', 'SELLER_STORE_UPDATED', 'store', String(storeId), name.trim());
    broadcastPublicEvent('store:changed', { storeId });
    res.json({ store: (await db.get('SELECT * FROM stores WHERE id = ?', storeId)) });
  }));

  router.post('/seller/products', requireSeller, asyncHandler(async (req, res) => {
    const storeId = req.user!.storeId;
    if (!storeId) {
      res.status(404).json({ error: 'Store not found.' });
      return;
    }
    const storeRow = (await db.get('SELECT status FROM stores WHERE id = ? AND owner_user_id = ?', storeId, req.user!.id)) as
      | { status: string }
      | undefined;
    if (!storeRow || storeRow.status !== 'active') {
      res.status(403).json({
        error:
          storeRow?.status === 'pending'
            ? 'Your store is pending admin approval. You can list products once an administrator approves your store.'
            : 'Your active store ownership could not be verified or store is suspended.',
      });
      return;
    }
    const liveSettings = await getAllSettingsMap();
    if (liveSettings.seller_product_upload_enabled === false) {
      res.status(403).json({
        error: 'Seller product uploads are currently paused by the marketplace administrator.',
      });
      return;
    }
    const {
      categoryId,
      subcategory = '',
      name,
      brand,
      description,
      specifications = {},
      referencePrice,
      applyPlus50 = true,
      customSellingPrice,
      discountPercent = 0,
      stockQty = 0,
      condition = 'new',
      freeDelivery,
      imageUrl = '',
      images,
      variants = ['Standard'],
      sourceReference = '',
      submitMode,
      status: requestedStatus,
      seoTitle = '',
      seoDescription = '',
    } = req.body as {
      categoryId?: number;
      subcategory?: string;
      name?: string;
      brand?: string;
      description?: string;
      specifications?: Record<string, string>;
      referencePrice?: number;
      applyPlus50?: boolean;
      customSellingPrice?: number;
      discountPercent?: number;
      stockQty?: number;
      condition?: string;
      freeDelivery?: boolean;
      imageUrl?: string;
      images?: string[];
      variants?: string[];
      sourceReference?: string;
      submitMode?: string;
      status?: string;
      seoTitle?: string;
      seoDescription?: string;
    };

    const rawRequestedStatus = String(requestedStatus || submitMode || '').trim().toLowerCase();
    if (['approved', 'published', 'archived'].includes(rawRequestedStatus)) {
      res.status(403).json({ error: 'Sellers cannot approve or publish products directly. Submit your product for Admin review.' });
      return;
    }

    if (!name?.trim() || !brand?.trim() || !description?.trim() || !categoryId) {
      res.status(400).json({ error: 'Category, product name, brand, and description are required.' });
      return;
    }
    const parsedRef = Number(referencePrice);
    if (!Number.isFinite(parsedRef) || parsedRef <= 0) {
      res.status(400).json({ error: 'Valid positive reference price is required.' });
      return;
    }
    const refPrice = Math.max(1, Math.round(parsedRef));
    const parsedCustom = Number(customSellingPrice);
    const sellingPrice = applyPlus50
      ? refPrice + 50
      : Math.max(1, Math.round(Number.isFinite(parsedCustom) && parsedCustom > 0 ? parsedCustom : refPrice));
    const imgValidation = sanitizeProductImagesList(images, imageUrl);
    if (!imgValidation.ok) {
      res.status(400).json({ error: imgValidation.error });
      return;
    }

    const maxProducts = Math.max(1, Number(liveSettings.seller_max_products || 500));
    const currentProductCount = ((await db.get('SELECT COUNT(*) as c FROM products WHERE store_id = ?', storeId)) as { c: number }).c;
    if (currentProductCount >= maxProducts) {
      res.status(403).json({ error: `Store product limit (${maxProducts}) reached under current marketplace policy.` });
      return;
    }

    const cleanCategoryId = parsePositiveIntId(categoryId);
    if (!cleanCategoryId) {
      res.status(400).json({ error: 'Please select a valid category.' });
      return;
    }
    const cat = (await db.get('SELECT id, slug, is_visible FROM categories WHERE id = ?', cleanCategoryId)) as
      | { id: number; slug: string; is_visible: number }
      | undefined;
    if (!cat) {
      res.status(400).json({ error: 'Selected category does not exist.' });
      return;
    }
    if (Number(cat.is_visible) === 0) {
      res.status(400).json({ error: 'Selected category is currently inactive. Please choose an active category.' });
      return;
    }
    const cleanImages = imgValidation.urls;
    const img = cleanImages[0] || '';
    const slug = `${slugify(name)}-${Date.now().toString(36)}`;
    const parsedDisc = Number(discountPercent);
    const parsedStock = Number(stockQty);
    const initialStatus =
      rawRequestedStatus === 'draft'
        ? 'draft'
        : liveSettings.product_require_admin_approval === false
          ? 'approved'
          : 'pending_review';
    const cleanCondition = condition === 'refurbished' ? 'refurbished' : 'new';
    const cleanFreeDelivery = freeDelivery !== undefined ? (freeDelivery ? 1 : 0) : sellingPrice >= 3000 ? 1 : 0;
    const cleanSeoTitle = String(seoTitle || '').trim().slice(0, 120);
    const cleanSeoDesc = String(seoDescription || '').trim().slice(0, 320);

    const parsedVariants = Array.isArray(variants)
      ? variants.map((v) => String(v || '').trim().slice(0, 80)).filter(Boolean).slice(0, 25)
      : [];
    const safeVariants = parsedVariants.length > 0 ? parsedVariants : ['Standard'];
    const safeSpecs =
      specifications && typeof specifications === 'object' && !Array.isArray(specifications) ? specifications : {};

    const r = (await db.run(`INSERT INTO products (
          seller_id, store_id, category_id, subcategory, name, slug, brand, description,
          specifications_json, reference_price, selling_price, discount_percent, free_delivery, condition, stock_qty,
          image_url, gallery_json, variants_json, status, seo_title, seo_description, verification_status, source_reference, is_new_arrival
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_verification', ?, 1)`, req.user!.id,
        storeId,
        Number(categoryId),
        subcategory.trim(),
        name.trim(),
        slug,
        brand.trim(),
        description.trim(),
        JSON.stringify(safeSpecs),
        refPrice,
        sellingPrice,
        Math.min(85, Math.max(0, Number.isFinite(parsedDisc) ? Math.round(parsedDisc) : 0)),
        cleanFreeDelivery,
        cleanCondition,
        Math.max(0, Number.isFinite(parsedStock) ? Math.floor(parsedStock) : 0),
        img,
        JSON.stringify(cleanImages),
        JSON.stringify(safeVariants),
        initialStatus,
        cleanSeoTitle,
        cleanSeoDesc,
        sourceReference.trim()));

    if (initialStatus !== 'draft') {
      (await db.run('INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)', 'admin',
        initialStatus === 'pending_review' ? 'New Seller Product Pending Approval' : 'New Seller Product Published',
        `${name.trim()} submitted by ${req.user!.name} (${initialStatus}).`));
    }

    await logActivity(req.user!.id, req.user!.name, 'seller', 'SELLER_PRODUCT_CREATED', 'product', String(r.lastInsertRowid), `${name.trim()} (${initialStatus})`);
    const createdProd = await fetchEnrichedProductById(Number(r.lastInsertRowid));
    if (createdProd) {
      invalidatePublicCache();
      broadcastProductEvent('product:created', { product: createdProd }, { status: String(createdProd.status), storeId });
    }
    res.status(201).json({ product: createdProd });
  }));

  router.post('/seller/upload-product-images', requireSeller, asyncHandler(async (req, res) => {
    await handleProductImageUpload(req, res, 'seller');
  }));

  router.delete('/seller/upload-product-images', requireSeller, asyncHandler(async (req, res) => {
    const storeId = req.user!.storeId;
    if (!storeId) {
      res.status(403).json({ error: 'Seller store account required.' });
      return;
    }
    const storeRow = (await db.get('SELECT status FROM stores WHERE id = ? AND owner_user_id = ?', storeId, req.user!.id)) as
      | { status: string }
      | undefined;
    if (!storeRow || storeRow.status !== 'active') {
      res.status(403).json({ error: 'Your store is suspended or ownership could not be verified.' });
      return;
    }
    const { url } = (req.body || {}) as { url?: string };
    const cleanUrl = String(url || '').trim();
    if (!isManagedUploadUrl(cleanUrl)) {
      res.json({ ok: true, skipped: true });
      return;
    }
    const scopeMatch = cleanUrl.match(/prod-(admin|s\d+)-/);
    if (!scopeMatch || scopeMatch[1] !== `s${storeId}`) {
      res.status(403).json({ error: 'You do not have permission to delete this uploaded file.' });
      return;
    }
    const ownerCheck = (await db.get(
      "SELECT id FROM products WHERE store_id != ? AND (image_url = ? OR gallery_json LIKE ? ESCAPE '\\') LIMIT 1",
      storeId,
      cleanUrl,
      `%${escapeSqlLike(cleanUrl)}%`
    ));
    if (ownerCheck) {
      res.status(403).json({ error: 'Image is in use by another store.' });
      return;
    }
    await cleanupUnusedProductImageFiles([cleanUrl]);
    res.json({ ok: true });
  }));

  router.put('/seller/products/:id', requireSeller, asyncHandler(async (req, res) => {
    const productId = parsePositiveIntId(req.params.id);
    if (!productId) {
      res.status(400).json({ error: 'Invalid product ID.' });
      return;
    }
    const storeId = req.user!.storeId;
    const storeRow = storeId
      ? ((await db.get('SELECT status FROM stores WHERE id = ? AND owner_user_id = ?', storeId, req.user!.id)) as
          | { status: string }
          | undefined)
      : undefined;
    if (!storeRow || storeRow.status !== 'active') {
      res.status(403).json({ error: 'Your store is suspended or ownership could not be verified.' });
      return;
    }
    const existing = (await db.get('SELECT * FROM products WHERE id = ? AND store_id = ?', productId, storeId)) as
      | Record<string, unknown>
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Product not found in your store.' });
      return;
    }

    const {
      name,
      brand,
      description,
      categoryId,
      subcategory,
      variants,
      referencePrice,
      sellingPrice,
      discountPercent,
      stockQty,
      stockDelta,
      condition,
      freeDelivery,
      imageUrl,
      images,
      status: requestedStatus,
      action,
      submitForReview,
      seoTitle,
      seoDescription,
    } = req.body as {
      name?: string;
      brand?: string;
      description?: string;
      categoryId?: number;
      subcategory?: string;
      variants?: string[];
      referencePrice?: number;
      sellingPrice?: number;
      discountPercent?: number;
      stockQty?: number;
      stockDelta?: number;
      condition?: string;
      freeDelivery?: boolean;
      imageUrl?: string;
      images?: string[];
      status?: string;
      action?: string;
      submitForReview?: boolean;
      seoTitle?: string;
      seoDescription?: string;
    };

    const reqStatusNorm = String(requestedStatus || '').trim().toLowerCase();
    if (['approved', 'published'].includes(reqStatusNorm)) {
      res.status(403).json({ error: 'Sellers cannot approve or publish their own products. Admin approval is required.' });
      return;
    }

    let nextStatus: string | null = null;
    let shouldClearRejection = false;
    if (submitForReview === true || action === 'submit_for_review' || reqStatusNorm === 'pending_review' || reqStatusNorm === 'pending') {
      nextStatus = 'pending_review';
      shouldClearRejection = true;
    } else if (action === 'save_draft' || reqStatusNorm === 'draft') {
      nextStatus = 'draft';
    } else if (reqStatusNorm === 'archived') {
      nextStatus = 'archived';
    } else if (reqStatusNorm && !['draft', 'pending', 'pending_review', 'archived'].includes(reqStatusNorm)) {
      res.status(403).json({ error: 'Sellers may only save drafts, archive, or submit products for Admin review.' });
      return;
    }

    let nextImg: string | null = null;
    let nextGalleryJson: string | null = null;
    if (images !== undefined) {
      const imgValidation = sanitizeProductImagesList(images);
      if (!imgValidation.ok) {
        res.status(400).json({ error: imgValidation.error });
        return;
      }
      nextImg = imgValidation.urls[0] || '';
      nextGalleryJson = JSON.stringify(imgValidation.urls);
    } else if (imageUrl !== undefined) {
      const imgValidation = sanitizeProductImagesList(undefined, imageUrl);
      if (!imgValidation.ok) {
        res.status(400).json({ error: imgValidation.error });
        return;
      }
      nextImg = imgValidation.urls[0] || '';
      nextGalleryJson = JSON.stringify(imgValidation.urls);
    }

    if (categoryId !== undefined) {
      const cleanEditCatId = parsePositiveIntId(categoryId);
      if (!cleanEditCatId) {
        res.status(400).json({ error: 'Please select a valid category.' });
        return;
      }
      const cat = (await db.get('SELECT id, is_visible FROM categories WHERE id = ?', cleanEditCatId)) as
        | { id: number; is_visible: number }
        | undefined;
      if (!cat) {
        res.status(400).json({ error: 'Selected category does not exist.' });
        return;
      }
      if (Number(cat.is_visible) === 0 && cleanEditCatId !== Number(existing.category_id)) {
        res.status(400).json({ error: 'Cannot move product to an inactive category. Please choose an active category.' });
        return;
      }
    }
    if (sellingPrice !== undefined && (!Number.isFinite(Number(sellingPrice)) || Number(sellingPrice) <= 0)) {
      res.status(400).json({ error: 'Selling price must be a positive number.' });
      return;
    }
    if (referencePrice !== undefined && (!Number.isFinite(Number(referencePrice)) || Number(referencePrice) <= 0)) {
      res.status(400).json({ error: 'Reference price must be a positive number.' });
      return;
    }
    if (condition !== undefined && condition !== 'new' && condition !== 'refurbished') {
      res.status(400).json({ error: 'Condition must be "new" or "refurbished".' });
      return;
    }

    const cleanVariants = Array.isArray(variants)
      ? variants.map((v) => String(v || '').trim()).filter(Boolean)
      : null;
    const nextReference = referencePrice !== undefined ? Math.max(1, Math.round(Number(referencePrice))) : null;
    const nextSelling = sellingPrice !== undefined ? Math.max(1, Math.round(Number(sellingPrice))) : null;
    const nextFreeDelivery =
      freeDelivery !== undefined
        ? freeDelivery
          ? 1
          : 0
        : nextSelling !== null
          ? nextSelling >= 3000
            ? 1
            : 0
          : null;
    const hasStockDelta = stockDelta !== undefined && Number.isFinite(Number(stockDelta)) && stockQty === undefined;
    const cleanDelta = hasStockDelta ? Math.trunc(Number(stockDelta)) : 0;
    const cleanSeoTitle = seoTitle !== undefined ? String(seoTitle).trim().slice(0, 120) : null;
    const cleanSeoDesc = seoDescription !== undefined ? String(seoDescription).trim().slice(0, 320) : null;

    const oldUrls = extractProductImageUrls(existing);
    if (hasStockDelta) {
      await db.run(
        `UPDATE products SET
          name = COALESCE(?, name),
          brand = COALESCE(?, brand),
          description = COALESCE(?, description),
          category_id = COALESCE(?, category_id),
          subcategory = COALESCE(?, subcategory),
          variants_json = COALESCE(?, variants_json),
          reference_price = COALESCE(?, reference_price),
          selling_price = COALESCE(?, selling_price),
          free_delivery = COALESCE(?, free_delivery),
          condition = COALESCE(?, condition),
          discount_percent = COALESCE(?, discount_percent),
          stock_qty = CASE WHEN stock_qty + ? < 0 THEN 0 ELSE stock_qty + ? END,
          image_url = COALESCE(?, image_url),
          gallery_json = COALESCE(?, gallery_json),
          seo_title = COALESCE(?, seo_title),
          seo_description = COALESCE(?, seo_description),
          status = COALESCE(?, status),
          rejection_reason = CASE WHEN ? = 1 THEN '' ELSE rejection_reason END,
          updated_at = datetime('now')
         WHERE id = ? AND store_id = ?`,
        name?.trim() || null,
        brand?.trim() || null,
        description?.trim() || null,
        categoryId ? Number(categoryId) : null,
        subcategory !== undefined ? String(subcategory).trim() : null,
        cleanVariants ? JSON.stringify(cleanVariants.length > 0 ? cleanVariants : ['Standard']) : null,
        nextReference,
        nextSelling,
        nextFreeDelivery,
        condition ?? null,
        discountPercent !== undefined && Number.isFinite(Number(discountPercent))
          ? Math.min(85, Math.max(0, Number(discountPercent)))
          : null,
        cleanDelta,
        cleanDelta,
        nextImg,
        nextGalleryJson,
        cleanSeoTitle,
        cleanSeoDesc,
        nextStatus,
        shouldClearRejection ? 1 : 0,
        productId,
        storeId
      );
    } else {
      await db.run(
        `UPDATE products SET
          name = COALESCE(?, name),
          brand = COALESCE(?, brand),
          description = COALESCE(?, description),
          category_id = COALESCE(?, category_id),
          subcategory = COALESCE(?, subcategory),
          variants_json = COALESCE(?, variants_json),
          reference_price = COALESCE(?, reference_price),
          selling_price = COALESCE(?, selling_price),
          free_delivery = COALESCE(?, free_delivery),
          condition = COALESCE(?, condition),
          discount_percent = COALESCE(?, discount_percent),
          stock_qty = COALESCE(?, stock_qty),
          image_url = COALESCE(?, image_url),
          gallery_json = COALESCE(?, gallery_json),
          seo_title = COALESCE(?, seo_title),
          seo_description = COALESCE(?, seo_description),
          status = COALESCE(?, status),
          rejection_reason = CASE WHEN ? = 1 THEN '' ELSE rejection_reason END,
          updated_at = datetime('now')
         WHERE id = ? AND store_id = ?`,
        name?.trim() || null,
        brand?.trim() || null,
        description?.trim() || null,
        categoryId ? Number(categoryId) : null,
        subcategory !== undefined ? String(subcategory).trim() : null,
        cleanVariants ? JSON.stringify(cleanVariants.length > 0 ? cleanVariants : ['Standard']) : null,
        nextReference,
        nextSelling,
        nextFreeDelivery,
        condition ?? null,
        discountPercent !== undefined && Number.isFinite(Number(discountPercent))
          ? Math.min(85, Math.max(0, Number(discountPercent)))
          : null,
        stockQty !== undefined && Number.isFinite(Number(stockQty))
          ? Math.max(0, Math.floor(Number(stockQty)))
          : null,
        nextImg,
        nextGalleryJson,
        cleanSeoTitle,
        cleanSeoDesc,
        nextStatus,
        shouldClearRejection ? 1 : 0,
        productId,
        storeId
      );
    }

    if (nextGalleryJson !== null) {
      const nextSet = new Set<string>(JSON.parse(nextGalleryJson) as string[]);
      await cleanupUnusedProductImageFiles(oldUrls.filter((u) => !nextSet.has(u)));
    }

    if (nextStatus === 'pending_review') {
      await db.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
        'admin',
        'Seller Product Submitted for Review',
        `${name?.trim() || String(existing.name || 'Product')} was submitted by ${req.user!.name} for approval.`
      );
    }

    await logActivity(req.user!.id, req.user!.name, 'seller', 'SELLER_PRODUCT_UPDATED', 'product', String(productId), name?.trim() || 'Updated product');
    const updatedProd = await fetchEnrichedProductById(productId);
    if (updatedProd) {
      invalidatePublicCache();
      broadcastProductEvent('product:updated', { product: updatedProd }, { status: String(updatedProd.status), storeId: storeId ?? undefined });
    }
    res.json({ product: updatedProd });
  }));

  router.delete('/seller/products/:id', requireSeller, asyncHandler(async (req, res) => {
    const productId = parsePositiveIntId(req.params.id);
    if (!productId) {
      res.status(400).json({ error: 'Invalid product ID.' });
      return;
    }
    const storeId = req.user!.storeId;
    const storeRow = storeId
      ? ((await db.get('SELECT status FROM stores WHERE id = ? AND owner_user_id = ?', storeId, req.user!.id)) as
          | { status: string }
          | undefined)
      : undefined;
    if (!storeRow || storeRow.status !== 'active') {
      res.status(403).json({ error: 'Your store is suspended or ownership could not be verified.' });
      return;
    }
    const existing = (await db.get('SELECT image_url, gallery_json FROM products WHERE id = ? AND store_id = ?', productId, storeId)) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Product not found in your store.' });
      return;
    }
    const usedInOrder = (await db.get('SELECT id FROM order_items WHERE product_id = ? LIMIT 1', productId));
    if (usedInOrder) {
      res.status(409).json({ error: 'Cannot delete a product with existing orders; set stock to 0 instead.' });
      return;
    }
    await db.run('DELETE FROM products WHERE id = ? AND store_id = ?', productId, storeId);
    await cleanupUnusedProductImageFiles(extractProductImageUrls(existing));
    await logActivity(req.user!.id, req.user!.name, 'seller', 'SELLER_PRODUCT_DELETED', 'product', String(productId), 'Deleted store product');
    invalidatePublicCache();
    broadcastProductEvent('product:deleted', { id: productId }, { storeId: storeId ?? undefined });
    res.json({ ok: true });
  }));

  router.post('/seller/payouts', requireSeller, asyncHandler(async (req, res) => {
    const storeId = req.user!.storeId;
    if (!storeId) {
      res.status(404).json({ error: 'Store not found.' });
      return;
    }
    const { amount, method, accountDetails } = req.body as {
      amount?: number;
      method?: 'bkash' | 'nagad' | 'rocket' | 'bank';
      accountDetails?: string;
    };
    const liveSettings = await getAllSettingsMap();
    const minWithdrawal = Math.max(50, Number(liveSettings.seller_min_withdrawal || 500));
    const reqAmount = Math.floor(Number(amount) || 0);
    if (reqAmount < minWithdrawal || !accountDetails?.trim() || !['bkash', 'nagad', 'rocket', 'bank'].includes(method || '')) {
      res.status(400).json({ error: `Minimum payout ৳${minWithdrawal.toLocaleString()}, valid method (bKash, Nagad, Rocket, or Bank Transfer), and account details required.` });
      return;
    }

    try {
      await db.transaction(async (tx) => {
        const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
        const storeRow = (await tx.get(`SELECT id, status FROM stores WHERE id = ?${lockClause}`, storeId)) as
          | { id: number; status: string }
          | undefined;
        if (!storeRow || storeRow.status !== 'active') {
          throw new HttpError(403, 'Your store is currently suspended and cannot request payouts.');
        }
        const fin = await getStoreFinancials(storeId, tx);
        if (reqAmount > fin.availableBalance) {
          throw new Error(`Requested amount exceeds available verified balance (৳${fin.availableBalance.toLocaleString()}).`);
        }
        (await tx.run('INSERT INTO payouts (store_id, seller_id, amount, method, account_details) VALUES (?, ?, ?, ?, ?)', storeId,
          req.user!.id,
          reqAmount,
          method,
          accountDetails.trim()));
      });
      res.status(201).json({ ok: true });
    } catch (err) {
      if (err instanceof DatabaseNotConfiguredError || err instanceof StorageNotConfiguredError) {
        throw err;
      }
      if (err instanceof HttpError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to request payout.' });
    }
  }));

  // ==================== ADMIN DASHBOARD ROUTES ====================
  router.get('/admin/dashboard', requireAdmin, asyncHandler(async (_req, res) => {
    const [
      orders,
      allOrderItems,
      commissionRow,
      payoutTotalRow,
      products,
      categories,
      stores,
      storeFinanceItems,
      storePayoutRows,
      customers,
      payouts,
      commissions,
      deliveryZones,
      coupons,
      reviews,
      banners,
      returnRequests,
      notifications,
      activityLogs,
      paymentMethods,
      faqs,
      supportTickets,
      campaigns,
      settingsHistory,
      admins,
      settings,
      fraudAlerts,
      paymentTransactions,
      paymentSubmissions,
      paymentAuditLogs,
      courierShipments,
      aiPendingOrderRow,
    ] = await Promise.all([
      db.all('SELECT * FROM orders ORDER BY created_at DESC') as Promise<Array<Record<string, unknown>>>,
      db.all('SELECT * FROM order_items') as Promise<Array<Record<string, unknown>>>,
      db.get(`SELECT
           COALESCE(SUM(CASE WHEN o.order_status != 'cancelled' AND o.payment_status != 'refunded' AND o.payment_status != 'failed' THEN oi.commission_amount ELSE 0 END), 0) as platform_commission,
           COALESCE(SUM(CASE WHEN o.order_status != 'cancelled' AND o.payment_status != 'refunded' AND o.payment_status != 'failed' THEN oi.seller_earning ELSE 0 END), 0) as seller_earnings
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id`) as Promise<{ platform_commission: number; seller_earnings: number }>,
      db.get("SELECT COALESCE(SUM(amount), 0) as total FROM payouts WHERE status = 'paid'") as Promise<{ total: number }>,
      db.all(`SELECT p.*, c.name as category_name, s.name as store_name
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         ORDER BY p.id DESC`),
      db.all(`SELECT c.*,
           COUNT(DISTINCT p.id) as product_count,
           COUNT(DISTINCT CASE WHEN p.status IN ('approved', 'published') AND s.status = 'active' THEN p.id END) as active_product_count
         FROM categories c
         LEFT JOIN products p ON p.category_id = c.id
         LEFT JOIN stores s ON s.id = p.store_id
         GROUP BY c.id
         ORDER BY c.sort_order ASC, c.id ASC`),
      db.all(`SELECT s.*, u.name as owner_name, u.email as owner_email, COUNT(p.id) as product_count
         FROM stores s
         JOIN users u ON u.id = s.owner_user_id
         LEFT JOIN products p ON p.store_id = s.id
         GROUP BY s.id, u.name, u.email
         ORDER BY s.id DESC`) as Promise<Array<Record<string, unknown>>>,
      db.all(`SELECT oi.store_id, oi.line_total, oi.commission_amount, oi.seller_earning, o.payment_status, o.order_status
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id`) as Promise<Array<{
        store_id: number;
        line_total: number;
        commission_amount: number;
        seller_earning: number;
        payment_status: string;
        order_status: string;
      }>>,
      db.all("SELECT store_id, status, amount FROM payouts WHERE status IN ('pending', 'approved', 'paid')") as Promise<
        Array<{ store_id: number; status: string; amount: number }>
      >,
      db.all(`SELECT u.id, u.name, u.email, u.phone, u.division, u.district, u.loyalty_points, u.referral_code, u.is_suspended,
                u.premium_status, u.premium_plan_name, u.premium_expires_at, u.created_at,
                COUNT(o.id) as order_count,
                COALESCE(SUM(CASE WHEN o.id IS NOT NULL AND o.order_status != 'cancelled' AND o.payment_status NOT IN ('refunded', 'failed') THEN o.total_amount ELSE 0 END), 0) as total_spent
         FROM users u
         LEFT JOIN orders o ON o.customer_id = u.id
         WHERE u.role = 'customer'
         GROUP BY u.id
         ORDER BY u.created_at DESC`),
      db.all(`SELECT py.*, s.name as store_name, u.name as seller_name
         FROM payouts py
         JOIN stores s ON s.id = py.store_id
         JOIN users u ON u.id = py.seller_id
         ORDER BY py.requested_at DESC`),
      db.all(`SELECT oi.*, o.order_number, o.payment_status, o.order_status, o.created_at, s.name as store_name
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         JOIN stores s ON s.id = oi.store_id
         ORDER BY o.created_at DESC LIMIT 100`),
      db.all('SELECT * FROM delivery_zones ORDER BY id ASC'),
      db.all('SELECT * FROM coupons ORDER BY id DESC'),
      db.all(`SELECT r.*, p.name as product_name
         FROM reviews r
         JOIN products p ON p.id = r.product_id
         ORDER BY r.created_at DESC`),
      db.all('SELECT * FROM banners ORDER BY sort_order ASC, id ASC'),
      db.all(`SELECT rr.*, o.order_number, o.total_amount, u.name as customer_name
         FROM return_requests rr
         JOIN orders o ON o.id = rr.order_id
         JOIN users u ON u.id = rr.user_id
         ORDER BY rr.created_at DESC`),
      db.all("SELECT * FROM notifications WHERE role_target IN ('admin', 'all') ORDER BY created_at DESC LIMIT 40"),
      db.all('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 150'),
      db.all('SELECT * FROM payment_methods ORDER BY sort_order ASC, id ASC'),
      db.all('SELECT * FROM faqs ORDER BY sort_order ASC, id ASC'),
      db.all('SELECT * FROM support_tickets ORDER BY created_at DESC'),
      db.all('SELECT * FROM campaigns ORDER BY sort_order ASC, id DESC'),
      db.all('SELECT id, actor_id, actor_name, summary, created_at FROM settings_history ORDER BY id DESC LIMIT 20'),
      db.all("SELECT id, name, email, phone, admin_label, admin_permissions, division, created_at FROM users WHERE role = 'admin' ORDER BY id ASC") as Promise<Array<Record<string, unknown>>>,
      getAllSettingsMap(),
      db.all(`SELECT fa.*, o.order_number, o.total_amount, o.order_status, o.payment_status, u.name as customer_name
         FROM fraud_alerts fa
         LEFT JOIN orders o ON o.id = fa.order_id
         LEFT JOIN users u ON u.id = fa.user_id
         ORDER BY fa.id DESC LIMIT 100`),
      db.all(`SELECT pt.*, o.order_number, o.customer_name, o.total_amount as order_total, o.payment_status as order_payment_status
         FROM payment_transactions pt
         JOIN orders o ON o.id = pt.order_id
         ORDER BY pt.id DESC LIMIT 120`),
      db.all(`SELECT ps.*, o.customer_name, o.phone as customer_phone, o.order_status, o.payment_status as order_payment_status
         FROM payment_submissions ps
         JOIN orders o ON o.id = ps.order_id
         ORDER BY ps.id DESC LIMIT 200`),
      db.all('SELECT * FROM payment_audit_logs ORDER BY id DESC LIMIT 150'),
      db.all(`SELECT cs.*, o.courier_name, o.tracking_number, o.delivery_charge, o.order_status, o.payment_status, o.payment_method, o.total_amount, o.division, o.district
         FROM courier_shipments cs
         LEFT JOIN orders o ON o.id = cs.order_id
         ORDER BY cs.id DESC LIMIT 200`) as Promise<Array<Record<string, unknown>>>,
      db.get<{ c: number }>("SELECT COUNT(*) as c FROM ai_order_requests WHERE status = 'pending_admin_approval'"),
    ]);

    const normalizedAdmins = admins.map((a) => ({
      ...a,
      admin_permissions: parseAdminPermissions(a.admin_permissions, String(a.admin_label || '')),
    }));

    const itemsByOrder = new Map<number, Array<Record<string, unknown>>>();
    for (const item of allOrderItems) {
      const oid = Number(item.order_id);
      const list = itemsByOrder.get(oid);
      if (list) list.push(item);
      else itemsByOrder.set(oid, [item]);
    }
    const shipByOrder = new Map<number, Record<string, unknown>>();
    for (const sh of courierShipments) {
      const oid = Number(sh.order_id);
      if (!shipByOrder.has(oid)) shipByOrder.set(oid, sh);
    }
    for (const o of orders) {
      const oid = Number(o.id);
      const latestShip = shipByOrder.get(oid);
      o.items = itemsByOrder.get(oid) || [];
      o.shipment_status = String(latestShip?.courier_status || o.steadfast_status || '');
      o.shipment_note = String(latestShip?.note || '');
    }

    let totalOrderValue = 0;
    let confirmedSales = 0;
    let pendingPayments = 0;
    let verifiedPayments = 0;
    let refunds = 0;
    let codTotal = 0;
    let bkashTotal = 0;

    for (const o of orders) {
      const total = Number(o.total_amount || 0);
      totalOrderValue += total;
      if (o.payment_status === 'refunded') refunds += total;
      else if (o.payment_status === 'verified') {
        verifiedPayments += total;
        confirmedSales += total;
      } else if (o.payment_status === 'pending' && o.order_status !== 'cancelled') {
        pendingPayments += total;
      }
      if (o.order_status !== 'cancelled') {
        if (o.payment_method === 'cod') codTotal += total;
        else bkashTotal += total;
      }
    }

    const finByStore = new Map<
      number,
      {
        grossSales: number;
        platformCommission: number;
        netEarnings: number;
        pendingEarnings: number;
        verifiedEarnings: number;
        reservedPayouts: number;
        totalPaidOut: number;
      }
    >();
    const ensureFin = (storeId: number) => {
      let acc = finByStore.get(storeId);
      if (!acc) {
        acc = {
          grossSales: 0,
          platformCommission: 0,
          netEarnings: 0,
          pendingEarnings: 0,
          verifiedEarnings: 0,
          reservedPayouts: 0,
          totalPaidOut: 0,
        };
        finByStore.set(storeId, acc);
      }
      return acc;
    };
    for (const r of storeFinanceItems) {
      if (r.order_status === 'cancelled' || r.payment_status === 'failed' || r.payment_status === 'refunded') continue;
      const acc = ensureFin(Number(r.store_id));
      acc.grossSales += Number(r.line_total || 0);
      acc.platformCommission += Number(r.commission_amount || 0);
      acc.netEarnings += Number(r.seller_earning || 0);
      if (r.payment_status === 'verified' && r.order_status === 'delivered') {
        acc.verifiedEarnings += Number(r.seller_earning || 0);
      } else {
        acc.pendingEarnings += Number(r.seller_earning || 0);
      }
    }
    for (const p of storePayoutRows) {
      const acc = ensureFin(Number(p.store_id));
      const amt = Number(p.amount || 0);
      acc.reservedPayouts += amt;
      if (p.status === 'paid') acc.totalPaidOut += amt;
    }
    for (const s of stores) {
      const acc = ensureFin(Number(s.id));
      s.financials = {
        ...acc,
        availableBalance: Math.max(0, acc.verifiedEarnings - acc.reservedPayouts),
      };
    }

    const lowStockThreshold = Math.max(1, Number((settings as Record<string, unknown>).product_low_stock_threshold ?? 5));
    const lowStockProducts = (products as Array<Record<string, unknown>>)
      .filter((p) => String(p.status || '') !== 'archived' && Number(p.stock_qty ?? 0) <= lowStockThreshold)
      .sort((a, b) => Number(a.stock_qty ?? 0) - Number(b.stock_qty ?? 0))
      .slice(0, 20)
      .map((p) => ({
        id: Number(p.id),
        name: String(p.name || ''),
        brand: String(p.brand || ''),
        category_name: String(p.category_name || ''),
        store_name: String(p.store_name || ''),
        stock_qty: Number(p.stock_qty ?? 0),
        selling_price: Number(p.selling_price ?? 0),
        status: String(p.status || ''),
      }));

    const pendingOrdersCount = orders.filter((o) =>
      ['pending', 'processing'].includes(String(o.order_status || ''))
    ).length;

    const submissionTx = (paymentSubmissions as Array<Record<string, unknown>>).slice(0, 15).map((ps) => ({
      id: `sub-${ps.id}`,
      order_number: String(ps.order_number || ''),
      customer_name: String(ps.customer_name || ''),
      payment_method: String(ps.payment_method || ''),
      amount: Number(ps.submitted_amount || ps.expected_amount || 0),
      status: String(ps.status || 'pending'),
      trx_id: String(ps.trx_id || ''),
      created_at: String(ps.created_at || ''),
    }));
    const seenOrderNums = new Set(submissionTx.map((t) => t.order_number));
    const orderFallbackTx = orders
      .filter((o) => !seenOrderNums.has(String(o.order_number || '')))
      .slice(0, 15)
      .map((o) => ({
        id: `ord-${o.id}`,
        order_number: String(o.order_number || ''),
        customer_name: String(o.customer_name || ''),
        payment_method: String(o.payment_method || ''),
        amount: Number(o.total_amount || 0),
        status: String(o.payment_status || 'pending'),
        trx_id: String(o.bkash_tx_id || ''),
        created_at: String(o.created_at || ''),
      }));
    const recentTransactions = [...submissionTx, ...orderFallbackTx]
      .sort((a, b) => (parseDbTimestampMs(b.created_at) ?? 0) - (parseDbTimestampMs(a.created_at) ?? 0))
      .slice(0, 10);

    res.json({
      kpis: {
        totalOrderValue,
        confirmedSales,
        pendingPayments,
        verifiedPayments,
        platformCommission: commissionRow.platform_commission,
        sellerEarnings: commissionRow.seller_earnings,
        refunds,
        totalPayouts: payoutTotalRow.total,
        codTotal,
        bkashTotal,
        totalOrders: orders.length,
        pendingOrders: pendingOrdersCount,
        totalCustomers: customers.length,
        totalSellers: stores.length,
        pendingSellers: stores.filter((s) => s.status === 'pending').length,
        totalProducts: products.length,
        lowStockCount: lowStockProducts.length,
        lowStockThreshold,
        openFraudAlerts: fraudAlerts.filter((f) => (f as { status?: string }).status === 'open').length,
      },
      orders,
      products,
      categories,
      stores,
      customers,
      payouts,
      commissions,
      deliveryZones,
      coupons,
      reviews,
      banners,
      returnRequests,
      notifications,
      activityLogs,
      paymentMethods,
      faqs,
      supportTickets,
      campaigns,
      settingsHistory,
      admins: normalizedAdmins,
      settings,
      fraudAlerts,
      paymentTransactions,
      paymentSubmissions,
      paymentAuditLogs,
      courierShipments,
      lowStockProducts,
      recentTransactions,
      courierMode: 'manual',
      aiPendingOrderCount: Number(aiPendingOrderRow?.c || 0),
    });
  }));

  function parseDbTimestampMs(raw: unknown): number | null {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
      const parsed = Date.parse(`${s.replace(' ', 'T')}Z`);
      return Number.isFinite(parsed) ? parsed : null;
    }
    const parsed = Date.parse(s);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function computeGrowthPct(current: number, previous: number): number {
    if (previous <= 0 && current <= 0) return 0;
    if (previous <= 0 && current > 0) return 100;
    return Math.round(((current - previous) / previous) * 1000) / 10;
  }

  router.get('/admin/analytics', requireAdmin, asyncHandler(async (req, res) => {
    const rawRange = String(req.query.range || '30d').trim().toLowerCase();
    const validRanges = new Set(['today', '7d', '30d', '90d', 'custom']);
    const range = (validRanges.has(rawRange) ? rawRange : '30d') as 'today' | '7d' | '30d' | '90d' | 'custom';

    const nowMs = Date.now();
    const nowDate = new Date(nowMs);
    const DAY_MS = 24 * 60 * 60 * 1000;
    let startMs = nowMs - 30 * DAY_MS;
    let endMs = nowMs;
    let label = 'Last 30 Days';

    const qFrom = String(req.query.from || '').trim();
    const qTo = String(req.query.to || '').trim();

    if (range === 'today') {
      startMs = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate(), 0, 0, 0);
      endMs = nowMs;
      label = 'Today';
    } else if (range === '7d') {
      startMs = nowMs - 7 * DAY_MS;
      endMs = nowMs;
      label = 'Last 7 Days';
    } else if (range === '90d') {
      startMs = nowMs - 90 * DAY_MS;
      endMs = nowMs;
      label = 'Last 90 Days';
    } else if (range === 'custom' && /^\d{4}-\d{2}-\d{2}$/.test(qFrom) && /^\d{4}-\d{2}-\d{2}$/.test(qTo)) {
      const parsedFrom = Date.parse(`${qFrom}T00:00:00.000Z`);
      const parsedTo = Date.parse(`${qTo}T23:59:59.999Z`);
      if (Number.isFinite(parsedFrom) && Number.isFinite(parsedTo) && parsedTo >= parsedFrom) {
        startMs = parsedFrom;
        endMs = parsedTo;
        label = `${qFrom} – ${qTo}`;
      }
    }

    const spanMs = Math.max(DAY_MS, endMs - startMs);
    const prevEndMs = startMs - 1;
    const prevStartMs = prevEndMs - spanMs;

    const [orders, orderItems, customers, stores, reviewStats, activityRows] = await Promise.all([
      db.all<{
        id: number;
        order_number: string;
        customer_name: string;
        total_amount: number;
        payment_method: string;
        payment_status: string;
        order_status: string;
        created_at: string;
      }>('SELECT id, order_number, customer_name, total_amount, payment_method, payment_status, order_status, created_at FROM orders ORDER BY created_at DESC'),
      db.all<{
        order_id: number;
        product_id: number;
        product_name: string;
        quantity: number;
        line_total: number;
        order_status: string;
        payment_status: string;
        order_created_at: string;
        category_id: number | null;
        category_name: string | null;
        brand: string | null;
        image_url: string | null;
        stock_qty: number | null;
        store_name: string | null;
      }>(`SELECT oi.order_id, oi.product_id, oi.product_name, oi.quantity, oi.line_total,
                 o.order_status, o.payment_status, o.created_at as order_created_at,
                 p.category_id, c.name as category_name, p.brand, p.image_url, p.stock_qty,
                 s.name as store_name
          FROM order_items oi
          JOIN orders o ON o.id = oi.order_id
          LEFT JOIN products p ON p.id = oi.product_id
          LEFT JOIN categories c ON c.id = p.category_id
          LEFT JOIN stores s ON s.id = oi.store_id`),
      db.all<{ id: number; created_at: string }>("SELECT id, created_at FROM users WHERE role = 'customer'"),
      db.all<{ id: number; name: string; status: string; verified: number; created_at: string }>('SELECT id, name, status, verified, created_at FROM stores ORDER BY id DESC'),
      db.get<{ avg_rating: number | null; cnt: number }>("SELECT AVG(rating) as avg_rating, COUNT(*) as cnt FROM reviews WHERE status = 'approved'"),
      db.all<{ id: number; actor_name: string; action: string; target_type: string; details: string; created_at: string }>(
        'SELECT id, actor_name, action, target_type, details, created_at FROM activity_logs ORDER BY id DESC LIMIT 12'
      ),
    ]);

    const SPARK_BUCKETS = 6;
    const sparkStep = Math.max(1, (endMs - startMs) / SPARK_BUCKETS);
    const salesSpark = new Array<number>(SPARK_BUCKETS).fill(0);
    const ordersSpark = new Array<number>(SPARK_BUCKETS).fill(0);
    const customersSpark = new Array<number>(SPARK_BUCKETS).fill(0);
    const sellersSpark = new Array<number>(SPARK_BUCKETS).fill(0);

    const sparkIndex = (ts: number) => Math.min(SPARK_BUCKETS - 1, Math.max(0, Math.floor((ts - startMs) / sparkStep)));

    let totalSales = 0;
    let prevSales = 0;
    let allTimeSales = 0;
    let totalOrders = 0;
    let prevOrders = 0;
    const orderStatusBreakdown = {
      pending: 0,
      confirmed: 0,
      processing: 0,
      shipped: 0,
      out_for_delivery: 0,
      delivered: 0,
      cancelled: 0,
      returned: 0,
    };
    const paymentMethodMap = new Map<string, { method: string; orders: number; amount: number }>();

    // Determine time-series bucket resolution
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const formatShortDate = (ms: number) => {
      const d = new Date(ms);
      return `${monthNames[d.getUTCMonth()]} ${d.getUTCDate()}`;
    };

    const totalDays = Math.max(1, Math.ceil((endMs - startMs) / DAY_MS));
    const bucketDefs: Array<{ key: string; label: string; fromMs: number; toMs: number; sales: number; orders: number }> = [];
    if (range === 'today') {
      for (let h = 0; h < 24; h += 3) {
        const bStart = startMs + h * 3600000;
        const bEnd = bStart + 3 * 3600000 - 1;
        const hh = String(h).padStart(2, '0');
        bucketDefs.push({ key: `${hh}:00`, label: `${hh}:00`, fromMs: bStart, toMs: bEnd, sales: 0, orders: 0 });
      }
    } else {
      const daysPerBucket = totalDays > 35 ? Math.ceil(totalDays / 18) : 1;
      const startDayMs = Date.UTC(
        new Date(startMs).getUTCFullYear(),
        new Date(startMs).getUTCMonth(),
        new Date(startMs).getUTCDate(),
        0,
        0,
        0
      );
      for (let cursor = startDayMs; cursor <= endMs; cursor += daysPerBucket * DAY_MS) {
        const bEnd = Math.min(endMs + 1, cursor + daysPerBucket * DAY_MS) - 1;
        const d = new Date(cursor);
        const iso = d.toISOString().slice(0, 10);
        bucketDefs.push({
          key: iso,
          label: formatShortDate(cursor),
          fromMs: cursor,
          toMs: bEnd,
          sales: 0,
          orders: 0,
        });
      }
    }

    for (const o of orders) {
      const amt = Number(o.total_amount || 0);
      const validSale = o.order_status !== 'cancelled' && o.payment_status !== 'failed' && o.payment_status !== 'refunded';
      if (validSale) allTimeSales += amt;

      const ts = parseDbTimestampMs(o.created_at);
      if (ts !== null && ts >= startMs && ts <= endMs) {
        totalOrders += 1;
        if (validSale) totalSales += amt;

        const si = sparkIndex(ts);
        ordersSpark[si] += 1;
        if (validSale) salesSpark[si] += amt;

        const st = o.order_status as keyof typeof orderStatusBreakdown;
        if (st in orderStatusBreakdown) {
          orderStatusBreakdown[st] += 1;
        }

        if (validSale) {
          const pmKey = String(o.payment_method || 'cod').toLowerCase();
          const pm = paymentMethodMap.get(pmKey) || { method: pmKey, orders: 0, amount: 0 };
          pm.orders += 1;
          pm.amount += amt;
          paymentMethodMap.set(pmKey, pm);
        }

        for (const b of bucketDefs) {
          if (ts >= b.fromMs && ts <= b.toMs) {
            b.orders += 1;
            if (validSale) b.sales += amt;
            break;
          }
        }
      } else if (ts !== null && ts >= prevStartMs && ts <= prevEndMs) {
        prevOrders += 1;
        if (validSale) prevSales += amt;
      }
    }

    let newCustomers = 0;
    let prevNewCustomers = 0;
    for (const c of customers) {
      const ts = parseDbTimestampMs(c.created_at);
      if (ts !== null && ts >= startMs && ts <= endMs) {
        newCustomers += 1;
        customersSpark[sparkIndex(ts)] += 1;
      } else if (ts !== null && ts >= prevStartMs && ts <= prevEndMs) {
        prevNewCustomers += 1;
      }
    }

    let newSellers = 0;
    let prevNewSellers = 0;
    let activeSellers = 0;
    for (const s of stores) {
      if (s.status === 'active') activeSellers += 1;
      const ts = parseDbTimestampMs(s.created_at);
      if (ts !== null && ts >= startMs && ts <= endMs) {
        newSellers += 1;
        sellersSpark[sparkIndex(ts)] += 1;
      } else if (ts !== null && ts >= prevStartMs && ts <= prevEndMs) {
        prevNewSellers += 1;
      }
    }

    const aggregateItems = (filterByPeriod: boolean) => {
      const catMap = new Map<string, { categoryId: number | null; name: string; revenue: number; units: number }>();
      const prodMap = new Map<number, {
        id: number;
        name: string;
        brand: string;
        image_url: string;
        category_name: string;
        store_name: string;
        units_sold: number;
        revenue: number;
        stock_qty: number;
      }>();

      for (const item of orderItems) {
        if (item.order_status === 'cancelled' || item.payment_status === 'failed' || item.payment_status === 'refunded') {
          continue;
        }
        if (filterByPeriod) {
          const ts = parseDbTimestampMs(item.order_created_at);
          if (ts === null || ts < startMs || ts > endMs) continue;
        }
        const rev = Number(item.line_total || 0);
        const qty = Number(item.quantity || 0);
        const catName = String(item.category_name || 'Uncategorized');
        const catKey = `${item.category_id ?? 0}:${catName}`;
        const existingCat = catMap.get(catKey) || {
          categoryId: item.category_id ?? null,
          name: catName,
          revenue: 0,
          units: 0,
        };
        existingCat.revenue += rev;
        existingCat.units += qty;
        catMap.set(catKey, existingCat);

        const pid = Number(item.product_id);
        const existingProd = prodMap.get(pid) || {
          id: pid,
          name: String(item.product_name || 'Product'),
          brand: String(item.brand || 'NEXORA'),
          image_url: String(item.image_url || ''),
          category_name: catName,
          store_name: String(item.store_name || 'Marketplace'),
          units_sold: 0,
          revenue: 0,
          stock_qty: Number(item.stock_qty ?? 0),
        };
        existingProd.units_sold += qty;
        existingProd.revenue += rev;
        prodMap.set(pid, existingProd);
      }
      return { catMap, prodMap };
    };

    let topCategoriesScope: 'period' | 'all_time' = 'period';
    let { catMap, prodMap } = aggregateItems(true);
    if (catMap.size === 0 && orderItems.length > 0) {
      topCategoriesScope = 'all_time';
      ({ catMap, prodMap } = aggregateItems(false));
    }

    const sortedCats = Array.from(catMap.values()).sort((a, b) => b.revenue - a.revenue);
    const totalCatRev = sortedCats.reduce((acc, c) => acc + c.revenue, 0);
    const top4 = sortedCats.slice(0, 4);
    const othersList = sortedCats.slice(4);
    if (othersList.length > 0) {
      top4.push({
        categoryId: null,
        name: 'Others',
        revenue: othersList.reduce((acc, c) => acc + c.revenue, 0),
        units: othersList.reduce((acc, c) => acc + c.units, 0),
      });
    }
    const topCategories = top4.map((c) => ({
      ...c,
      sharePct: totalCatRev > 0 ? Math.round((c.revenue / totalCatRev) * 1000) / 10 : 0,
    }));

    const topProducts = Array.from(prodMap.values())
      .sort((a, b) => b.revenue - a.revenue || b.units_sold - a.units_sold)
      .slice(0, 8);

    const recentReviewRows = await db.all<{ id: number; user_name: string; rating: number; product_name: string; created_at: string }>(
      `SELECT r.id, r.user_name, r.rating, p.name as product_name, r.created_at
       FROM reviews r
       JOIN products p ON p.id = r.product_id
       ORDER BY r.id DESC LIMIT 5`
    );

    const recentActivitiesRaw: Array<{ id: string; type: 'order' | 'seller' | 'review' | 'admin'; title: string; detail: string; created_at: string }> = [
      ...stores.slice(0, 4).map((s) => ({
        id: `seller-${s.id}`,
        type: 'seller' as const,
        title: `Seller store: ${s.name}`,
        detail: `${s.status === 'active' ? 'Active merchant' : `Status: ${s.status}`}`,
        created_at: s.created_at,
      })),
      ...orders.slice(0, 6).map((o) => ({
        id: `order-${o.id}`,
        type: 'order' as const,
        title: `Order ${o.order_number} placed by ${o.customer_name}`,
        detail: `${o.payment_method.toUpperCase()} · ৳${Number(o.total_amount || 0).toLocaleString()}`,
        created_at: o.created_at,
      })),
      ...recentReviewRows.map((rv) => ({
        id: `review-${rv.id}`,
        type: 'review' as const,
        title: `New review: ${rv.rating} stars from ${rv.user_name}`,
        detail: rv.product_name,
        created_at: rv.created_at,
      })),
      ...activityRows.slice(0, 6).map((al) => ({
        id: `admin-${al.id}`,
        type: 'admin' as const,
        title: `${al.actor_name}: ${al.action.replace(/_/g, ' ')}`,
        detail: al.details || al.target_type,
        created_at: al.created_at,
      })),
    ];

    const recentActivities = recentActivitiesRaw
      .sort((a, b) => (parseDbTimestampMs(b.created_at) ?? 0) - (parseDbTimestampMs(a.created_at) ?? 0))
      .slice(0, 12);

    res.json({
      range,
      from: new Date(startMs).toISOString().slice(0, 10),
      to: new Date(endMs).toISOString().slice(0, 10),
      label,
      kpis: {
        totalSales,
        prevSales,
        salesGrowthPct: computeGrowthPct(totalSales, prevSales),
        allTimeSales,
        totalOrders,
        prevOrders,
        ordersGrowthPct: computeGrowthPct(totalOrders, prevOrders),
        allTimeOrders: orders.length,
        totalCustomers: customers.length,
        newCustomers,
        prevNewCustomers,
        customersGrowthPct: computeGrowthPct(newCustomers, prevNewCustomers),
        totalSellers: stores.length,
        activeSellers,
        newSellers,
        prevNewSellers,
        sellersGrowthPct: computeGrowthPct(newSellers, prevNewSellers),
        averageRating: Math.round(Number(reviewStats?.avg_rating || 0) * 10) / 10,
        ratingCount: Number(reviewStats?.cnt || 0),
        sparklines: {
          sales: salesSpark,
          orders: ordersSpark,
          customers: customersSpark,
          sellers: sellersSpark,
        },
      },
      series: bucketDefs.map(({ key, label: bLabel, sales, orders: bOrders }) => ({
        key,
        label: bLabel,
        sales,
        orders: bOrders,
      })),
      topCategoriesScope,
      topCategories,
      topProducts,
      orderStatusBreakdown,
      paymentMethodBreakdown: Array.from(paymentMethodMap.values()).sort((a, b) => b.amount - a.amount),
      recentActivities,
    });
  }));

  router.patch('/admin/commission-rate', requireAdminPermission('commissions'), asyncHandler(async (req, res) => {
    const bodyObj = req.body as { rate?: unknown; commissionPercent?: unknown };
    const rawRate = Number(bodyObj?.rate !== undefined ? bodyObj.rate : bodyObj?.commissionPercent);
    const normalizedRate = rawRate > 1 ? rawRate / 100 : rawRate;
    if (!Number.isFinite(normalizedRate) || normalizedRate < 0.01 || normalizedRate > 0.5) {
      res.status(400).json({ error: 'Platform commission rate must be between 1% (0.01) and 50% (0.50).' });
      return;
    }
    const serialized = normalizedRate.toFixed(2);
    await db.transaction(async (tx) => {
      await tx.run(
        'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        'platform_commission_rate',
        serialized
      );
      const snapshot = await getAllSettingsMap(tx);
      await tx.run(
        'INSERT INTO settings_history (actor_id, actor_name, summary, snapshot_json) VALUES (?, ?, ?, ?)',
        req.user!.id,
        req.user!.name,
        `Updated platform_commission_rate to ${Math.round(normalizedRate * 100)}%`,
        JSON.stringify(snapshot)
      );
    });
    await logActivity(req.user!.id, req.user!.name, 'admin', 'COMMISSION_RATE_UPDATED', 'site_settings', 'platform_commission_rate', `${Math.round(normalizedRate * 100)}%`);
    broadcastPublicEvent('settings:changed', { section: 'sellers' });
    res.json({ ok: true, platform_commission_rate: Number(serialized) });
  }));

  // Admin Product CRUD + Approval + Bulk + CSV
  async function resolveAdminTargetStore(requestedStoreId: unknown, adminUserId: number): Promise<{ id: number; owner_user_id: number }> {
    if (requestedStoreId) {
      const found = (await db.get('SELECT id, owner_user_id FROM stores WHERE id = ?', Number(requestedStoreId))) as
        | { id: number; owner_user_id: number }
        | undefined;
      if (found) return found;
    }
    const anyStore = (await db.get('SELECT id, owner_user_id FROM stores ORDER BY id ASC LIMIT 1')) as
      | { id: number; owner_user_id: number }
      | undefined;
    if (anyStore) return anyStore;
    const res = (await db.run("INSERT INTO stores (owner_user_id, name, slug, description, division, district, verified, status, rating_avg) VALUES (?, 'NEXORA Official', ?, 'Official NEXORA Marketplace Store', 'Dhaka', 'Dhaka', 1, 'active', 0)", adminUserId, `nexora-official-${Date.now().toString(36)}`));
    return { id: Number(res.lastInsertRowid), owner_user_id: adminUserId };
  }

  async function handleProductImageUpload(req: express.Request, res: express.Response, actorRole: 'admin' | 'seller'): Promise<void> {
    if (actorRole === 'seller') {
      const storeId = req.user?.storeId;
      if (!storeId) {
        res.status(403).json({ error: 'Seller store account required.' });
        return;
      }
      const storeRow = (await db.get('SELECT status FROM stores WHERE id = ? AND owner_user_id = ?', storeId, req.user!.id)) as
        | { status: string }
        | undefined;
      if (!storeRow || storeRow.status !== 'active') {
        res.status(403).json({ error: 'Your store is currently suspended or ownership could not be verified.' });
        return;
      }
      const uploadSettings = await getAllSettingsMap();
      if (uploadSettings.seller_product_upload_enabled === false) {
        res.status(403).json({ error: 'Seller image uploads are currently paused by the marketplace administrator.' });
        return;
      }
    }
    await new Promise<void>((resolve, reject) => {
      productImageUpload.array('images', 10)(req, res, (uploadErr: unknown) => {
        if (uploadErr) reject(uploadErr);
        else resolve();
      });
    }).catch((uploadErr: unknown) => {
      const errMsg = uploadErr instanceof Error ? uploadErr.message : 'File upload failed.';
      res.status(400).json({ error: errMsg });
    });
    if (res.headersSent) return;

    const files = (req.files as Express.Multer.File[] | undefined) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Select at least one JPG, PNG, WebP, or AVIF image to upload.' });
      return;
    }
    if (files.length > 10) {
      res.status(400).json({ error: 'Maximum 10 images can be uploaded per product.' });
      return;
    }

    const uploaded: Array<{ url: string; size: number; mime: string }> = [];
    try {
      for (const file of files) {
        const detected = detectImageFormat(file.buffer);
        if (!detected) {
          await Promise.all(uploaded.map((item) => deleteUploadedFile(item.url)));
          res.status(400).json({ error: `Unsupported or corrupted image file: ${file.originalname || 'image'}. Only JPG, PNG, WebP, and AVIF are allowed.` });
          return;
        }
        const dimCheck = validateImageDimensionsLimit(file.buffer, detected.ext);
        if (!dimCheck.ok) {
          await Promise.all(uploaded.map((item) => deleteUploadedFile(item.url)));
          res.status(400).json({ error: dimCheck.error });
          return;
        }
        const scopeTag = actorRole === 'seller' && req.user?.storeId ? `s${req.user.storeId}` : 'admin';
        const fileName = `prod-${scopeTag}-${Date.now()}-${crypto.randomBytes(5).toString('hex')}.${detected.ext}`;
        const url = await saveUploadedFile({
          folder: 'products',
          fileName,
          buffer: file.buffer,
          mimeType: detected.mime,
        });
        uploaded.push({
          url,
          size: file.buffer.byteLength,
          mime: detected.mime,
        });
      }
    } catch (err) {
      await Promise.all(uploaded.map((item) => deleteUploadedFile(item.url)));
      throw err;
    }

    await logActivity(
      req.user!.id,
      req.user!.name,
      actorRole,
      'PRODUCT_IMAGES_UPLOADED',
      'asset',
      String(uploaded.length),
      uploaded.map((u) => u.url).join(', ')
    );
    res.status(201).json({
      urls: uploaded.map((u) => u.url),
      files: uploaded,
    });
  }

  router.post('/admin/upload-product-images', requireAdminPermission('products'), asyncHandler(async (req, res) => {
    await handleProductImageUpload(req, res, 'admin');
  }));

  router.delete('/admin/upload-product-images', requireAdminPermission('products'), asyncHandler(async (req, res) => {
    const { url } = (req.body || {}) as { url?: string };
    const cleanUrl = String(url || '').trim();
    if (!isManagedUploadUrl(cleanUrl)) {
      res.json({ ok: true, skipped: true });
      return;
    }
    await cleanupUnusedProductImageFiles([cleanUrl]);
    await logActivity(req.user!.id, req.user!.name, 'admin', 'PRODUCT_IMAGE_DELETED', 'asset', cleanUrl, 'Deleted product upload');
    res.json({ ok: true });
  }));

  router.post('/admin/products', requireAdminPermission('products'), asyncHandler(async (req, res) => {
    const {
      storeId,
      categoryId,
      subcategory = '',
      name,
      brand,
      description,
      specifications = {},
      referencePrice,
      applyPlus50 = true,
      customSellingPrice,
      discountPercent = 0,
      stockQty = 0,
      condition = 'new',
      freeDelivery: freeDeliveryInput,
      imageUrl = '',
      images,
      variants = ['Standard'],
      sourceReference = '',
      verificationStatus = 'verified_reference',
      status: requestedStatus = 'approved',
      seoTitle = '',
      seoDescription = '',
      fbCaptionEn = '',
      fbCaptionBn = '',
    } = req.body as Record<string, unknown>;

    const reqStatus = String(requestedStatus || 'approved').trim();
    if (!PRODUCT_LIFECYCLE_STATUSES.includes(reqStatus as ProductLifecycleStatus)) {
      res.status(400).json({ error: 'Invalid product status.' });
      return;
    }

    if (!String(name || '').trim() || !String(brand || '').trim() || !categoryId) {
      res.status(400).json({ error: 'Name, brand, and category are required.' });
      return;
    }
    const imgValidation = sanitizeProductImagesList(images, imageUrl);
    if (!imgValidation.ok) {
      res.status(400).json({ error: imgValidation.error });
      return;
    }
    const cleanImages = imgValidation.urls;
    const cleanImg = cleanImages[0] || '';
    const cat = (await db.get('SELECT slug FROM categories WHERE id = ?', Number(categoryId))) as { slug: string } | undefined;
    if (!cat) {
      res.status(400).json({ error: 'Invalid category.' });
      return;
    }
    const store = await resolveAdminTargetStore(storeId, req.user!.id);
    const parsedRef = Number(referencePrice);
    const refPrice = Number.isFinite(parsedRef) && parsedRef > 0 ? Math.round(parsedRef) : 1;
    const parsedCustom = Number(customSellingPrice);
    const sellingPrice = applyPlus50
      ? refPrice + 50
      : Math.max(1, Math.round(Number.isFinite(parsedCustom) && parsedCustom > 0 ? parsedCustom : refPrice));
    const freeDelivery = freeDeliveryInput !== undefined ? (freeDeliveryInput ? 1 : 0) : sellingPrice >= 3000 ? 1 : 0;
    const cleanCondition = condition === 'refurbished' ? 'refurbished' : 'new';
    const slug = `${slugify(String(name))}-${Date.now().toString(36)}`;
    const nowUtc = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const publishedAt = reqStatus === 'published' ? nowUtc : '';

    const parsedAdminVariants = Array.isArray(variants)
      ? variants.map((v) => String(v || '').trim().slice(0, 80)).filter(Boolean).slice(0, 25)
      : [];
    const safeAdminVariants = parsedAdminVariants.length > 0 ? parsedAdminVariants : ['Standard'];
    const safeAdminSpecs =
      specifications && typeof specifications === 'object' && !Array.isArray(specifications) ? specifications : {};

    const r = (await db.run(`INSERT INTO products (
          seller_id, store_id, category_id, subcategory, name, slug, brand, description,
          specifications_json, reference_price, selling_price, discount_percent, free_delivery, condition,
          stock_qty, image_url, gallery_json, variants_json, status, reviewed_by, reviewed_at, published_at,
          seo_title, seo_description, fb_caption_en, fb_caption_bn, verification_status, source_reference, is_new_arrival
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`, store.owner_user_id,
        store.id,
        Number(categoryId),
        String(subcategory),
        String(name).trim(),
        slug,
        String(brand).trim(),
        String(description || '').trim() || `${String(brand)} ${String(name)}`,
        JSON.stringify(safeAdminSpecs),
        refPrice,
        sellingPrice,
        Math.min(85, Math.max(0, Number(discountPercent) || 0)),
        freeDelivery,
        cleanCondition,
        Math.max(0, Math.floor(Number(stockQty) || 0)),
        cleanImg,
        JSON.stringify(cleanImages),
        JSON.stringify(safeAdminVariants),
        reqStatus,
        ['approved', 'published'].includes(reqStatus) ? req.user!.name : '',
        ['approved', 'published'].includes(reqStatus) ? nowUtc : '',
        publishedAt,
        String(seoTitle || '').trim().slice(0, 120),
        String(seoDescription || '').trim().slice(0, 320),
        String(fbCaptionEn || '').trim().slice(0, 3000),
        String(fbCaptionBn || '').trim().slice(0, 3000),
        verificationStatus === 'verified_reference' ? 'verified_reference' : 'awaiting_verification',
        String(sourceReference || '')));
    invalidatePublicCache();
    await logActivity(req.user!.id, req.user!.name, 'admin', 'PRODUCT_CREATED', 'product', String(r.lastInsertRowid), `${String(name)} (${reqStatus})`);
    const createdProd = await fetchEnrichedProductById(Number(r.lastInsertRowid));
    if (createdProd) {
      broadcastProductEvent('product:created', { product: createdProd }, { status: String(createdProd.status), storeId: store.id });
    }
    res.status(201).json({ product: createdProd });
  }));

  router.put('/admin/products/:id', requireAdminPermission('products'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid product ID.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const existingRow = (await db.get('SELECT image_url, gallery_json, seller_id, name, status, selling_price FROM products WHERE id = ?', id)) as
      | Record<string, unknown>
      | undefined;
    if (!existingRow) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    if (body.status !== undefined && !PRODUCT_LIFECYCLE_STATUSES.includes(String(body.status) as ProductLifecycleStatus)) {
      res.status(400).json({ error: 'Invalid product status.' });
      return;
    }

    let nextImg: string | null = null;
    let nextGalleryJson: string | null = null;
    if (body.images !== undefined) {
      const imgValidation = sanitizeProductImagesList(body.images);
      if (!imgValidation.ok) {
        res.status(400).json({ error: imgValidation.error });
        return;
      }
      nextImg = imgValidation.urls[0] || '';
      nextGalleryJson = JSON.stringify(imgValidation.urls);
    } else if (body.imageUrl !== undefined) {
      const imgValidation = sanitizeProductImagesList(undefined, body.imageUrl);
      if (!imgValidation.ok) {
        res.status(400).json({ error: imgValidation.error });
        return;
      }
      nextImg = imgValidation.urls[0] || '';
      nextGalleryJson = JSON.stringify(imgValidation.urls);
    }

    if (body.sellingPrice !== undefined && (!Number.isFinite(Number(body.sellingPrice)) || Number(body.sellingPrice) <= 0)) {
      res.status(400).json({ error: 'Selling price must be a positive number.' });
      return;
    }
    if (body.condition !== undefined && body.condition !== 'new' && body.condition !== 'refurbished') {
      res.status(400).json({ error: 'Condition must be "new" or "refurbished".' });
      return;
    }

    let nextSellingPrice = body.sellingPrice !== undefined ? Math.max(1, Math.round(Number(body.sellingPrice))) : null;
    if (body.recalculatePlus50 === true && body.referencePrice !== undefined) {
      nextSellingPrice = Math.max(1, Math.round(Number(body.referencePrice))) + 50;
    }
    const nextFreeDelivery =
      body.freeDelivery !== undefined
        ? body.freeDelivery
          ? 1
          : 0
        : nextSellingPrice !== null
          ? nextSellingPrice >= 3000
            ? 1
            : 0
          : null;

    const cleanVariants = Array.isArray(body.variants)
      ? body.variants.map((v) => String(v || '').trim()).filter(Boolean)
      : null;

    const nextStatus = body.status ? String(body.status) : null;
    const nowUtc = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const cleanRejReason = body.rejectionReason !== undefined ? String(body.rejectionReason).trim().slice(0, 500) : null;
    const cleanSeoTitle = body.seoTitle !== undefined ? String(body.seoTitle).trim().slice(0, 120) : null;
    const cleanSeoDesc = body.seoDescription !== undefined ? String(body.seoDescription).trim().slice(0, 320) : null;
    const cleanFbEn = body.fbCaptionEn !== undefined ? String(body.fbCaptionEn).trim().slice(0, 3000) : null;
    const cleanFbBn = body.fbCaptionBn !== undefined ? String(body.fbCaptionBn).trim().slice(0, 3000) : null;
    const cleanFbPageName = body.fbPageName !== undefined ? String(body.fbPageName).trim().slice(0, 120) : null;
    let cleanFbPostUrl: string | null = null;
    if (body.fbPostUrl !== undefined) {
      const rawUrl = String(body.fbPostUrl || '').trim();
      if (rawUrl && !isSafeAssetOrHttpUrl(rawUrl)) {
        res.status(400).json({ error: 'Facebook Post URL must start with https:// or http://.' });
        return;
      }
      cleanFbPostUrl = rawUrl;
    }
    let computedDiscountPct =
      body.discountPercent !== undefined ? Math.min(85, Math.max(0, Number(body.discountPercent))) : null;
    if (body.discountPrice !== undefined && body.discountPrice !== null && body.discountPrice !== '') {
      const dp = Number(body.discountPrice);
      const baseSell = nextSellingPrice ?? Number(existingRow.selling_price || 0);
      if (Number.isFinite(dp) && dp > 0 && baseSell > 0) {
        if (dp >= baseSell) {
          res.status(400).json({ error: 'Discount price must be lower than the selling price (BDT).' });
          return;
        }
        computedDiscountPct = Math.min(90, Math.max(1, Math.round(((baseSell - dp) / baseSell) * 100)));
      }
    }

    const oldUrls = extractProductImageUrls(existingRow);

    (await db.run(`UPDATE products SET
        name = COALESCE(?, name),
        brand = COALESCE(?, brand),
        category_id = COALESCE(?, category_id),
        subcategory = COALESCE(?, subcategory),
        variants_json = COALESCE(?, variants_json),
        description = COALESCE(?, description),
        reference_price = COALESCE(?, reference_price),
        selling_price = COALESCE(?, selling_price),
        free_delivery = COALESCE(?, free_delivery),
        condition = COALESCE(?, condition),
        discount_percent = COALESCE(?, discount_percent),
        stock_qty = COALESCE(?, stock_qty),
        status = COALESCE(?, status),
        rejection_reason = CASE
          WHEN ? IS NOT NULL THEN ?
          WHEN ? IN ('approved', 'published') THEN ''
          ELSE rejection_reason
        END,
        reviewed_by = CASE WHEN ? IN ('approved', 'published', 'rejected') THEN ? ELSE reviewed_by END,
        reviewed_at = CASE WHEN ? IN ('approved', 'published', 'rejected') THEN ? ELSE reviewed_at END,
        published_at = CASE WHEN ? = 'published' THEN ? ELSE published_at END,
        archived_at = CASE WHEN ? = 'archived' THEN ? WHEN ? IN ('draft', 'approved', 'published') THEN '' ELSE archived_at END,
        seo_title = COALESCE(?, seo_title),
        seo_description = COALESCE(?, seo_description),
        fb_caption_en = COALESCE(?, fb_caption_en),
        fb_caption_bn = COALESCE(?, fb_caption_bn),
        fb_page_name = COALESCE(?, fb_page_name),
        fb_post_url = COALESCE(?, fb_post_url),
        verification_status = COALESCE(?, verification_status),
        is_featured = COALESCE(?, is_featured),
        is_flash_sale = COALESCE(?, is_flash_sale),
        is_trending = COALESCE(?, is_trending),
        is_best_seller = COALESCE(?, is_best_seller),
        image_url = COALESCE(?, image_url),
        gallery_json = COALESCE(?, gallery_json),
        updated_at = datetime('now')
       WHERE id = ?`, body.name ? String(body.name).trim() : null,
      body.brand ? String(body.brand).trim() : null,
      body.categoryId ? Number(body.categoryId) : null,
      body.subcategory !== undefined ? String(body.subcategory).trim() : null,
      cleanVariants ? JSON.stringify(cleanVariants.length > 0 ? cleanVariants : ['Standard']) : null,
      body.description !== undefined ? String(body.description).trim() : null,
      body.referencePrice !== undefined ? Math.max(0, Math.round(Number(body.referencePrice))) : null,
      nextSellingPrice,
      nextFreeDelivery,
      body.condition !== undefined ? String(body.condition) : null,
      computedDiscountPct,
      body.stockQty !== undefined ? Math.max(0, Math.floor(Number(body.stockQty))) : null,
      nextStatus,
      cleanRejReason,
      cleanRejReason,
      nextStatus,
      nextStatus,
      req.user!.name,
      nextStatus,
      nowUtc,
      nextStatus,
      nowUtc,
      nextStatus,
      nowUtc,
      nextStatus,
      cleanSeoTitle,
      cleanSeoDesc,
      cleanFbEn,
      cleanFbBn,
      cleanFbPageName,
      cleanFbPostUrl,
      body.verificationStatus ? String(body.verificationStatus) : null,
      body.isFeatured !== undefined ? (body.isFeatured ? 1 : 0) : null,
      body.isFlashSale !== undefined ? (body.isFlashSale ? 1 : 0) : null,
      body.isTrending !== undefined ? (body.isTrending ? 1 : 0) : null,
      body.isBestSeller !== undefined ? (body.isBestSeller ? 1 : 0) : null,
      nextImg,
      nextGalleryJson,
      id));

    if (nextGalleryJson !== null) {
      const nextSet = new Set<string>(JSON.parse(nextGalleryJson) as string[]);
      const removedUrls = oldUrls.filter((u) => !nextSet.has(u));
      await cleanupUnusedProductImageFiles(removedUrls);
    }

    invalidatePublicCache();
    await logActivity(req.user!.id, req.user!.name, 'admin', 'PRODUCT_UPDATED', 'product', String(id), 'Updated product fields');
    const updatedProd = await fetchEnrichedProductById(id);
    if (updatedProd) {
      broadcastProductEvent('product:updated', { product: updatedProd }, { status: String(updatedProd.status) });
    }
    res.json({ product: updatedProd });
  }));

  router.delete('/admin/products/:id', requireAdminPermission('products'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid product ID.' });
      return;
    }
    const existingRow = (await db.get('SELECT image_url, gallery_json FROM products WHERE id = ?', id)) as
      | Record<string, unknown>
      | undefined;
    if (!existingRow) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const hasOrder = (await db.get('SELECT id FROM order_items WHERE product_id = ? LIMIT 1', id));
    if (hasOrder) {
      (await db.run("UPDATE products SET status = 'archived', archived_at = datetime('now'), stock_qty = 0, updated_at = datetime('now') WHERE id = ?", id));
      invalidatePublicCache();
      await logActivity(req.user!.id, req.user!.name, 'admin', 'PRODUCT_ARCHIVED', 'product', String(id), 'Archived product with existing orders');
      const archived = await fetchEnrichedProductById(id);
      if (archived) {
        broadcastProductEvent('product:updated', { product: archived }, { status: 'archived' });
      }
      res.json({ archived: true });
      return;
    }
    (await db.run('DELETE FROM products WHERE id = ?', id));
    await cleanupUnusedProductImageFiles(extractProductImageUrls(existingRow));
    invalidatePublicCache();
    await logActivity(req.user!.id, req.user!.name, 'admin', 'PRODUCT_DELETED', 'product', String(id), 'Deleted product');
    broadcastProductEvent('product:deleted', { id });
    res.json({ ok: true });
  }));

  router.post('/admin/products/bulk-edit', requireAdminPermission('products'), asyncHandler(async (req, res) => {
    const { ids, action, value } = req.body as { ids?: unknown[]; action?: string; value?: unknown };
    const cleanIds = Array.isArray(ids)
      ? Array.from(new Set(ids.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0)))
      : [];
    if (cleanIds.length === 0 || cleanIds.length > 200) {
      res.status(400).json({ error: 'Select between 1 and 200 valid products.' });
      return;
    }
    const allowedBulkActions = ['approve', 'publish', 'archive', 'reject', 'verify', 'clear-image', 'delete', 'category', 'discount'];
    if (!action || !allowedBulkActions.includes(action)) {
      res.status(400).json({ error: 'Invalid bulk edit action.' });
      return;
    }
    if (action === 'category') {
      const catId = Number(value);
      const catExists = Number.isInteger(catId) && catId > 0
        ? await db.get('SELECT id FROM categories WHERE id = ?', catId)
        : undefined;
      if (!catExists) {
        res.status(400).json({ error: 'Target category not found.' });
        return;
      }
    }

    const deletedIds: number[] = [];
    const updatedIds: number[] = [];
    await db.transaction(async (tx) => {
      for (const id of cleanIds) {
        if (action === 'approve') {
          (await tx.run("UPDATE products SET status = 'approved', rejection_reason = '', reviewed_by = ?, reviewed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", req.user!.name, id));
          updatedIds.push(id);
        } else if (action === 'publish') {
          (await tx.run("UPDATE products SET status = 'published', rejection_reason = '', reviewed_by = ?, reviewed_at = datetime('now'), published_at = datetime('now'), archived_at = '', updated_at = datetime('now') WHERE id = ?", req.user!.name, id));
          updatedIds.push(id);
        } else if (action === 'archive') {
          (await tx.run("UPDATE products SET status = 'archived', archived_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", id));
          updatedIds.push(id);
        } else if (action === 'reject') {
          const reasonText = typeof value === 'string' && value.trim() ? value.trim().slice(0, 500) : 'Bulk rejected by Admin';
          (await tx.run("UPDATE products SET status = 'rejected', rejection_reason = ?, reviewed_by = ?, reviewed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", reasonText, req.user!.name, id));
          updatedIds.push(id);
        } else if (action === 'verify') {
          (await tx.run("UPDATE products SET verification_status = 'verified_reference', updated_at = datetime('now') WHERE id = ?", id));
          updatedIds.push(id);
        } else if (action === 'clear-image') {
          (await tx.run("UPDATE products SET image_url = '', gallery_json = '[]', updated_at = datetime('now') WHERE id = ?", id));
          updatedIds.push(id);
        } else if (action === 'delete') {
          const hasOrder = (await tx.get('SELECT id FROM order_items WHERE product_id = ? LIMIT 1', id));
          if (hasOrder) {
            (await tx.run("UPDATE products SET status = 'archived', archived_at = datetime('now'), stock_qty = 0, updated_at = datetime('now') WHERE id = ?", id));
            updatedIds.push(id);
          } else {
            (await tx.run('DELETE FROM products WHERE id = ?', id));
            deletedIds.push(id);
          }
        } else if (action === 'category' && value) {
          (await tx.run("UPDATE products SET category_id = ?, updated_at = datetime('now') WHERE id = ?", Number(value), id));
          updatedIds.push(id);
        } else if (action === 'discount') {
          (await tx.run("UPDATE products SET discount_percent = ?, updated_at = datetime('now') WHERE id = ?", Math.min(85, Math.max(0, Number(value) || 0)),
            id));
          updatedIds.push(id);
        }
      }
    });
    invalidatePublicCache();
    for (const delId of deletedIds) {
      broadcastProductEvent('product:deleted', { id: delId });
    }
    for (const updId of updatedIds) {
      const p = await fetchEnrichedProductById(updId);
      if (p) broadcastProductEvent('product:updated', { product: p }, { status: String(p.status) });
    }
    await logActivity(req.user!.id, req.user!.name, 'admin', 'BULK_PRODUCT_EDIT', 'product', cleanIds.join(','), `${action}`);
    res.json({ ok: true, count: cleanIds.length });
  }));

  router.post('/admin/products/import-csv', requireAdminPermission('products'), asyncHandler(async (req, res) => {
    const { csvText } = req.body as { csvText?: string };
    if (!csvText?.trim()) {
      res.status(400).json({ error: 'CSV content is empty.' });
      return;
    }
    const lines = csvText.trim().split(/\r?\n/);
    if (lines.length < 2) {
      res.status(400).json({ error: 'CSV must include header row and at least one product row.' });
      return;
    }
    if (lines.length > 501) {
      res.status(400).json({ error: 'CSV import is limited to 500 product rows per batch.' });
      return;
    }
    const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
    let imported = 0;

    const firstStore = await resolveAdminTargetStore(undefined, req.user!.id);

    await db.transaction(async (tx) => {
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
        if (cols.length < 4) continue;
        const row: Record<string, string> = {};
        headers.forEach((h, idx) => {
          row[h] = cols[idx] || '';
        });

        const name = row['name'] || row['product_name'];
        const categoryName = row['category'] || 'Electronics';
        const brand = row['brand'] || 'Generic';
        const parsedRef = Number(row['reference_price'] || row['price'] || 500);
        const parsedStock = Number(row['stock'] || row['stock_qty'] || 10);
        const refPrice = Number.isFinite(parsedRef) ? Math.max(1, Math.round(parsedRef)) : 500;
        const stock = Number.isFinite(parsedStock) ? Math.max(0, Math.floor(parsedStock)) : 10;
        const sourceRef = row['source_reference'] || row['source_url'] || '';
        const imgUrl = row['image_url'] || '';
        if (imgUrl && !isSafeAssetOrHttpUrl(imgUrl)) continue;

        if (!name) continue;
        const cat =
          ((await tx.get('SELECT id, slug FROM categories WHERE LOWER(name) = LOWER(?) OR LOWER(slug) = LOWER(?)', categoryName, categoryName)) as
            | { id: number; slug: string }
            | undefined) ||
          ((await tx.get('SELECT id, slug FROM categories ORDER BY id ASC LIMIT 1')) as { id: number; slug: string });

        const sellingPrice = refPrice + 50;
        const freeDelivery = sellingPrice >= 3000 ? 1 : 0;
        const slug = `${slugify(name)}-${Date.now().toString(36)}-${i}`;
        (await tx.run(`INSERT INTO products (
            seller_id, store_id, category_id, subcategory, name, slug, brand, description,
            reference_price, selling_price, free_delivery, condition, stock_qty, image_url, status, verification_status, source_reference, is_new_arrival
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, 'approved', ?, ?, 1)`, firstStore.owner_user_id,
          firstStore.id,
          cat.id,
          row['subcategory'] || '',
          name,
          slug,
          brand,
          row['description'] || `${brand} ${name}`,
          refPrice,
          sellingPrice,
          freeDelivery,
          stock,
          imgUrl,
          sourceRef ? 'verified_reference' : 'awaiting_verification',
          sourceRef));
        imported++;
      }
    });
    if (imported > 0) {
      broadcastPublicEvent('category:changed', { action: 'csv-import', count: imported });
    }
    await logActivity(req.user!.id, req.user!.name, 'admin', 'CSV_IMPORT', 'product', String(imported), `Imported ${imported} products`);
    res.status(201).json({ imported });
  }));

  async function validateCategoryParent(targetParentId: number | null, selfId?: number): Promise<string | null> {
    if (targetParentId === null) return null;
    if (selfId !== undefined && targetParentId === selfId) {
      return 'A category cannot be its own parent.';
    }
    const allCats = (await db.all('SELECT id, parent_id FROM categories')) as Array<{ id: number; parent_id: number | null }>;
    const parentMap = new Map<number, number | null>(allCats.map((c) => [Number(c.id), c.parent_id === null ? null : Number(c.parent_id)]));
    if (!parentMap.has(targetParentId)) {
      return 'Parent category does not exist.';
    }
    if (selfId !== undefined) {
      let cur: number | null = targetParentId;
      const visited = new Set<number>();
      while (cur !== null) {
        if (cur === selfId) return 'Circular category parent hierarchy is not allowed.';
        if (visited.has(cur)) break;
        visited.add(cur);
        cur = parentMap.get(cur) ?? null;
      }
    }
    return null;
  }

  // Admin Categories CRUD
  router.post('/admin/categories', requireAdminPermission('categories'), asyncHandler(async (req, res) => {
    const { name, slug: customSlug, description = '', iconName = 'Package', imageUrl = '', sortOrder = 36, isFeatured = false, parentId = null } =
      req.body as Record<string, unknown>;
    if (!String(name || '').trim()) {
      res.status(400).json({ error: 'Category name is required.' });
      return;
    }
    const cleanImageUrl = String(imageUrl || '').trim();
    if (cleanImageUrl && !isSafeAssetOrHttpUrl(cleanImageUrl)) {
      res.status(400).json({ error: 'Invalid category image URL protocol.' });
      return;
    }
    let cleanParentId: number | null = null;
    if (parentId !== null && parentId !== undefined && parentId !== '') {
      cleanParentId = parsePositiveIntId(parentId);
      if (!cleanParentId) {
        res.status(400).json({ error: 'Invalid parent category ID.' });
        return;
      }
      const parentErr = await validateCategoryParent(cleanParentId);
      if (parentErr) {
        res.status(400).json({ error: parentErr });
        return;
      }
    }
    const slug = slugify(String(customSlug || name)) || `cat-${Date.now().toString(36)}`;
    const dup = (await db.get('SELECT id FROM categories WHERE LOWER(name) = LOWER(?) OR slug = ?', String(name).trim(), slug));
    if (dup) {
      res.status(409).json({ error: 'Category already exists (duplicate prevention).' });
      return;
    }
    const r = (await db.run('INSERT INTO categories (name, slug, parent_id, icon_name, image_url, description, sort_order, is_visible, is_featured) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)', String(name).trim(),
        slug,
        cleanParentId,
        String(iconName || 'Package').trim().slice(0, 40) || 'Package',
        cleanImageUrl,
        String(description),
        Number(sortOrder) || 36,
        isFeatured ? 1 : 0));
    const createdCat = (await db.get('SELECT * FROM categories WHERE id = ?', Number(r.lastInsertRowid))) as Record<string, unknown>;
    await logActivity(req.user!.id, req.user!.name, 'admin', 'CATEGORY_CREATED', 'category', String(r.lastInsertRowid), String(name));
    invalidatePublicCache();
    broadcastPublicEvent('category:changed', { action: 'created', category: createdCat });
    res.status(201).json({ category: createdCat });
  }));

  router.put('/admin/categories/:id', requireAdminPermission('categories'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid category ID.' });
      return;
    }
    const { name, slug: customSlug, parentId, iconName, description, sortOrder, isVisible, isFeatured, imageUrl } = req.body as Record<string, unknown>;
    if (imageUrl !== undefined && String(imageUrl).trim() && !isSafeAssetOrHttpUrl(String(imageUrl).trim())) {
      res.status(400).json({ error: 'Invalid category image URL protocol.' });
      return;
    }
    const existing = (await db.get('SELECT * FROM categories WHERE id = ?', id)) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Category not found.' });
      return;
    }
    let nextParentId = existing.parent_id === null || existing.parent_id === undefined ? null : Number(existing.parent_id);
    if (parentId !== undefined) {
      if (parentId === null || parentId === '') {
        nextParentId = null;
      } else {
        const parsedParent = parsePositiveIntId(parentId);
        if (!parsedParent) {
          res.status(400).json({ error: 'Invalid parent category ID.' });
          return;
        }
        const parentErr = await validateCategoryParent(parsedParent, id);
        if (parentErr) {
          res.status(400).json({ error: parentErr });
          return;
        }
        nextParentId = parsedParent;
      }
    }
    const nextSlug = customSlug !== undefined ? slugify(String(customSlug)) : null;
    if (nextSlug !== null && !nextSlug) {
      res.status(400).json({ error: 'Invalid category slug.' });
      return;
    }
    if (name || nextSlug) {
      const conflict = await db.get(
        'SELECT id FROM categories WHERE id != ? AND (LOWER(name) = LOWER(?) OR slug = ?)',
        id,
        String(name || existing.name).trim(),
        nextSlug || String(existing.slug)
      );
      if (conflict) {
        res.status(409).json({ error: 'Another category with that name or slug already exists.' });
        return;
      }
    }
    await db.run(`UPDATE categories SET
        name = COALESCE(?, name),
        slug = COALESCE(?, slug),
        parent_id = ?,
        icon_name = COALESCE(?, icon_name),
        description = COALESCE(?, description),
        sort_order = COALESCE(?, sort_order),
        is_visible = COALESCE(?, is_visible),
        is_featured = COALESCE(?, is_featured),
        image_url = COALESCE(?, image_url)
       WHERE id = ?`, name ? String(name).trim() : null,
      nextSlug,
      nextParentId,
      iconName !== undefined ? String(iconName).trim().slice(0, 40) || 'Package' : null,
      description !== undefined ? String(description) : null,
      sortOrder !== undefined ? Number(sortOrder) : null,
      isVisible !== undefined ? (isVisible ? 1 : 0) : null,
      isFeatured !== undefined ? (isFeatured ? 1 : 0) : null,
      imageUrl !== undefined ? String(imageUrl).trim() : null,
      id);
    const updatedCat = (await db.get('SELECT * FROM categories WHERE id = ?', id)) as Record<string, unknown> | undefined;
    await logActivity(req.user!.id, req.user!.name, 'admin', 'CATEGORY_UPDATED', 'category', String(id), String(updatedCat?.name || id));
    invalidatePublicCache();
    broadcastPublicEvent('category:changed', { action: 'updated', categoryId: id, category: updatedCat });
    res.json({ category: updatedCat });
  }));

  // Dedicated Category Image Upload (requires 'categories' permission, works from mobile gallery)
  router.post('/admin/upload-category-image', requireAdminPermission('categories'), asyncHandler(async (req, res) => {
    const { dataUrl } = req.body as { filename?: string; dataUrl?: string };
    if (!dataUrl || typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'Image data is required.' });
      return;
    }
    const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|avif);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Supported image formats: PNG, JPG, WebP, or AVIF.' });
      return;
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.byteLength === 0 || buffer.byteLength > 4 * 1024 * 1024) {
      res.status(400).json({ error: 'Category image must be 4 MB or smaller.' });
      return;
    }
    const detected = detectImageFormat(buffer);
    if (!detected) {
      res.status(400).json({ error: 'Uploaded file does not match a valid PNG, JPG, WebP, or AVIF image header.' });
      return;
    }
    const dimCheck = validateImageDimensionsLimit(buffer, detected.ext);
    if (!dimCheck.ok) {
      res.status(400).json({ error: dimCheck.error });
      return;
    }
    const fileName = `cat-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${detected.ext}`;
    const url = await saveUploadedFile({
      folder: 'assets',
      fileName,
      buffer,
      mimeType: detected.mime,
    });
    await logActivity(req.user!.id, req.user!.name, 'admin', 'CATEGORY_IMAGE_UPLOADED', 'category', fileName, url);
    res.status(201).json({ url });
  }));

  router.delete('/admin/categories/:id', requireAdminPermission('categories'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid category ID.' });
      return;
    }
    const existing = (await db.get('SELECT id, name FROM categories WHERE id = ?', id)) as
      | { id: number; name: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Category not found.' });
      return;
    }

    const deactivate = req.query.deactivate === '1' || req.query.deactivate === 'true';
    if (deactivate) {
      await db.run('UPDATE categories SET is_visible = 0 WHERE id = ?', id);
      await logActivity(req.user!.id, req.user!.name, 'admin', 'CATEGORY_DEACTIVATED', 'category', String(id), existing.name);
      invalidatePublicCache();
      broadcastPublicEvent('category:changed', { action: 'deactivated', categoryId: id });
      res.json({ ok: true, deactivated: true });
      return;
    }

    const prodCount = Number(((await db.get('SELECT COUNT(*) as c FROM products WHERE category_id = ?', id)) as { c: number }).c || 0);
    const childCount = Number(((await db.get('SELECT COUNT(*) as c FROM categories WHERE parent_id = ?', id)) as { c: number }).c || 0);

    const rawReassign = req.query.reassignTo;
    if (rawReassign !== undefined && String(rawReassign).trim() !== '') {
      const targetId = parsePositiveIntId(rawReassign);
      if (!targetId || targetId === id) {
        res.status(400).json({ error: 'Select a different valid target category to reassign products.' });
        return;
      }
      const targetCat = (await db.get('SELECT id, name FROM categories WHERE id = ?', targetId)) as
        | { id: number; name: string }
        | undefined;
      if (!targetCat) {
        res.status(400).json({ error: 'Target reassignment category not found.' });
        return;
      }
      await db.transaction(async (tx) => {
        if (prodCount > 0) {
          await tx.run("UPDATE products SET category_id = ?, updated_at = datetime('now') WHERE category_id = ?", targetId, id);
        }
        await tx.run('UPDATE categories SET parent_id = ? WHERE parent_id = ?', targetId, id);
        await tx.run('DELETE FROM categories WHERE id = ?', id);
      });
      await logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'CATEGORY_REASSIGNED_AND_DELETED',
        'category',
        String(id),
        `Reassigned ${prodCount} products from ${existing.name} to ${targetCat.name} and deleted category`
      );
      invalidatePublicCache();
      broadcastPublicEvent('category:changed', { action: 'deleted', categoryId: id, reassignedTo: targetId });
      res.json({ ok: true, reassignedCount: prodCount, reassignedTo: targetId });
      return;
    }

    if (prodCount > 0) {
      res.status(409).json({
        error: `Cannot delete category with ${prodCount} assigned products. Reassign products or deactivate the category first.`,
        productCount: prodCount,
        childCount,
      });
      return;
    }

    await db.run('UPDATE categories SET parent_id = NULL WHERE parent_id = ?', id);
    await db.run('DELETE FROM categories WHERE id = ?', id);
    await logActivity(req.user!.id, req.user!.name, 'admin', 'CATEGORY_DELETED', 'category', String(id), existing.name);
    invalidatePublicCache();
    broadcastPublicEvent('category:changed', { action: 'deleted', categoryId: id });
    res.json({ ok: true });
  }));

  // Admin Orders, Payments & Returns
  router.patch('/admin/orders/:id', requireAdminPermission('orders'), asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const { orderStatus, paymentStatus, trackingNumber, courierName, deliveryCharge, shipmentStatus, shipmentNote } = req.body as {
      orderStatus?: string;
      paymentStatus?: string;
      trackingNumber?: string;
      courierName?: string;
      deliveryCharge?: number | string;
      shipmentStatus?: string;
      shipmentNote?: string;
    };
    const allowedStatuses = ['pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'returned'];
    const allowedPaymentStatuses = ['pending', 'under_review', 'verified', 'rejected', 'failed', 'refund_pending', 'refunded'];
    const allowedShipmentStatuses = ['pending', 'packed', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'returned', 'cancelled', 'failed'];
    if (orderStatus && !allowedStatuses.includes(orderStatus)) {
      res.status(400).json({ error: 'Invalid order status.' });
      return;
    }
    if (paymentStatus && !allowedPaymentStatuses.includes(paymentStatus)) {
      res.status(400).json({ error: 'Invalid payment status.' });
      return;
    }
    if (shipmentStatus && !allowedShipmentStatuses.includes(shipmentStatus)) {
      res.status(400).json({ error: 'Invalid shipment status.' });
      return;
    }
    const parsedDeliveryCharge =
      deliveryCharge !== undefined && deliveryCharge !== '' ? Number(deliveryCharge) : undefined;
    if (parsedDeliveryCharge !== undefined && (!Number.isFinite(parsedDeliveryCharge) || parsedDeliveryCharge < 0)) {
      res.status(400).json({ error: 'Invalid delivery charge.' });
      return;
    }

    const liveSettings = await getAllSettingsMap();
    const restoredProductIds: number[] = [];
    let existingOrderNumber = '';
    let updatedOrder!: Record<string, unknown>;

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const existing = (await tx.get(`SELECT * FROM orders WHERE id = ?${lockClause}`, id)) as Record<string, unknown> | undefined;
      if (!existing) {
        throw new HttpError(404, 'Order not found.');
      }
      if (
        (existing.order_status === 'cancelled' || existing.order_status === 'returned') &&
        orderStatus &&
        orderStatus !== existing.order_status
      ) {
        throw new HttpError(409, 'Cancelled or returned orders cannot be reopened because stock was already restored.');
      }
      existingOrderNumber = String(existing.order_number);

      let stockAlreadyRestored =
        existing.order_status === 'cancelled' ||
        existing.order_status === 'returned' ||
        existing.payment_status === 'refunded';

      const restoreStockOnce = async () => {
        if (stockAlreadyRestored) return;
        stockAlreadyRestored = true;
        const items = (await tx.all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', id)) as Array<{
          product_id: number;
          quantity: number;
        }>;
        for (const it of items) {
          await tx.run("UPDATE products SET stock_qty = stock_qty + ?, updated_at = datetime('now') WHERE id = ?", it.quantity, it.product_id);
          restoredProductIds.push(it.product_id);
        }
      };

      if (orderStatus && orderStatus !== existing.order_status) {
        if (orderStatus === 'cancelled' || orderStatus === 'returned') {
          await restoreStockOnce();
        }
        await tx.run('UPDATE orders SET order_status = ? WHERE id = ?', orderStatus, id);
      }

      if (paymentStatus && paymentStatus !== existing.payment_status) {
        if (paymentStatus === 'refunded') {
          await restoreStockOnce();
          const earnedPts = Number(existing.loyalty_points_earned || 0);
          if (existing.customer_id && earnedPts > 0) {
            await creditLoyaltyPoints(tx, {
              userId: Number(existing.customer_id),
              orderId: id,
              delta: -earnedPts,
              reason: `Reversed points from refunded order ${existingOrderNumber}`,
            });
            await tx.run('UPDATE orders SET loyalty_points_earned = 0 WHERE id = ?', id);
          }
          await recordOrderSellerLedgerRefundDebit(tx, id, existingOrderNumber, 'Order payment refunded by admin');
          await tx.run(
            "UPDATE payment_submissions SET status = 'refunded', updated_at = datetime('now') WHERE order_id = ? AND status IN ('pending', 'under_review', 'verified', 'refund_pending')",
            id
          );
          await tx.run(
            "UPDATE payment_transactions SET status = 'refunded' WHERE order_id = ? AND tx_type = 'payment'",
            id
          );
        }
        await tx.run('UPDATE orders SET payment_status = ? WHERE id = ?', paymentStatus, id);
        if (paymentStatus === 'under_review') {
          await tx.run(
            "UPDATE payment_submissions SET status = 'under_review', updated_at = datetime('now') WHERE order_id = ? AND status = 'pending'",
            id
          );
        } else if (paymentStatus === 'refund_pending') {
          await tx.run(
            "UPDATE payment_submissions SET status = 'refund_pending', updated_at = datetime('now') WHERE order_id = ? AND status IN ('pending', 'under_review', 'verified')",
            id
          );
        } else if (paymentStatus === 'verified') {
          await tx.run(
            "UPDATE orders SET payment_verified_at = CASE WHEN payment_verified_at = '' THEN datetime('now') ELSE payment_verified_at END, payment_rejection_reason = '' WHERE id = ?",
            id
          );
          if (existing.order_status === 'pending' && !orderStatus) {
            await tx.run("UPDATE orders SET order_status = 'confirmed' WHERE id = ?", id);
          }
          await recordOrderSellerLedgerCredit(tx, id, existingOrderNumber, 'Admin verified order payment');
        } else if (paymentStatus === 'rejected') {
          await tx.run(
            "UPDATE payment_submissions SET status = 'rejected', rejection_reason = COALESCE(NULLIF(rejection_reason, ''), 'Rejected via admin order status control'), updated_at = datetime('now') WHERE order_id = ? AND status IN ('pending', 'under_review')",
            id
          );
        }
        await recordPaymentAuditLog(tx, {
          orderId: id,
          orderNumber: existingOrderNumber,
          actorId: req.user!.id,
          actorName: req.user!.name,
          actorRole: 'admin',
          action: 'ORDER_PAYMENT_STATUS_CHANGED',
          previousStatus: String(existing.payment_status),
          newStatus: paymentStatus,
          amount: Number(existing.total_amount || 0),
          details: `Order payment status changed from ${existing.payment_status} to ${paymentStatus}`,
        });
      }

      if (parsedDeliveryCharge !== undefined) {
        const nextCharge = Math.max(0, Math.round(parsedDeliveryCharge));
        const nextTotal = Math.max(
          0,
          Number(existing.subtotal || 0) +
            nextCharge -
            Number(existing.discount_amount || 0) -
            Number(existing.loyalty_discount || 0) +
            Number(existing.additional_fee || 0)
        );
        await tx.run('UPDATE orders SET delivery_charge = ?, total_amount = ? WHERE id = ?', nextCharge, nextTotal, id);
      }

      if (trackingNumber !== undefined || courierName !== undefined || shipmentStatus !== undefined || shipmentNote !== undefined) {
        const nextCourier = courierName !== undefined ? String(courierName).trim() : String(existing.courier_name || '').trim();
        const nextTrack = trackingNumber !== undefined ? String(trackingNumber).trim() : String(existing.tracking_number || '').trim();
        const nextShipStatus = shipmentStatus !== undefined ? shipmentStatus : String(existing.steadfast_status || 'pending') || 'pending';
        await tx.run(
          'UPDATE orders SET tracking_number = ?, courier_name = ?, steadfast_status = ? WHERE id = ?',
          nextTrack,
          nextCourier,
          nextShipStatus,
          id
        );
        const existingShip = (await tx.get('SELECT id, note FROM courier_shipments WHERE order_id = ? ORDER BY id DESC LIMIT 1', id)) as
          | { id: number; note: string }
          | undefined;
        const nextNote = shipmentNote !== undefined ? String(shipmentNote).trim() : String(existingShip?.note || '');
        if (existingShip) {
          await tx.run(
            "UPDATE courier_shipments SET courier_code = ?, tracking_code = ?, courier_status = ?, note = ?, last_synced_at = datetime('now') WHERE id = ?",
            (nextCourier || 'manual').toLowerCase().slice(0, 60),
            nextTrack,
            nextShipStatus,
            nextNote,
            existingShip.id
          );
        } else {
          const addressLine = [existing.full_address, existing.upazila, existing.district, existing.division]
            .map((s) => String(s || '').trim())
            .filter(Boolean)
            .join(', ');
          await tx.run(
            `INSERT INTO courier_shipments (
               order_id, order_number, courier_code, consignment_id, tracking_code, invoice,
               recipient_name, recipient_phone, recipient_address, cod_amount, delivery_type, courier_status, note, raw_payload, last_synced_at
             ) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, datetime('now'))`,
            id,
            existingOrderNumber,
            (nextCourier || 'manual').toLowerCase().slice(0, 60),
            nextTrack,
            existingOrderNumber,
            String(existing.customer_name || 'Customer'),
            String(existing.phone || ''),
            addressLine,
            existing.payment_method === 'cod' && existing.payment_status !== 'verified' ? Math.round(Number(existing.total_amount || 0)) : 0,
            nextShipStatus,
            nextNote,
            JSON.stringify({ mode: 'manual', updatedBy: req.user!.name })
          );
        }
      }

      await awardOrderCompletionLoyalty(tx, id, liveSettings);
      updatedOrder = (await tx.get('SELECT * FROM orders WHERE id = ?', id)) as Record<string, unknown>;
      if (existing.customer_id) {
        await tx.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
          existing.customer_id,
          'customer',
          `Order ${existing.order_number} Updated`,
          `Order status: ${String(updatedOrder.order_status).replace(/_/g, ' ')} · Payment: ${updatedOrder.payment_status}`
        );
      }
    });

    await recalculateRanksForOrder(id);
    broadcastOrderChange({
      orderId: id,
      orderNumber: String(updatedOrder.order_number),
      orderStatus: String(updatedOrder.order_status),
      paymentStatus: String(updatedOrder.payment_status),
      customerId: updatedOrder.customer_id ? Number(updatedOrder.customer_id) : null,
      storeIds: await getOrderStoreIds(id),
    });

    for (const pid of restoredProductIds) {
      const p = await fetchEnrichedProductById(pid);
      if (p) broadcastProductEvent('product:updated', { product: p }, { status: String(p.status) });
    }

    await logActivity(
      req.user!.id,
      req.user!.name,
      'admin',
      'ORDER_UPDATED',
      'order',
      existingOrderNumber,
      `status=${updatedOrder.order_status}, payment=${updatedOrder.payment_status}`
    );
    res.json({ order: updatedOrder });
  }));

  router.patch('/admin/returns/:id', requireAdminPermission('orders'), asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid return request ID.' });
      return;
    }
    const { status } = req.body as { status?: string };
    if (!['approved', 'rejected', 'refunded'].includes(status || '')) {
      res.status(400).json({ error: 'Invalid return status.' });
      return;
    }

    const restoredProductIds: number[] = [];
    let targetOrderId = 0;

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const rr = (await tx.get(`SELECT * FROM return_requests WHERE id = ?${lockClause}`, id)) as
        | { id: number; order_id: number; status: string }
        | undefined;
      if (!rr) {
        throw new HttpError(404, 'Return request not found.');
      }
      if (rr.status === 'refunded' || rr.status === 'rejected') {
        throw new HttpError(409, `Return request has already been marked ${rr.status}.`);
      }
      const upd = await tx.run(
        "UPDATE return_requests SET status = ? WHERE id = ? AND status NOT IN ('refunded', 'rejected')",
        status,
        id
      );
      if (upd.changes !== 1) {
        throw new HttpError(409, 'Return request has already been finalized.');
      }
      targetOrderId = rr.order_id;
      if (status === 'refunded') {
        const ordRow = (await tx.get(
          `SELECT id, order_number, customer_id, total_amount, payment_method, order_status, payment_status, loyalty_points_earned FROM orders WHERE id = ?${lockClause}`,
          rr.order_id
        )) as
          | {
              id: number;
              order_number: string;
              customer_id: number | null;
              total_amount: number;
              payment_method: string;
              order_status: string;
              payment_status: string;
              loyalty_points_earned: number;
            }
          | undefined;
        if (ordRow && ordRow.order_status !== 'cancelled' && ordRow.order_status !== 'returned' && ordRow.payment_status !== 'refunded') {
          const items = (await tx.all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', rr.order_id)) as Array<{
            product_id: number;
            quantity: number;
          }>;
          for (const it of items) {
            await tx.run("UPDATE products SET stock_qty = stock_qty + ?, updated_at = datetime('now') WHERE id = ?", it.quantity, it.product_id);
            restoredProductIds.push(it.product_id);
          }
        }
        if (ordRow) {
          const earnedPts = Number(ordRow.loyalty_points_earned || 0);
          if (ordRow.customer_id && earnedPts > 0) {
            await creditLoyaltyPoints(tx, {
              userId: Number(ordRow.customer_id),
              orderId: rr.order_id,
              delta: -earnedPts,
              reason: `Reversed points from returned order ${ordRow.order_number}`,
            });
            await tx.run('UPDATE orders SET loyalty_points_earned = 0 WHERE id = ?', rr.order_id);
          }
          await recordOrderSellerLedgerRefundDebit(tx, rr.order_id, ordRow.order_number, 'Return request refunded');
          await tx.run(
            "UPDATE payment_submissions SET status = 'refunded', updated_at = datetime('now') WHERE order_id = ? AND status IN ('pending', 'verified')",
            rr.order_id
          );
          await tx.run(
            "UPDATE payment_transactions SET status = 'refunded' WHERE order_id = ? AND tx_type = 'payment'",
            rr.order_id
          );
          await tx.run(
            `INSERT INTO payment_transactions (order_id, gateway_code, tx_type, amount, currency, merchant_invoice, gateway_trx_id, status, raw_payload, verified_at)
             VALUES (?, ?, 'refund', ?, 'BDT', ?, ?, 'refunded', ?, datetime('now'))`,
            rr.order_id,
            ordRow.payment_method,
            Number(ordRow.total_amount || 0),
            ordRow.order_number,
            `RET-REF-${id}`,
            JSON.stringify({ returnRequestId: id, reason: 'Return request refunded by Admin' })
          );
          await recordPaymentAuditLog(tx, {
            orderId: rr.order_id,
            orderNumber: ordRow.order_number,
            actorId: req.user!.id,
            actorName: req.user!.name,
            actorRole: 'admin',
            action: 'RETURN_REFUNDED',
            previousStatus: ordRow.payment_status,
            newStatus: 'refunded',
            amount: Number(ordRow.total_amount || 0),
            details: `Return request #${id} refunded cleanly with stock & loyalty reversal`,
          });
          if (ordRow.customer_id) {
            await tx.run(
              'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
              ordRow.customer_id,
              'customer',
              `Return Refund Processed (${ordRow.order_number})`,
              `৳${Number(ordRow.total_amount || 0).toLocaleString()} refund recorded for return request #${id}.`
            );
          }
        }
        await tx.run("UPDATE orders SET payment_status = 'refunded', order_status = 'returned' WHERE id = ?", rr.order_id);
      }
    });

    if (status === 'refunded' && targetOrderId > 0) {
      await recalculateRanksForOrder(targetOrderId);
      const ord = (await db.get('SELECT * FROM orders WHERE id = ?', targetOrderId)) as Record<string, unknown> | undefined;
      if (ord) {
        broadcastOrderChange({
          orderId: targetOrderId,
          orderNumber: String(ord.order_number),
          orderStatus: String(ord.order_status),
          paymentStatus: String(ord.payment_status),
          customerId: ord.customer_id ? Number(ord.customer_id) : null,
          storeIds: await getOrderStoreIds(targetOrderId),
        });
      }
      for (const pid of restoredProductIds) {
        const p = await fetchEnrichedProductById(pid);
        if (p) broadcastProductEvent('product:updated', { product: p }, { status: String(p.status) });
      }
    }
    await logActivity(req.user!.id, req.user!.name, 'admin', 'RETURN_UPDATED', 'return_request', String(id), `status=${status}`);
    res.json({ ok: true });
  }));

  // Admin Stores, Payouts, Delivery, Coupons, Reviews, Banners, Settings
  router.patch('/admin/stores/:id', requireAdminPermission('sellers'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid store ID.' });
      return;
    }
    const { verified, status, verificationNote } = req.body as { verified?: boolean; status?: string; verificationNote?: string };
    if (status !== undefined && !['active', 'pending', 'suspended'].includes(status)) {
      res.status(400).json({ error: 'Invalid store status.' });
      return;
    }
    const existingStore = await db.get<{ owner_user_id: number; name: string }>('SELECT owner_user_id, name FROM stores WHERE id = ?', id);
    if (!existingStore) {
      res.status(404).json({ error: 'Store not found.' });
      return;
    }
    await db.run(
      'UPDATE stores SET verified = COALESCE(?, verified), status = COALESCE(?, status), verification_note = COALESCE(?, verification_note) WHERE id = ?',
      verified !== undefined ? (verified ? 1 : 0) : null,
      status ?? null,
      verificationNote !== undefined ? String(verificationNote).trim().slice(0, 800) : null,
      id
    );
    await db.run(
      'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
      existingStore.owner_user_id,
      'seller',
      `Store Update (${existingStore.name})`,
      `${verified !== undefined ? `Verified: ${verified ? 'Yes' : 'No'}` : ''}${status ? ` · Status: ${status}` : ''}${verificationNote ? ` · Note: ${verificationNote}` : ''}`.trim()
    );
    await logActivity(req.user!.id, req.user!.name, 'admin', 'STORE_UPDATED', 'store', String(id), `verified=${verified ?? 'unchanged'}, status=${status ?? 'unchanged'}`);
    invalidatePublicCache();
    broadcastPublicEvent('store:changed', { storeId: id });
    res.json({ ok: true });
  }));

  router.patch('/admin/payouts/:id', requireAdminPermission('payouts'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid payout ID.' });
      return;
    }
    const { status, adminNote = '' } = req.body as { status?: string; adminNote?: string };
    if (!['approved', 'paid', 'rejected'].includes(status || '')) {
      res.status(400).json({ error: 'Invalid payout status.' });
      return;
    }
    await db.transaction(async (tx) => {
      const existingPayout = (await tx.get('SELECT * FROM payouts WHERE id = ?', id)) as
        | { id: number; store_id: number; seller_id: number; amount: number; status: string }
        | undefined;
      if (!existingPayout) {
        throw new HttpError(404, 'Payout request not found.');
      }
      await tx.run("UPDATE payouts SET status = ?, admin_note = ?, processed_at = datetime('now') WHERE id = ?", status, adminNote, id);
      if (status === 'paid' && existingPayout.status !== 'paid') {
        await tx.run(
          'INSERT OR IGNORE INTO seller_wallets (store_id, seller_id, available_balance, pending_escrow, total_earned, total_paid_out) VALUES (?, ?, 0, 0, 0, 0)',
          existingPayout.store_id,
          existingPayout.seller_id
        );
        const w = (await tx.get('SELECT available_balance, total_paid_out FROM seller_wallets WHERE store_id = ?', existingPayout.store_id)) as {
          available_balance: number;
          total_paid_out: number;
        };
        const amt = Number(existingPayout.amount || 0);
        const nextAvail = Math.max(0, Number(w.available_balance || 0) - amt);
        const nextPaid = Number(w.total_paid_out || 0) + amt;
        await tx.run(
          "UPDATE seller_wallets SET available_balance = ?, total_paid_out = ?, updated_at = datetime('now') WHERE store_id = ?",
          nextAvail,
          nextPaid,
          existingPayout.store_id
        );
        await tx.run(
          `INSERT INTO seller_ledger (store_id, payout_id, entry_type, amount, balance_after, note)
           VALUES (?, ?, 'payout_debit', ?, ?, ?)`,
          existingPayout.store_id,
          id,
          -amt,
          nextAvail,
          `Payout #${id} settled by ${req.user!.name}`
        );
      }
    });
    await logActivity(req.user!.id, req.user!.name, 'admin', 'PAYOUT_PROCESSED', 'payout', String(id), `Status set to ${status}`);
    res.json({ ok: true });
  }));

  router.post('/admin/delivery', requireAdminPermission('delivery'), asyncHandler(async (req, res) => {
    const {
      division,
      standardCharge = 100,
      expressCharge = 180,
      estimatedDays = '2-4 business days',
      freeThreshold = 5000,
      isEnabled = true,
      courierName = 'Steadfast Courier',
      courierPhone = '',
      cityAreaRules = '',
      returnPolicy = '',
    } = req.body as Record<string, unknown>;
    const cleanDiv = String(division || '').trim();
    if (!cleanDiv) {
      res.status(400).json({ error: 'Division or delivery zone name is required.' });
      return;
    }
    const dup = (await db.get('SELECT id FROM delivery_zones WHERE LOWER(division) = LOWER(?)', cleanDiv));
    if (dup) {
      res.status(409).json({ error: 'A delivery zone with that name already exists.' });
      return;
    }
    const r = (await db.run(`INSERT INTO delivery_zones (division, standard_charge, express_charge, estimated_days, free_threshold, is_enabled, courier_name, courier_phone, city_area_rules, return_policy)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, cleanDiv,
        Math.max(0, Math.round(Number(standardCharge) || 0)),
        Math.max(0, Math.round(Number(expressCharge) || 0)),
        String(estimatedDays || '2-4 business days').trim(),
        Math.max(0, Math.round(Number(freeThreshold) || 0)),
        isEnabled ? 1 : 0,
        String(courierName || 'Steadfast Courier').trim(),
        String(courierPhone || '').trim(),
        String(cityAreaRules || '').trim(),
        String(returnPolicy || '').trim()));
    await logActivity(req.user!.id, req.user!.name, 'admin', 'DELIVERY_ZONE_CREATED', 'delivery_zone', String(r.lastInsertRowid), cleanDiv);
    broadcastPublicEvent('settings:changed', { section: 'delivery' });
    res.status(201).json({ zone: (await db.get('SELECT * FROM delivery_zones WHERE id = ?', Number(r.lastInsertRowid))) });
  }));

  router.put('/admin/delivery/:id', requireAdminPermission('delivery'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid delivery zone ID.' });
      return;
    }
    const {
      division,
      standardCharge,
      expressCharge,
      estimatedDays,
      freeThreshold,
      isEnabled,
      courierName,
      courierPhone,
      cityAreaRules,
      returnPolicy,
    } = req.body as Record<string, unknown>;
    const std = Number(standardCharge);
    const exp = Number(expressCharge);
    const thr = Number(freeThreshold);
    const days = String(estimatedDays || '').trim();
    if (!Number.isFinite(std) || std < 0 || !Number.isFinite(exp) || exp < 0 || !Number.isFinite(thr) || thr < 0 || !days) {
      res.status(400).json({ error: 'Valid non-negative charges, threshold, and estimated days are required.' });
      return;
    }
    const upd = (await db.run(`UPDATE delivery_zones SET
          division = COALESCE(?, division),
          standard_charge = ?,
          express_charge = ?,
          estimated_days = ?,
          free_threshold = ?,
          is_enabled = COALESCE(?, is_enabled),
          courier_name = COALESCE(?, courier_name),
          courier_phone = COALESCE(?, courier_phone),
          city_area_rules = COALESCE(?, city_area_rules),
          return_policy = COALESCE(?, return_policy)
         WHERE id = ?`, division ? String(division).trim() : null,
        Math.round(std),
        Math.round(exp),
        days,
        Math.round(thr),
        isEnabled !== undefined ? (isEnabled ? 1 : 0) : null,
        courierName !== undefined ? String(courierName).trim() : null,
        courierPhone !== undefined ? String(courierPhone).trim() : null,
        cityAreaRules !== undefined ? String(cityAreaRules).trim() : null,
        returnPolicy !== undefined ? String(returnPolicy).trim() : null,
        id));
    if (upd.changes === 0) {
      res.status(404).json({ error: 'Delivery zone not found.' });
      return;
    }
    await logActivity(req.user!.id, req.user!.name, 'admin', 'DELIVERY_ZONE_UPDATED', 'delivery_zone', String(id), `std=${Math.round(std)}`);
    broadcastPublicEvent('settings:changed', { section: 'delivery' });
    res.json({ ok: true });
  }));

  router.delete('/admin/delivery/:id', requireAdminPermission('delivery'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid delivery zone ID.' });
      return;
    }
    (await db.run('DELETE FROM delivery_zones WHERE id = ?', id));
    await logActivity(req.user!.id, req.user!.name, 'admin', 'DELIVERY_ZONE_DELETED', 'delivery_zone', String(id), 'Deleted delivery zone');
    broadcastPublicEvent('settings:changed', { section: 'delivery' });
    res.json({ ok: true });
  }));

  router.post('/admin/coupons', requireAdminPermission('coupons'), asyncHandler(async (req, res) => {
    const { code, discountType, discountValue, minOrderAmount = 0, maxDiscount = 0, maxUses = 0, perUserLimit = 0, expiresAt = '' } = req.body as Record<string, unknown>;
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) {
      res.status(400).json({ error: 'Coupon code required.' });
      return;
    }
    const existing = (await db.get('SELECT id FROM coupons WHERE UPPER(code) = ?', cleanCode));
    if (existing) {
      res.status(409).json({ error: `Coupon "${cleanCode}" already exists.` });
      return;
    }
    const cleanExpiresAt = String(expiresAt || '').trim();
    if (cleanExpiresAt) {
      const parsedMs = /^\d{4}-\d{2}-\d{2}$/.test(cleanExpiresAt)
        ? Date.parse(`${cleanExpiresAt}T23:59:59.999Z`)
        : Date.parse(cleanExpiresAt);
      if (!Number.isFinite(parsedMs)) {
        res.status(400).json({ error: 'Invalid expiration date format (use YYYY-MM-DD).' });
        return;
      }
    }
    const normalizedType = discountType === 'fixed' ? 'fixed' : 'percent';
    const rawVal = Number.isFinite(Number(discountValue)) ? Math.round(Number(discountValue)) : 10;
    const boundedVal = normalizedType === 'percent' ? Math.min(95, Math.max(1, rawVal)) : Math.max(1, rawVal);
    const cleanMaxUses = Math.max(0, Number.isFinite(Number(maxUses)) ? Math.floor(Number(maxUses)) : 0);
    const cleanPerUser = Math.max(0, Number.isFinite(Number(perUserLimit)) ? Math.floor(Number(perUserLimit)) : 0);
    const r = (await db.run('INSERT INTO coupons (code, discount_type, discount_value, min_order_amount, max_discount, max_uses, used_count, per_user_limit, is_active, expires_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1, ?)', cleanCode,
      normalizedType,
      boundedVal,
      Math.max(0, Number.isFinite(Number(minOrderAmount)) ? Math.round(Number(minOrderAmount)) : 0),
      Math.max(0, Number.isFinite(Number(maxDiscount)) ? Math.round(Number(maxDiscount)) : 0),
      cleanMaxUses,
      cleanPerUser,
      cleanExpiresAt));
    await logActivity(req.user!.id, req.user!.name, 'admin', 'COUPON_CREATED', 'coupon', String(r.lastInsertRowid), cleanCode);
    res.status(201).json({ ok: true });
  }));

  router.patch('/admin/coupons/:id', requireAdminPermission('coupons'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid coupon ID.' });
      return;
    }
    const upd = (await db.run('UPDATE coupons SET is_active = ? WHERE id = ?', req.body.isActive ? 1 : 0, id));
    if (upd.changes === 0) {
      res.status(404).json({ error: 'Coupon not found.' });
      return;
    }
    await logActivity(req.user!.id, req.user!.name, 'admin', 'COUPON_UPDATED', 'coupon', String(id), `active=${Boolean(req.body.isActive)}`);
    res.json({ ok: true });
  }));

  router.delete('/admin/coupons/:id', requireAdminPermission('coupons'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid coupon ID.' });
      return;
    }
    (await db.run('DELETE FROM coupons WHERE id = ?', id));
    await logActivity(req.user!.id, req.user!.name, 'admin', 'COUPON_DELETED', 'coupon', String(id), 'Deleted coupon');
    res.json({ ok: true });
  }));

  router.patch('/admin/reviews/:id', requireAdminPermission('reviews'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid review ID.' });
      return;
    }
    const nextStatus = String(req.body.status || '');
    if (!['approved', 'pending', 'hidden'].includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid review status.' });
      return;
    }
    const existing = (await db.get('SELECT product_id FROM reviews WHERE id = ?', id)) as { product_id: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Review not found.' });
      return;
    }
    (await db.run('UPDATE reviews SET status = ? WHERE id = ?', nextStatus, id));
    await recalculateProductRating(existing.product_id);
    await logActivity(req.user!.id, req.user!.name, 'admin', 'REVIEW_MODERATED', 'review', String(id), `status=${nextStatus}`);
    res.json({ ok: true });
  }));

  router.delete('/admin/reviews/:id', requireAdminPermission('reviews'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid review ID.' });
      return;
    }
    const existing = (await db.get('SELECT product_id FROM reviews WHERE id = ?', id)) as { product_id: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Review not found.' });
      return;
    }
    (await db.run('DELETE FROM reviews WHERE id = ?', id));
    await recalculateProductRating(existing.product_id);
    await logActivity(req.user!.id, req.user!.name, 'admin', 'REVIEW_DELETED', 'review', String(id), 'Deleted review');
    res.json({ ok: true });
  }));

  router.post('/admin/banners', requireAdminPermission('content'), asyncHandler(async (req, res) => {
    const { title, subtitle, badgeText = '', ctaLabel = 'Shop Now', ctaLink = 'catalog', imageUrl, themeVariant = 'navy' } =
      req.body as Record<string, string>;
    if (!title?.trim() || !imageUrl?.trim() || !isSafeAssetOrHttpUrl(imageUrl)) {
      res.status(400).json({ error: 'Valid banner title and image URL are required.' });
      return;
    }
    const r = (await db.run('INSERT INTO banners (title, subtitle, badge_text, cta_label, cta_link, image_url, theme_variant, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)', title.trim(), (subtitle || '').trim(), badgeText, ctaLabel, ctaLink, imageUrl.trim(), themeVariant));
    await logActivity(req.user!.id, req.user!.name, 'admin', 'BANNER_CREATED', 'banner', String(r.lastInsertRowid), title.trim());
    broadcastPublicEvent('banner:changed', { action: 'created' });
    res.status(201).json({ ok: true });
  }));

  router.patch('/admin/banners/:id', requireAdminPermission('content'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid banner ID.' });
      return;
    }
    const { isActive, title, subtitle } = req.body as { isActive?: boolean; title?: string; subtitle?: string };
    (await db.run('UPDATE banners SET is_active = COALESCE(?, is_active), title = COALESCE(?, title), subtitle = COALESCE(?, subtitle) WHERE id = ?', isActive !== undefined ? (isActive ? 1 : 0) : null, title || null, subtitle || null, id));
    await logActivity(req.user!.id, req.user!.name, 'admin', 'BANNER_UPDATED', 'banner', String(id), `active=${isActive ?? 'unchanged'}`);
    broadcastPublicEvent('banner:changed', { action: 'updated', bannerId: id });
    res.json({ ok: true });
  }));

  router.delete('/admin/banners/:id', requireAdminPermission('content'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid banner ID.' });
      return;
    }
    (await db.run('DELETE FROM banners WHERE id = ?', id));
    await logActivity(req.user!.id, req.user!.name, 'admin', 'BANNER_DELETED', 'banner', String(id), 'Deleted banner');
    broadcastPublicEvent('banner:changed', { action: 'deleted' });
    res.json({ ok: true });
  }));

  router.get('/admin/settings', requireAdmin, asyncHandler(async (_req, res) => {
    const paymentMethods = (await db.all('SELECT * FROM payment_methods ORDER BY sort_order ASC, id ASC'));
    const faqs = (await db.all('SELECT * FROM faqs ORDER BY sort_order ASC, id ASC'));
    const campaigns = (await db.all('SELECT * FROM campaigns ORDER BY id DESC'));
    const history = (await db.all('SELECT id, actor_id, actor_name, summary, created_at FROM settings_history ORDER BY id DESC LIMIT 30'));
    res.json({
      settings: await getAllSettingsMap(),
      paymentMethods,
      faqs,
      campaigns,
      history,
    });
  }));

  router.put('/admin/settings', requireAdminPermission('settings'), asyncHandler(async (req, res) => {
    const entries = req.body as Record<string, unknown>;
    const filteredEntries = Object.entries(entries).filter(([k]) => ALLOWED_SETTINGS_KEYS.has(k));
    if (filteredEntries.length === 0) {
      res.status(400).json({ error: 'No valid settings keys provided.' });
      return;
    }
    for (const [k, v] of filteredEntries) {
      if (
        (k === 'site_logo_url' || k === 'site_favicon_url' || k === 'seo_og_image_url' || k === 'facebook_page' || k === 'telegram_link') &&
        v &&
        !isSafeAssetOrHttpUrl(String(v).trim())
      ) {
        res.status(400).json({ error: `Invalid URL protocol for ${k}.` });
        return;
      }
      if (k === 'canonical_base_url' && String(v || '').trim()) {
        try {
          const parsedCanonical = new URL(String(v).trim());
          const host = parsedCanonical.hostname.toLowerCase();
          if (
            parsedCanonical.protocol !== 'https:' ||
            host === 'localhost' ||
            host === '127.0.0.1' ||
            host.endsWith('.local')
          ) {
            res.status(400).json({ error: 'Canonical base URL must be a valid public https:// origin.' });
            return;
          }
        } catch {
          res.status(400).json({ error: 'Canonical base URL must be a valid https:// URL.' });
          return;
        }
      }
      if (k === 'commission_calculation_mode' && !['per_order_item', 'net_after_discount'].includes(String(v))) {
        res.status(400).json({ error: 'Invalid commission calculation mode.' });
        return;
      }
      if (k === 'platform_commission_rate') {
        const rate = Number(v);
        if (!Number.isFinite(rate) || rate < 0.01 || rate > 0.5) {
          res.status(400).json({ error: 'Platform commission rate must be between 0.01 (1%) and 0.50 (50%).' });
          return;
        }
      }
      if (k === 'popular_categories_limit') {
        const lim = Number(v);
        if (!Number.isInteger(lim) || lim < 1 || lim > 10) {
          res.status(400).json({ error: 'Popular categories limit must be a whole number between 1 and 10.' });
          return;
        }
      }
    }

    await db.transaction(async (tx) => {
      for (const [k, v] of filteredEntries) {
        const serialized = typeof v === 'string' ? v : JSON.stringify(v);
        await tx.run(
          'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
          k,
          serialized
        );
        if (k === 'bkash_merchant_number') {
          await tx.run("UPDATE payment_methods SET merchant_account = ?, updated_at = datetime('now') WHERE code = 'bkash'", String(v || '').trim());
        }
      }
      const snapshot = await getAllSettingsMap(tx);
      const changedSummary = filteredEntries.map(([k]) => k).slice(0, 8).join(', ');
      await tx.run(
        'INSERT INTO settings_history (actor_id, actor_name, summary, snapshot_json) VALUES (?, ?, ?, ?)',
        req.user!.id,
        req.user!.name,
        `Updated: ${changedSummary}${filteredEntries.length > 8 ? ` (+${filteredEntries.length - 8} more)` : ''}`,
        JSON.stringify(snapshot)
      );
    });
    await logActivity(
      req.user!.id,
      req.user!.name,
      'admin',
      'SETTINGS_UPDATED',
      'site_settings',
      'global',
      filteredEntries.map(([k]) => k).join(', ')
    );
    invalidatePublicCache();
    broadcastPublicEvent('settings:changed', {});
    res.json({ ok: true, settings: await getAllSettingsMap() });
  }));

  router.post('/admin/settings/reset', requireAdminPermission('settings'), asyncHandler(async (req, res) => {
    const { keys } = (req.body || {}) as { keys?: string[] };
    const targetKeys =
      Array.isArray(keys) && keys.length > 0
        ? keys.filter((k) => ALLOWED_SETTINGS_KEYS.has(k))
        : Array.from(ALLOWED_SETTINGS_KEYS);

    if (targetKeys.length === 0) {
      res.status(400).json({ error: 'No valid settings keys specified to reset.' });
      return;
    }

    await db.transaction(async (tx) => {
      for (const k of targetKeys) {
        const defVal = DEFAULT_SITE_SETTINGS[k];
        const serialized = typeof defVal === 'string' ? defVal : JSON.stringify(defVal);
        await tx.run(
          'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
          k,
          serialized
        );
        if (k === 'bkash_merchant_number') {
          await tx.run("UPDATE payment_methods SET merchant_account = ?, updated_at = datetime('now') WHERE code = 'bkash'", '');
        }
      }
      const snapshot = await getAllSettingsMap(tx);
      await tx.run(
        'INSERT INTO settings_history (actor_id, actor_name, summary, snapshot_json) VALUES (?, ?, ?, ?)',
        req.user!.id,
        req.user!.name,
        targetKeys.length === ALLOWED_SETTINGS_KEYS.size
          ? 'Reset all settings to defaults'
          : `Reset ${targetKeys.slice(0, 5).join(', ')} to defaults`,
        JSON.stringify(snapshot)
      );
    });
    await logActivity(req.user!.id, req.user!.name, 'admin', 'SETTINGS_RESET', 'site_settings', 'global', targetKeys.join(', '));
    invalidatePublicCache();
    broadcastPublicEvent('settings:changed', {});
    res.json({ ok: true, settings: await getAllSettingsMap() });
  }));

  // Safe asset upload (logo / favicon / hero banner) saved via persistent storage adapter
  router.post('/admin/upload-asset', requireAdminPermission('content'), asyncHandler(async (req, res) => {
    const { dataUrl } = req.body as { filename?: string; dataUrl?: string };
    if (!dataUrl || typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'Image data is required.' });
      return;
    }
    const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|avif|x-icon|vnd\.microsoft\.icon);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Supported formats: PNG, JPG, WebP, AVIF, or ICO.' });
      return;
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.byteLength === 0 || buffer.byteLength > 2.5 * 1024 * 1024) {
      res.status(400).json({ error: 'Asset file size must be under 2.5 MB.' });
      return;
    }
    const detected = detectAssetFormat(buffer);
    if (!detected) {
      res.status(400).json({ error: 'Uploaded file does not match a valid PNG, JPG, WebP, AVIF, or ICO header.' });
      return;
    }
    const dimCheck = validateImageDimensionsLimit(buffer, detected.ext);
    if (!dimCheck.ok) {
      res.status(400).json({ error: dimCheck.error });
      return;
    }
    const fileName = `nexora-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${detected.ext}`;
    const url = await saveUploadedFile({
      folder: 'assets',
      fileName,
      buffer,
      mimeType: detected.mime,
    });
    await logActivity(req.user!.id, req.user!.name, 'admin', 'ASSET_UPLOADED', 'asset', fileName, url);
    res.status(201).json({ url });
  }));

  // Admin Payment Methods CRUD + Database Backup/Restore
  router.put('/admin/payment-methods/:id', requireAdminPermission('payments'), asyncHandler(async (req, res) => {
    const param = String(req.params.id || '').trim();
    const numericId = param !== '' ? Number(param) : NaN;
    const {
      displayName,
      paymentType,
      isEnabled,
      sortOrder,
      merchantAccount,
      accountType,
      instructions,
      verificationRules,
      bankDetails,
    } = req.body as Record<string, unknown>;
    const existing = (Number.isFinite(numericId)
      ? (await db.get('SELECT * FROM payment_methods WHERE id = ?', numericId))
      : (await db.get('SELECT * FROM payment_methods WHERE code = ?', param))) as
      | { id: number; code: string; payment_type: string; is_enabled: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Payment method not found.' });
      return;
    }
    if (paymentType !== undefined && !['cod', 'manual'].includes(String(paymentType))) {
      res.status(400).json({ error: 'Invalid payment type. Only cod and manual are supported.' });
      return;
    }
    const nextType = paymentType !== undefined ? String(paymentType) : existing.payment_type;
    const nextEnabled = isEnabled !== undefined ? Boolean(isEnabled) : existing.is_enabled === 1;

    let serializedBankDetails: string | null = null;
    if (bankDetails !== undefined) {
      let parsedBank: Record<string, string> = {};
      if (typeof bankDetails === 'string' && bankDetails.trim()) {
        try {
          parsedBank = JSON.parse(bankDetails) as Record<string, string>;
        } catch {
          res.status(400).json({ error: 'Invalid bank details JSON format.' });
          return;
        }
      } else if (bankDetails && typeof bankDetails === 'object') {
        const b = bankDetails as Record<string, unknown>;
        parsedBank = {
          bankName: String(b.bankName || '').trim().slice(0, 120),
          branchName: String(b.branchName || '').trim().slice(0, 120),
          accountTitle: String(b.accountTitle || '').trim().slice(0, 120),
          accountNumber: String(b.accountNumber || '').trim().slice(0, 80),
          routingNumber: String(b.routingNumber || '').trim().slice(0, 40),
        };
      }
      if (/configure in admin|placeholder/i.test(JSON.stringify(parsedBank))) {
        res.status(400).json({ error: 'Please enter real bank account details instead of placeholder text.' });
        return;
      }
      serializedBankDetails = JSON.stringify(parsedBank);
    }

    if (merchantAccount !== undefined && /configure in admin|placeholder/i.test(String(merchantAccount))) {
      res.status(400).json({ error: 'Please enter a real receiving account number instead of placeholder text.' });
      return;
    }

    const effectiveMerchantAccount =
      merchantAccount !== undefined
        ? String(merchantAccount).trim()
        : serializedBankDetails
          ? (() => {
              try {
                const p = JSON.parse(serializedBankDetails) as { bankName?: string; accountNumber?: string };
                return [p.bankName, p.accountNumber].filter(Boolean).join(' · ') || null;
              } catch {
                return null;
              }
            })()
          : null;

    await db.transaction(async (tx) => {
      (await tx.run(`UPDATE payment_methods SET
          display_name = COALESCE(?, display_name),
          payment_type = COALESCE(?, payment_type),
          is_enabled = COALESCE(?, is_enabled),
          sort_order = COALESCE(?, sort_order),
          merchant_account = COALESCE(?, merchant_account),
          account_type = COALESCE(?, account_type),
          instructions = COALESCE(?, instructions),
          verification_rules = COALESCE(?, verification_rules),
          bank_details = COALESCE(?, bank_details),
          updated_at = datetime('now')
         WHERE id = ?`, displayName ? String(displayName).trim() : null,
        paymentType ? String(paymentType) : null,
        isEnabled !== undefined ? (isEnabled ? 1 : 0) : null,
        sortOrder !== undefined ? Math.max(1, Number(sortOrder) || 1) : null,
        effectiveMerchantAccount,
        accountType !== undefined ? String(accountType).trim() : null,
        instructions !== undefined ? String(instructions).trim() : null,
        verificationRules !== undefined ? String(verificationRules).trim() : null,
        serializedBankDetails,
        existing.id));

      if (existing.code === 'bkash' && merchantAccount !== undefined) {
        (await tx.run('INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', 'bkash_merchant_number',
          String(merchantAccount).trim()));
      }
    });
    await logActivity(req.user!.id, req.user!.name, 'admin', 'PAYMENT_METHOD_UPDATED', 'payment_method', existing.code, `type=${nextType}, enabled=${nextEnabled}`);
    broadcastPublicEvent('settings:changed', { section: 'payments' });
    res.json({ paymentMethod: (await db.get('SELECT * FROM payment_methods WHERE id = ?', existing.id)) });
  }));

  router.get('/admin/database/backup', requireAdminPermission('settings'), asyncHandler(async (req, res) => {
    const snapshot = await exportDatabaseBackupSnapshot();
    await logActivity(req.user!.id, req.user!.name, 'admin', 'DATABASE_BACKUP_EXPORTED', 'database', db.dialect, `Exported ${Object.keys(snapshot.tables).length} tables`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="nexora-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    res.status(200).send(JSON.stringify(snapshot, null, 2));
  }));

  router.post('/admin/database/restore', requireAdminPermission('settings'), asyncHandler(async (req, res) => {
    const { snapshot } = (req.body || {}) as { snapshot?: unknown };
    const result = await restoreDatabaseBackupSnapshot(snapshot ?? req.body);
    await logActivity(
      req.user!.id,
      req.user!.name,
      'admin',
      'DATABASE_BACKUP_RESTORED',
      'database',
      db.dialect,
      `Restored ${result.restoredRows} rows across ${result.restoredTables} tables`
    );
    broadcastPublicEvent('settings:changed', { section: 'database-restore' });
    res.json({ ok: true, ...result });
  }));

  // Admin FAQs CRUD
  router.post('/admin/faqs', requireAdminPermission('content'), asyncHandler(async (req, res) => {
    const { category = 'General', question, answer, sortOrder = 1, isActive = true } = req.body as Record<string, unknown>;
    if (!String(question || '').trim() || !String(answer || '').trim()) {
      res.status(400).json({ error: 'FAQ question and answer are required.' });
      return;
    }
    const r = (await db.run('INSERT INTO faqs (category, question, answer, sort_order, is_active) VALUES (?, ?, ?, ?, ?)', String(category || 'General').trim(), String(question).trim(), String(answer).trim(), Number(sortOrder) || 1, isActive ? 1 : 0));
    invalidateAiReadCache();
    await db.run('DELETE FROM ai_response_cache').catch(() => {});
    await logActivity(req.user!.id, req.user!.name, 'admin', 'FAQ_CREATED', 'faq', String(r.lastInsertRowid), String(question).trim().slice(0, 80));
    broadcastPublicEvent('settings:changed', { section: 'faqs' });
    res.status(201).json({ faq: (await db.get('SELECT * FROM faqs WHERE id = ?', Number(r.lastInsertRowid))) });
  }));

  router.put('/admin/faqs/:id', requireAdminPermission('content'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid FAQ ID.' });
      return;
    }
    const { category, question, answer, sortOrder, isActive } = req.body as Record<string, unknown>;
    const upd = (await db.run(`UPDATE faqs SET
          category = COALESCE(?, category),
          question = COALESCE(?, question),
          answer = COALESCE(?, answer),
          sort_order = COALESCE(?, sort_order),
          is_active = COALESCE(?, is_active)
         WHERE id = ?`, category ? String(category).trim() : null,
        question ? String(question).trim() : null,
        answer ? String(answer).trim() : null,
        sortOrder !== undefined ? Number(sortOrder) : null,
        isActive !== undefined ? (isActive ? 1 : 0) : null,
        id));
    if (upd.changes === 0) {
      res.status(404).json({ error: 'FAQ not found.' });
      return;
    }
    invalidateAiReadCache();
    await db.run('DELETE FROM ai_response_cache').catch(() => {});
    await logActivity(req.user!.id, req.user!.name, 'admin', 'FAQ_UPDATED', 'faq', String(id), 'Updated FAQ item');
    broadcastPublicEvent('settings:changed', { section: 'faqs' });
    res.json({ faq: (await db.get('SELECT * FROM faqs WHERE id = ?', id)) });
  }));

  router.delete('/admin/faqs/:id', requireAdminPermission('content'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid FAQ ID.' });
      return;
    }
    (await db.run('DELETE FROM faqs WHERE id = ?', id));
    invalidateAiReadCache();
    await db.run('DELETE FROM ai_response_cache').catch(() => {});
    await logActivity(req.user!.id, req.user!.name, 'admin', 'FAQ_DELETED', 'faq', String(id), 'Deleted FAQ item');
    broadcastPublicEvent('settings:changed', { section: 'faqs' });
    res.json({ ok: true });
  }));

  // Admin Support Tickets Management
  router.patch('/admin/support/tickets/:id', requireAdminPermission('support'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid ticket ID.' });
      return;
    }
    const { status, priority, adminReply, assignedAdminId, assignedAdminName, internalNote, aiPaused } = req.body as {
      status?: string;
      priority?: string;
      adminReply?: string;
      assignedAdminId?: number | null;
      assignedAdminName?: string;
      internalNote?: string;
      aiPaused?: boolean;
    };
    if (status !== undefined && !['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'].includes(status)) {
      res.status(400).json({ error: 'Invalid ticket status.' });
      return;
    }
    const existing = (await db.get('SELECT * FROM support_tickets WHERE id = ?', id)) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    const nextAdminId = assignedAdminId !== undefined ? (assignedAdminId ? Number(assignedAdminId) : null) : (existing.assigned_admin_id ?? null);
    const nextAdminName =
      assignedAdminName !== undefined
        ? String(assignedAdminName || '').trim().slice(0, 120)
        : assignedAdminId
          ? req.user!.name
          : String(existing.assigned_admin_name || '');
    const nextAiPaused = aiPaused !== undefined ? (aiPaused ? 1 : 0) : null;
    const nextPriority = priority !== undefined ? normalizeTicketPriority(priority) : null;

    await db.run(
      `UPDATE support_tickets SET
        status = COALESCE(?, status),
        priority = COALESCE(?, priority),
        admin_reply = COALESCE(?, admin_reply),
        assigned_admin_id = ?,
        assigned_admin_name = ?,
        internal_note = COALESCE(?, internal_note),
        ai_paused = COALESCE(?, ai_paused),
        replied_by = ?,
        updated_at = datetime('now')
       WHERE id = ?`,
      status ?? null,
      nextPriority,
      adminReply !== undefined ? String(adminReply).trim() : null,
      nextAdminId,
      nextAdminName,
      internalNote !== undefined ? String(internalNote).trim().slice(0, 2000) : null,
      nextAiPaused,
      req.user!.name,
      id
    );

    if (adminReply?.trim()) {
      await db.run(
        `INSERT INTO support_ticket_messages (ticket_id, sender_user_id, sender_name, sender_role, message)
         VALUES (?, ?, ?, 'admin', ?)`,
        id,
        req.user!.id,
        req.user!.name,
        adminReply.trim().slice(0, 4000)
      );
    }

    // Sync AI pause/resume state to linked AI conversation if present
    if (nextAiPaused !== null && existing.conversation_id) {
      await db.run(
        `UPDATE ai_conversations SET ai_paused = ?, assigned_agent_id = COALESCE(?, assigned_agent_id), updated_at = datetime('now') WHERE id = ?`,
        nextAiPaused,
        nextAdminId,
        existing.conversation_id
      );
    }

    if (existing.user_id && adminReply?.trim()) {
      const targetRole = String(existing.account_type || 'customer') === 'seller' ? 'seller' : 'customer';
      await db.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
        existing.user_id,
        targetRole,
        `Support Ticket ${String(existing.ticket_code || `#${id}`)} Reply`,
        `${req.user!.name} replied: ${adminReply.trim().slice(0, 120)}`
      );
    }
    await logActivity(req.user!.id, req.user!.name, 'admin', 'TICKET_UPDATED', 'support_ticket', String(id), `status=${status || existing.status}${nextAiPaused !== null ? `, aiPaused=${nextAiPaused}` : ''}`);
    res.json({ ticket: (await db.get('SELECT * FROM support_tickets WHERE id = ?', id)) });
  }));

  // Admin Campaigns CRUD
  router.post('/admin/campaigns', requireAdminPermission('content'), asyncHandler(async (req, res) => {
    const { title, subtitle = '', badgeText = '', discountLabel = '', targetFlag = 'flash', startAt = '', endAt = '', isActive = true, sortOrder = 1 } =
      req.body as Record<string, unknown>;
    if (!String(title || '').trim()) {
      res.status(400).json({ error: 'Campaign title is required.' });
      return;
    }
    const r = (await db.run(`INSERT INTO campaigns (title, subtitle, badge_text, discount_label, target_flag, start_at, end_at, is_active, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, String(title).trim(),
        String(subtitle || '').trim(),
        String(badgeText || '').trim(),
        String(discountLabel || '').trim(),
        String(targetFlag || 'flash').trim(),
        String(startAt || '').trim(),
        String(endAt || '').trim(),
        isActive ? 1 : 0,
        Number(sortOrder) || 1));
    await logActivity(req.user!.id, req.user!.name, 'admin', 'CAMPAIGN_CREATED', 'campaign', String(r.lastInsertRowid), String(title).trim());
    broadcastPublicEvent('settings:changed', { section: 'campaigns' });
    res.status(201).json({ campaign: (await db.get('SELECT * FROM campaigns WHERE id = ?', Number(r.lastInsertRowid))) });
  }));

  router.put('/admin/campaigns/:id', requireAdminPermission('content'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid campaign ID.' });
      return;
    }
    const { title, subtitle, badgeText, discountLabel, targetFlag, startAt, endAt, isActive, sortOrder } =
      req.body as Record<string, unknown>;
    const upd = (await db.run(`UPDATE campaigns SET
          title = COALESCE(?, title),
          subtitle = COALESCE(?, subtitle),
          badge_text = COALESCE(?, badge_text),
          discount_label = COALESCE(?, discount_label),
          target_flag = COALESCE(?, target_flag),
          start_at = COALESCE(?, start_at),
          end_at = COALESCE(?, end_at),
          is_active = COALESCE(?, is_active),
          sort_order = COALESCE(?, sort_order)
         WHERE id = ?`, title ? String(title).trim() : null,
        subtitle !== undefined ? String(subtitle).trim() : null,
        badgeText !== undefined ? String(badgeText).trim() : null,
        discountLabel !== undefined ? String(discountLabel).trim() : null,
        targetFlag !== undefined ? String(targetFlag).trim() : null,
        startAt !== undefined ? String(startAt).trim() : null,
        endAt !== undefined ? String(endAt).trim() : null,
        isActive !== undefined ? (isActive ? 1 : 0) : null,
        sortOrder !== undefined ? Number(sortOrder) : null,
        id));
    if (upd.changes === 0) {
      res.status(404).json({ error: 'Campaign not found.' });
      return;
    }
    await logActivity(req.user!.id, req.user!.name, 'admin', 'CAMPAIGN_UPDATED', 'campaign', String(id), String(title || 'Updated campaign'));
    broadcastPublicEvent('settings:changed', { section: 'campaigns' });
    res.json({ campaign: (await db.get('SELECT * FROM campaigns WHERE id = ?', id)) });
  }));

  router.delete('/admin/campaigns/:id', requireAdminPermission('content'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid campaign ID.' });
      return;
    }
    (await db.run('DELETE FROM campaigns WHERE id = ?', id));
    await logActivity(req.user!.id, req.user!.name, 'admin', 'CAMPAIGN_DELETED', 'campaign', String(id), 'Deleted campaign');
    broadcastPublicEvent('settings:changed', { section: 'campaigns' });
    res.json({ ok: true });
  }));

  // Admin Self-Service Account & Security Management
  router.get('/admin/security/me', requireAdmin, asyncHandler(async (req, res) => {
    const secRow = await db.get<{
      passcode_hash?: string;
      passcode_source?: string;
      passcode_updated_at?: string;
      password_updated_at?: string;
      failed_attempts?: number;
      last_login_at?: string;
      last_login_ip?: string;
    }>(
      'SELECT passcode_hash, passcode_source, passcode_updated_at, password_updated_at, failed_attempts, last_login_at, last_login_ip FROM admin_security WHERE user_id = ? LIMIT 1',
      req.user!.id
    );
    const hasEnvPass = Boolean(getAppConfig().adminPasscode);
    const passcodeConfigured = Boolean(secRow?.passcode_hash?.trim()) || hasEnvPass;
    res.json({
      user: req.user,
      security: {
        passcodeConfigured,
        passcodeSource: hasEnvPass ? 'env' : secRow?.passcode_hash?.trim() ? (secRow.passcode_source || 'rotated') : 'none',
        envOverrideActive: hasEnvPass,
        passcodeUpdatedAt: secRow?.passcode_updated_at || '',
        passwordUpdatedAt: secRow?.password_updated_at || '',
        failedAttempts: Number(secRow?.failed_attempts || 0),
        lastLoginAt: secRow?.last_login_at || '',
        lastLoginIp: secRow?.last_login_ip || '',
      },
    });
  }));

  router.put('/admin/security/profile', requireAdmin, asyncHandler(async (req, res) => {
    const { name, email, phone, division, district, currentPassword } = req.body as {
      name?: string;
      email?: string;
      phone?: string;
      division?: string;
      district?: string;
      currentPassword?: string;
    };
    const cleanName = String(name ?? req.user!.name).trim().slice(0, 120);
    const targetEmail = String(email ?? req.user!.email).trim().toLowerCase();
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Name must be at least 2 characters.' });
      return;
    }
    if (!EMAIL_REGEX.test(targetEmail) || targetEmail.length > 160) {
      res.status(400).json({ error: 'Please enter a valid Admin Email address.' });
      return;
    }
    const emailChanged = targetEmail !== req.user!.email.toLowerCase();
    if (emailChanged) {
      const pwRow = await db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', req.user!.id);
      if (!currentPassword || !pwRow || !verifyPassword(String(currentPassword), pwRow.password_hash)) {
        res.status(401).json({ error: 'Current password is required to change your Admin Email.' });
        return;
      }
      const existingEmail = await db.get('SELECT id FROM users WHERE LOWER(email) = ? AND id != ? LIMIT 1', targetEmail, req.user!.id);
      if (existingEmail) {
        res.status(409).json({ error: 'This email address is already linked to another account.' });
        return;
      }
    }
    const rawPhone = phone !== undefined ? String(phone || '').trim() : req.user!.phone;
    if (rawPhone && !isValidBangladeshPhone(rawPhone)) {
      res.status(400).json({ error: 'Please enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX).' });
      return;
    }
    const normalizedPhone = rawPhone ? normalizeBangladeshPhone(rawPhone) : '';
    const cleanDivision = String(division || req.user!.division || 'Dhaka').trim().slice(0, 60) || 'Dhaka';
    const cleanDistrict = String(district || req.user!.district || 'Dhaka').trim().slice(0, 60) || 'Dhaka';
    const nowTs = new Date().toISOString().slice(0, 19).replace('T', ' ');

    await db.transaction(async (tx) => {
      await tx.run(
        'UPDATE users SET name = ?, email = ?, phone = ?, division = ?, district = ? WHERE id = ?',
        cleanName,
        targetEmail,
        normalizedPhone,
        cleanDivision,
        cleanDistrict,
        req.user!.id
      );
      await tx.run(
        `INSERT INTO profiles (user_id, full_name, email, phone, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           full_name = excluded.full_name,
           email = excluded.email,
           phone = excluded.phone,
           updated_at = excluded.updated_at`,
        req.user!.id,
        cleanName,
        targetEmail,
        normalizedPhone,
        nowTs
      );
    });
    const updatedUser = (await loadUserById(req.user!.id))!;
    await logActivity(req.user!.id, updatedUser.name, 'admin', 'ADMIN_PROFILE_UPDATED', 'user', String(req.user!.id), targetEmail);
    res.json({ ok: true, user: updatedUser });
  }));

  router.put('/admin/security/password', requireAdmin, asyncHandler(async (req, res) => {
    const { currentPassword, newPassword, confirmPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
      confirmPassword?: string;
    };
    if (!currentPassword || !newPassword || newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'Current password and a new password (8-128 characters) are required.' });
      return;
    }
    if (confirmPassword !== undefined && newPassword !== String(confirmPassword)) {
      res.status(400).json({ error: 'New password and confirm password do not match.' });
      return;
    }
    const row = await db.get<{ password_hash: string; token_version?: number }>(
      'SELECT password_hash, token_version FROM users WHERE id = ?',
      req.user!.id
    );
    if (!row || !verifyPassword(String(currentPassword), row.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (currentPassword === newPassword) {
      res.status(400).json({ error: 'New password must be different from your current password.' });
      return;
    }
    const nextHash = hashPassword(newPassword);
    const nextTv = Number(row.token_version ?? 1) + 1;
    const nowIso = new Date().toISOString();
    await db.transaction(async (tx) => {
      await tx.run('UPDATE users SET password_hash = ?, token_version = ? WHERE id = ?', nextHash, nextTv, req.user!.id);
      await tx.run(
        `INSERT INTO admin_security (user_id, password_updated_at, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           password_updated_at = excluded.password_updated_at,
           updated_at = excluded.updated_at`,
        req.user!.id,
        nowIso,
        nowIso
      );
    });
    const adminHours = await getAdminSessionHours();
    const freshToken = await signToken(req.user!.id, 'admin', adminHours, nextTv);
    setSessionCookie(req, res, freshToken, adminHours);
    const user = (await loadUserById(req.user!.id))!;
    await logActivity(user.id, user.name, 'admin', 'ADMIN_PASSWORD_CHANGED', 'user', String(user.id), 'Administrator password updated and prior sessions revoked');
    res.json({ ok: true, token: freshToken, user, passwordUpdatedAt: nowIso });
  }));

  router.put('/admin/security/passcode', requireAdmin, asyncHandler(async (req, res) => {
    if (getAppConfig().adminPasscode) {
      res.status(409).json({
        error: 'Admin Passcode is currently managed by the ADMIN_PASSCODE server environment variable. Update ADMIN_PASSCODE in your hosting secrets to change it.',
      });
      return;
    }
    const { currentPassword, newPasscode, confirmPasscode } = req.body as {
      currentPassword?: string;
      newPasscode?: string;
      confirmPasscode?: string;
    };
    const cleanPasscode = String(newPasscode || '').trim();
    if (!currentPassword || cleanPasscode.length < 8 || cleanPasscode.length > 128) {
      res.status(400).json({ error: 'Current password and a new Admin Passcode (8-128 characters) are required.' });
      return;
    }
    if (confirmPasscode !== undefined && cleanPasscode !== String(confirmPasscode)) {
      res.status(400).json({ error: 'New Admin Passcode and confirmation do not match.' });
      return;
    }
    const row = await db.get<{ password_hash: string; token_version?: number }>(
      'SELECT password_hash, token_version FROM users WHERE id = ?',
      req.user!.id
    );
    if (!row || !verifyPassword(String(currentPassword), row.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    const passcodeHash = hashPassword(cleanPasscode);
    const nextTv = Number(row.token_version ?? 1) + 1;
    const nowIso = new Date().toISOString();
    await db.transaction(async (tx) => {
      await tx.run('UPDATE users SET token_version = ? WHERE id = ?', nextTv, req.user!.id);
      await tx.run(
        `INSERT INTO admin_security (user_id, passcode_hash, passcode_source, passcode_updated_at, updated_at)
         VALUES (?, ?, 'rotated', ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           passcode_hash = excluded.passcode_hash,
           passcode_source = 'rotated',
           passcode_updated_at = excluded.passcode_updated_at,
           updated_at = excluded.updated_at`,
        req.user!.id,
        passcodeHash,
        nowIso,
        nowIso
      );
    });
    invalidateAdminSetupCache();
    const adminHours = await getAdminSessionHours();
    const freshToken = await signToken(req.user!.id, 'admin', adminHours, nextTv);
    setSessionCookie(req, res, freshToken, adminHours);
    const user = (await loadUserById(req.user!.id))!;
    await logActivity(user.id, user.name, 'admin', 'ADMIN_PASSCODE_ROTATED', 'user', String(user.id), 'Administrator passcode rotated and prior sessions revoked');
    res.json({ ok: true, token: freshToken, user, passcodeUpdatedAt: nowIso });
  }));

  router.post('/admin/security/revoke-sessions', requireAdmin, asyncHandler(async (req, res) => {
    const row = await db.get<{ token_version?: number }>('SELECT token_version FROM users WHERE id = ?', req.user!.id);
    const nextTv = Number(row?.token_version ?? 1) + 1;
    await db.run('UPDATE users SET token_version = ? WHERE id = ?', nextTv, req.user!.id);
    const adminHours = await getAdminSessionHours();
    const freshToken = await signToken(req.user!.id, 'admin', adminHours, nextTv);
    setSessionCookie(req, res, freshToken, adminHours);
    const user = (await loadUserById(req.user!.id))!;
    await logActivity(user.id, user.name, 'admin', 'ADMIN_SESSIONS_REVOKED', 'user', String(user.id), 'Revoked all other administrator sessions');
    res.json({ ok: true, token: freshToken, user });
  }));

  // Admin Team & Role-Based Permissions Management
  router.post('/admin/admins', requireAdminPermission('admins'), asyncHandler(async (req, res) => {
    const { name, email, username = '', password, passcode = '', phone = '', adminLabel = 'Operations Admin', adminPermissions } = req.body as {
      name?: string;
      email?: string;
      username?: string;
      password?: string;
      passcode?: string;
      phone?: string;
      adminLabel?: string;
      adminPermissions?: string[];
    };
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanUsername = String(username || '').trim().toLowerCase();
    const cleanPasscode = String(passcode || '');
    if (!name?.trim() || !EMAIL_REGEX.test(cleanEmail) || !password || password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Valid name, email, and password (6-128 chars) are required.' });
      return;
    }
    if (cleanPasscode && (cleanPasscode.length < 8 || cleanPasscode.length > 128)) {
      res.status(400).json({ error: 'Admin Passcode must be 8-128 characters if specified.' });
      return;
    }
    if (cleanUsername && !/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
      res.status(400).json({ error: 'Username must be 3-32 characters (letters, numbers, dot, underscore, hyphen).' });
      return;
    }
    const existing = (await db.get('SELECT id FROM users WHERE LOWER(email) = ?', cleanEmail));
    if (existing) {
      res.status(409).json({ error: 'Email is already registered.' });
      return;
    }
    if (cleanUsername) {
      const existingUsername = await db.get('SELECT id FROM users WHERE LOWER(username) = ?', cleanUsername);
      if (existingUsername) {
        res.status(409).json({ error: 'Username is already taken.' });
        return;
      }
    }
    const cleanLabel = adminLabel.trim() || 'Operations Admin';
    const validPerms = Array.isArray(adminPermissions) && adminPermissions.length > 0
      ? adminPermissions.filter((p) => p === '*' || (ADMIN_PERMISSION_KEYS as readonly string[]).includes(p))
      : ADMIN_ROLE_PRESETS[cleanLabel] || ADMIN_ROLE_PRESETS['Operations Admin'];
    const finalPerms = validPerms.length > 0 ? validPerms : ['orders'];
    const permsJson = JSON.stringify(finalPerms);

    let initialPasscodeHash = cleanPasscode ? hashPassword(cleanPasscode) : '';
    let initialPasscodeSource: 'env' | 'rotated' = cleanPasscode ? 'rotated' : 'env';
    if (!initialPasscodeHash && !getAppConfig().adminPasscode) {
      const creatorSec = await db.get<{ passcode_hash?: string }>(
        'SELECT passcode_hash FROM admin_security WHERE user_id = ? LIMIT 1',
        req.user!.id
      );
      if (creatorSec?.passcode_hash) {
        initialPasscodeHash = creatorSec.passcode_hash;
        initialPasscodeSource = 'rotated';
      }
    }
    const nowIso = new Date().toISOString();

    const r = (await db.run(
      'INSERT INTO users (name, email, username, phone, password_hash, role, admin_label, admin_permissions, division, district) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      name.trim(),
      cleanEmail,
      cleanUsername,
      phone.trim(),
      hashPassword(password),
      'admin',
      cleanLabel,
      permsJson,
      'Dhaka',
      'Dhaka'
    ));
    const adminId = Number(r.lastInsertRowid);
    await db.run(
      'INSERT INTO profiles (user_id, full_name, email, phone) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO NOTHING',
      adminId,
      name.trim(),
      cleanEmail,
      phone.trim()
    );
    await db.run(
      `INSERT INTO admin_roles (user_id, role_name, permissions_json, is_active, assigned_by, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         role_name = excluded.role_name,
         permissions_json = excluded.permissions_json,
         is_active = 1,
         updated_at = excluded.updated_at`,
      adminId,
      cleanLabel,
      permsJson,
      req.user!.id,
      nowIso
    );
    await db.run(
      `INSERT INTO admin_security (user_id, passcode_hash, passcode_source, passcode_updated_at, password_updated_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO NOTHING`,
      adminId,
      initialPasscodeHash,
      initialPasscodeSource,
      initialPasscodeHash ? nowIso : '',
      nowIso,
      nowIso
    );
    invalidateAdminSetupCache();
    const created = (await db.get('SELECT id, name, email, username, phone, admin_label, admin_permissions, division, created_at FROM users WHERE id = ?', adminId)) as Record<string, unknown>;
    created.admin_permissions = finalPerms;
    await logActivity(req.user!.id, req.user!.name, 'admin', 'ADMIN_CREATED', 'user', String(adminId), `${cleanEmail} (${cleanLabel})`);
    res.status(201).json({ admin: created });
  }));

  router.patch('/admin/admins/:id', requireAdminPermission('admins'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid admin ID.' });
      return;
    }
    const { adminLabel, adminPermissions } = req.body as { adminLabel?: string; adminPermissions?: string[] };
    if (!adminLabel?.trim() && !Array.isArray(adminPermissions)) {
      res.status(400).json({ error: 'Role label or permissions array is required.' });
      return;
    }
    const existingAdmin = await db.get<{ id: number; admin_label: string; admin_permissions: string }>(
      "SELECT id, admin_label, admin_permissions FROM users WHERE id = ? AND role = 'admin'",
      id
    );
    if (!existingAdmin) {
      res.status(404).json({ error: 'Admin user not found.' });
      return;
    }
    const nextLabel = adminLabel?.trim() || existingAdmin.admin_label;
    const nextPerms = Array.isArray(adminPermissions)
      ? adminPermissions.filter((p) => p === '*' || (ADMIN_PERMISSION_KEYS as readonly string[]).includes(p))
      : adminLabel?.trim() && ADMIN_ROLE_PRESETS[adminLabel.trim()]
        ? ADMIN_ROLE_PRESETS[adminLabel.trim()]
        : parseAdminPermissions(existingAdmin.admin_permissions, nextLabel);

    if (id === req.user!.id && !nextPerms.includes('*') && !nextPerms.includes('admins')) {
      res.status(400).json({ error: 'You cannot revoke your own admin team permission.' });
      return;
    }

    const permsJson = JSON.stringify(nextPerms.length > 0 ? nextPerms : ['orders']);
    const nowIso = new Date().toISOString();
    await db.transaction(async (tx) => {
      await tx.run(
        "UPDATE users SET admin_label = ?, admin_permissions = ?, token_version = token_version + 1 WHERE id = ? AND role = 'admin'",
        nextLabel,
        permsJson,
        id
      );
      await tx.run(
        `INSERT INTO admin_roles (user_id, role_name, permissions_json, is_active, assigned_by, updated_at)
         VALUES (?, ?, ?, 1, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           role_name = excluded.role_name,
           permissions_json = excluded.permissions_json,
           updated_at = excluded.updated_at`,
        id,
        nextLabel,
        permsJson,
        req.user!.id,
        nowIso
      );
    });
    await logActivity(req.user!.id, req.user!.name, 'admin', 'ADMIN_ROLE_UPDATED', 'user', String(id), `${nextLabel} [${nextPerms.join(',')}]`);
    res.json({ ok: true });
  }));

  router.post('/admin/users/:id/reset-code', requireAdminPermission('customers'), asyncHandler(async (req, res) => {
    const userId = parsePositiveIntId(req.params.id);
    if (!userId) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const target = (await db.get("SELECT id, name, email, role FROM users WHERE id = ? AND role != 'admin'", userId)) as
      | { id: number; name: string; email: string; role: string }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Customer or seller account not found.' });
      return;
    }
    const resetCode = crypto.randomBytes(5).toString('hex').toUpperCase();
    const tokenHash = crypto.createHash('sha256').update(resetCode).digest('hex');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    await db.transaction(async (tx) => {
      await tx.run("UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at = ''", new Date().toISOString(), target.id);
      await tx.run(
        'INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)',
        target.id,
        tokenHash,
        expiresAt
      );
    });

    await logActivity(req.user!.id, req.user!.name, 'admin', 'RESET_CODE_ISSUED', 'user', String(target.id), target.email);
    res.status(201).json({
      resetCode,
      expiresAt,
      userName: target.name,
      email: target.email,
    });
  }));

  registerExtendedMarketplaceRoutes(router, {
    asyncHandler,
    parsePositiveIntId,
    slugify,
    stripPublicProductInternals,
    fetchEnrichedProductById,
    getOrderStoreIds,
    orderLimiter,
  });

  registerCourierAndAiRoutes(router, {
    asyncHandler,
    parsePositiveIntId,
    getOrderStoreIds,
    orderLimiter,
  });

  registerCentralProductManagerRoutes(router, {
    asyncHandler,
    parsePositiveIntId,
    fetchEnrichedProductById,
    invalidatePublicCache,
    aiAssistantLimiter,
    sanitizeProductImagesList,
    resolveAdminTargetStore,
    slugify,
  });

  registerFacebookSyncRoutes(router, {
    asyncHandler,
    parsePositiveIntId,
    invalidatePublicCache,
  });

  registerCommerceHubRoutes(router, {
    asyncHandler,
    parsePositiveIntId,
  });

  registerUpgradeRoutes(router, {
    asyncHandler,
    parsePositiveIntId,
    orderLimiter,
    aiAssistantLimiter,
  });

  // Public anonymized Core Web Vitals telemetry beacon (strictly no PII)
  router.post('/perf/vitals', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const recorded = recordWebVitals(body);
    res.status(recorded ? 202 : 200).json({ ok: true });
  });

  // Admin Performance Monitoring Dashboard snapshot (zero API keys or PII exposed)
  router.get('/admin/performance', requireAdmin, asyncHandler(async (_req, res) => {
    const snapshot = getPerformanceSnapshot();
    const cutoffExpr =
      db.dialect === 'postgres'
        ? `created_at >= NOW() - INTERVAL '1 day'`
        : `created_at >= datetime('now', '-1 day')`;
    const dbAiAgg = (await db.get<{
      turns24h: number;
      cacheHits24h: number;
      avgLatencyMs24h: number | null;
      avgTokens24h: number | null;
    }>(
      `SELECT
         COUNT(*) as turns24h,
         COALESCE(SUM(CASE WHEN cache_hit = 1 THEN 1 ELSE 0 END), 0) as cacheHits24h,
         AVG(latency_ms) as avgLatencyMs24h,
         AVG(CASE WHEN cache_hit = 0 THEN output_tokens ELSE NULL END) as avgTokens24h
       FROM ai_usage_logs
       WHERE ${cutoffExpr}`
    ).catch(() => null)) || null;

    res.json({
      ...snapshot,
      environment: {
        dbDialect: db.dialect,
        compression: 'gzip',
        nodeVersion: process.version,
      },
      aiHistorical24h: dbAiAgg
        ? {
            turns: Number(dbAiAgg.turns24h || 0),
            cacheHits: Number(dbAiAgg.cacheHits24h || 0),
            avgLatencyMs: Math.round(Number(dbAiAgg.avgLatencyMs24h || 0) * 10) / 10,
            avgTokens: Math.round(Number(dbAiAgg.avgTokens24h || 0)),
          }
        : null,
    });
  }));

  router.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (res.headersSent) return;
    if (err instanceof HttpError || err instanceof DatabaseNotConfiguredError || err instanceof StorageNotConfiguredError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    if (
      err instanceof Error &&
      'statusCode' in err &&
      typeof (err as { statusCode?: unknown }).statusCode === 'number' &&
      (err as { statusCode: number }).statusCode >= 400 &&
      (err as { statusCode: number }).statusCode < 600
    ) {
      res.status((err as { statusCode: number }).statusCode).json({ error: err.message });
      return;
    }
    if (err instanceof SyntaxError && 'status' in err && Number((err as { status?: unknown }).status) === 400) {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    if (err instanceof multer.MulterError) {
      const code = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      res.status(code).json({ error: err.message || 'Invalid file upload request.' });
      return;
    }
    const pgCode = err && typeof err === 'object' ? String((err as { code?: unknown }).code || '') : '';
    const errMsg = err instanceof Error ? err.message : String(err || '');
    if (
      pgCode === '28P01' ||
      pgCode === 'ENOTFOUND' ||
      pgCode === 'EAI_AGAIN' ||
      pgCode === 'ECONNREFUSED' ||
      pgCode === 'ETIMEDOUT' ||
      /password authentication failed|Tenant or user not found|Connection terminated unexpectedly/i.test(errMsg)
    ) {
      const safeMsg = sanitizeDatabaseErrorMessage(err);
      console.error('API database error:', safeMsg);
      res.status(503).json({ error: safeMsg });
      return;
    }
    console.error('API route error:', sanitizeDatabaseErrorMessage(err));
    res.status(500).json({ error: 'Internal server error. Please try again.' });
  });

  return router;
}
