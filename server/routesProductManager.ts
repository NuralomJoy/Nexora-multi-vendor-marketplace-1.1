import type express from 'express';
import { db } from './db.ts';
import { getAppConfig } from './env.ts';
import { logActivity, requireAdminPermission, requireAuth, requireSeller } from './auth.ts';
import { broadcastProductEvent } from './realtime.ts';
import { generateProductAssistantContent } from './productAssistant.ts';
import { getAllSettingsMap } from './settingsDefaults.ts';

export const PRODUCT_LIFECYCLE_STATUSES = [
  'draft',
  'pending',
  'pending_review',
  'approved',
  'rejected',
  'published',
  'archived',
] as const;

export type ProductLifecycleStatus = (typeof PRODUCT_LIFECYCLE_STATUSES)[number];

export interface CentralProductManagerRouteDeps {
  asyncHandler: (
    fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>
  ) => express.RequestHandler;
  parsePositiveIntId: (raw: unknown) => number | null;
  fetchEnrichedProductById: (productId: number) => Promise<Record<string, unknown> | undefined>;
  invalidatePublicCache: () => void;
  aiAssistantLimiter: express.RequestHandler;
  sanitizeProductImagesList: (
    images: unknown,
    fallbackImageUrl?: unknown
  ) => { ok: true; urls: string[] } | { ok: false; error: string };
  resolveAdminTargetStore: (
    requestedStoreId: unknown,
    adminUserId: number
  ) => Promise<{ id: number; owner_user_id: number }>;
  slugify: (input: string) => string;
}

export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const trimmedStart = raw.replace(/^[\s]+/, '');
  const neutralized = /^[=+\-@\t\r]/.test(trimmedStart) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function isValidHttpExternalUrl(raw: string): boolean {
  const clean = String(raw || '').trim();
  if (!clean || clean.length > 500) return false;
  try {
    const parsed = new URL(clean);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function getCanonicalSiteOrigin(req?: express.Request): string {
  const cfgUrl = String(getAppConfig().appUrl || '').trim().replace(/\/+$/, '');
  if (cfgUrl && /^https?:\/\//i.test(cfgUrl) && !/localhost|127\.0\.0\.1/i.test(cfgUrl)) {
    return cfgUrl;
  }
  if (req) {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (host && !/localhost|127\.0\.0\.1/i.test(host)) {
      return `${proto}://${host}`;
    }
  }
  return 'https://nexora-multi-vendor-marketplace-1-1.vercel.app';
}

export function buildCanonicalProductUrl(slug: string, req?: express.Request): string {
  const origin = getCanonicalSiteOrigin(req);
  return `${origin}/product/${encodeURIComponent(String(slug || '').trim())}`;
}

async function resolveFacebookPageUrl(): Promise<string> {
  const settings = await getAllSettingsMap();
  const primary = String(settings.facebook_page_url || '').trim();
  if (isValidHttpExternalUrl(primary)) return primary;
  const legacy = String(settings.facebook_page || '').trim();
  if (isValidHttpExternalUrl(legacy)) return legacy;
  return 'https://facebook.com/nexorabd';
}

function formatUtcNow(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

export function normalizeFacebookPostUrl(raw: unknown): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (!isValidHttpExternalUrl(clean)) return '';
  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase().replace(/^(m|mbasic|web|mobile|touch)\./, '');
    const normalizedHost = host === 'facebook.com' ? 'www.facebook.com' : host;
    const keepParams = new URLSearchParams();
    for (const k of ['story_fbid', 'fbid', 'id', 'v', 'p']) {
      const val = parsed.searchParams.get(k);
      if (val) keepParams.set(k, val);
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '') || '/';
    const qs = keepParams.toString();
    return `https://${normalizedHost}${cleanPath}${qs ? `?${qs}` : ''}`;
  } catch {
    return '';
  }
}

export function computeDiscountPercentFromPrices(
  sellingPrice: number,
  discountPrice: number | null | undefined,
  fallbackDiscountPercent?: number | null
): { ok: true; discountPercent: number; finalPrice: number } | { ok: false; error: string } {
  const sell = Math.max(1, Math.round(sellingPrice));
  if (discountPrice !== null && discountPrice !== undefined && Number.isFinite(discountPrice) && discountPrice > 0) {
    const disc = Math.round(discountPrice);
    if (disc >= sell) {
      return { ok: false, error: 'Discount price must be lower than the selling price (BDT).' };
    }
    const pct = Math.min(90, Math.max(1, Math.round(((sell - disc) / sell) * 100)));
    return { ok: true, discountPercent: pct, finalPrice: disc };
  }
  const pct =
    fallbackDiscountPercent !== null &&
    fallbackDiscountPercent !== undefined &&
    Number.isFinite(fallbackDiscountPercent)
      ? Math.min(90, Math.max(0, Math.round(fallbackDiscountPercent)))
      : 0;
  const finalPrice = pct > 0 ? Math.max(1, Math.round(sell * (1 - pct / 100))) : sell;
  return { ok: true, discountPercent: pct, finalPrice };
}

interface DuplicateMatch {
  id: number;
  name: string;
  status: string;
  selling_price: number;
  fb_post_url: string;
  fb_page_name: string;
  store_id: number;
  reason: 'post_url' | 'name_and_store' | 'name_and_brand_price';
}

async function findDuplicateProduct(params: {
  fbPostUrl?: string;
  name?: string;
  brand?: string;
  sellingPrice?: number;
  storeId?: number | null;
  excludeId?: number | null;
}): Promise<DuplicateMatch | null> {
  const normalizedUrl = normalizeFacebookPostUrl(params.fbPostUrl);
  const excludeClause = params.excludeId ? ' AND id != ?' : '';
  const excludeArg = params.excludeId ? [params.excludeId] : [];

  if (normalizedUrl) {
    const byUrl = await db.get<DuplicateMatch>(
      `SELECT id, name, status, selling_price, fb_post_url, fb_page_name, store_id
       FROM products
       WHERE status != 'archived' AND fb_post_url != '' AND LOWER(TRIM(fb_post_url)) = LOWER(?)${excludeClause}
       LIMIT 1`,
      normalizedUrl,
      ...excludeArg
    );
    if (byUrl) {
      return { ...byUrl, reason: 'post_url' };
    }
    // Also check raw URL variant in case older rows weren't normalized
    const rawTrimmed = String(params.fbPostUrl || '').trim();
    if (rawTrimmed && rawTrimmed.toLowerCase() !== normalizedUrl.toLowerCase()) {
      const byRaw = await db.get<DuplicateMatch>(
        `SELECT id, name, status, selling_price, fb_post_url, fb_page_name, store_id
         FROM products
         WHERE status != 'archived' AND LOWER(TRIM(fb_post_url)) = LOWER(?)${excludeClause}
         LIMIT 1`,
        rawTrimmed,
        ...excludeArg
      );
      if (byRaw) {
        return { ...byRaw, reason: 'post_url' };
      }
    }
  }

  const cleanName = String(params.name || '').trim().replace(/\s+/g, ' ');
  if (cleanName.length >= 3) {
    if (params.storeId) {
      const byStoreName = await db.get<DuplicateMatch>(
        `SELECT id, name, status, selling_price, fb_post_url, fb_page_name, store_id
         FROM products
         WHERE status != 'archived' AND store_id = ? AND LOWER(TRIM(name)) = LOWER(?)${excludeClause}
         LIMIT 1`,
        params.storeId,
        cleanName,
        ...excludeArg
      );
      if (byStoreName) {
        return { ...byStoreName, reason: 'name_and_store' };
      }
    }
    const cleanBrand = String(params.brand || '').trim();
    const sellPrice = Number(params.sellingPrice || 0);
    if (cleanBrand && sellPrice > 0) {
      const byInfo = await db.get<DuplicateMatch>(
        `SELECT id, name, status, selling_price, fb_post_url, fb_page_name, store_id
         FROM products
         WHERE status != 'archived'
           AND LOWER(TRIM(name)) = LOWER(?)
           AND LOWER(TRIM(brand)) = LOWER(?)
           AND selling_price = ?${excludeClause}
         LIMIT 1`,
        cleanName,
        cleanBrand,
        Math.round(sellPrice),
        ...excludeArg
      );
      if (byInfo) {
        return { ...byInfo, reason: 'name_and_brand_price' };
      }
    }
  }

  return null;
}

export function registerCentralProductManagerRoutes(
  router: express.Router,
  deps: CentralProductManagerRouteDeps
): void {
  const {
    asyncHandler,
    parsePositiveIntId,
    fetchEnrichedProductById,
    invalidatePublicCache,
    aiAssistantLimiter,
    sanitizeProductImagesList,
    resolveAdminTargetStore,
    slugify,
  } = deps;

  // ==================== AI PRODUCT ASSISTANT (ADMIN + SELLER) ====================
  router.post(
    '/ai/product-assistant',
    requireAuth,
    aiAssistantLimiter,
    asyncHandler(async (req, res) => {
      const user = req.user!;
      if (user.role !== 'seller' && user.role !== 'admin') {
        res.status(403).json({ error: 'Only sellers and administrators can use the AI Product Assistant.' });
        return;
      }
      if (user.role === 'admin') {
        const perms = Array.isArray(user.admin_permissions) ? user.admin_permissions : [];
        if (!perms.includes('*') && !perms.includes('products')) {
          res.status(403).json({ error: 'Missing products permission for AI Product Assistant.' });
          return;
        }
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const name = String(body.name || '').trim().slice(0, 140);
      if (!name) {
        res.status(400).json({ error: 'Product name is required to generate AI copy and captions.' });
        return;
      }

      let categoryName = String(body.categoryName || '').trim().slice(0, 100);
      const categoryId = parsePositiveIntId(body.categoryId);
      if (!categoryName && categoryId) {
        const cat = await db.get<{ name: string }>('SELECT name FROM categories WHERE id = ?', categoryId);
        if (cat?.name) categoryName = cat.name;
      }

      const rawPrice =
        body.priceBdt !== undefined && body.priceBdt !== null && body.priceBdt !== ''
          ? Number(body.priceBdt)
          : null;
      const priceBdt = rawPrice !== null && Number.isFinite(rawPrice) && rawPrice > 0 ? Math.round(rawPrice) : null;

      const rawDiscount =
        body.discountPercent !== undefined && body.discountPercent !== null && body.discountPercent !== ''
          ? Number(body.discountPercent)
          : 0;
      const discountPercent =
        Number.isFinite(rawDiscount) && rawDiscount >= 0 ? Math.min(90, Math.round(rawDiscount)) : 0;

      const rawStock =
        body.stockQty !== undefined && body.stockQty !== null && body.stockQty !== ''
          ? Number(body.stockQty)
          : null;
      const stockQty =
        rawStock !== null && Number.isFinite(rawStock) && rawStock >= 0 ? Math.floor(rawStock) : null;

      let slug = String(body.slug || '').trim();
      const prodId = parsePositiveIntId(body.productId);
      let storeName = String(body.storeName || '').trim();
      if (prodId) {
        const prodRow = await db.get<{ slug: string; store_id: number; name: string }>(
          'SELECT slug, store_id, name FROM products WHERE id = ?',
          prodId
        );
        if (prodRow) {
          if (user.role === 'seller' && user.storeId && Number(prodRow.store_id) !== Number(user.storeId)) {
            res.status(403).json({ error: 'Cannot run AI assistant for another store product.' });
            return;
          }
          if (!slug) slug = prodRow.slug;
        }
      }
      if (!storeName && user.role === 'seller' && user.storeId) {
        const storeRow = await db.get<{ name: string }>('SELECT name FROM stores WHERE id = ?', user.storeId);
        if (storeRow?.name) storeName = storeRow.name;
      }

      const productUrl = slug ? buildCanonicalProductUrl(slug, req) : '';

      const rawDiscountPrice =
        body.discountPriceBdt !== undefined && body.discountPriceBdt !== null && body.discountPriceBdt !== ''
          ? Number(body.discountPriceBdt)
          : null;
      const discountPriceBdt =
        rawDiscountPrice !== null && Number.isFinite(rawDiscountPrice) && rawDiscountPrice > 0
          ? Math.round(rawDiscountPrice)
          : null;

      const parsedVariants = Array.isArray(body.variants)
        ? body.variants.map((v) => String(v || '').trim().slice(0, 60)).filter(Boolean).slice(0, 20)
        : [];

      const output = await generateProductAssistantContent({
        name,
        brand: String(body.brand || '').trim(),
        categoryId,
        categoryName,
        priceBdt,
        discountPriceBdt,
        discountPercent,
        stockQty,
        condition: body.condition === 'refurbished' ? 'refurbished' : 'new',
        freeDelivery: Boolean(body.freeDelivery),
        notes: String(body.notes || '').trim(),
        productUrl,
        storeName,
        fbPageName: String(body.fbPageName || '').trim().slice(0, 120),
        variants: parsedVariants,
      });

      await logActivity(
        user.id,
        user.name,
        user.role,
        'AI_PRODUCT_ASSISTANT_GENERATED',
        'product',
        prodId ? String(prodId) : 'draft',
        `${name} (${output.modelUsed})`
      );

      res.json({ assistant: output });
    })
  );

  // ==================== SELLER PRODUCT SUBMISSION & ARCHIVE ====================
  router.post(
    '/seller/products/:id/submit',
    requireSeller,
    asyncHandler(async (req, res) => {
      const productId = parsePositiveIntId(req.params.id);
      if (!productId) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }
      const storeId = req.user!.storeId;
      const storeRow = storeId
        ? await db.get<{ status: string }>('SELECT status FROM stores WHERE id = ? AND owner_user_id = ?', storeId, req.user!.id)
        : undefined;
      if (!storeRow || storeRow.status !== 'active') {
        res.status(403).json({ error: 'Your store must be active to submit products for approval.' });
        return;
      }

      const existing = await db.get<{ id: number; name: string; status: string }>(
        'SELECT id, name, status FROM products WHERE id = ? AND store_id = ?',
        productId,
        storeId
      );
      if (!existing) {
        res.status(404).json({ error: 'Product not found in your store.' });
        return;
      }
      if (existing.status === 'approved' || existing.status === 'published') {
        res.status(409).json({ error: `Product is already ${existing.status}.` });
        return;
      }
      if (existing.status === 'archived') {
        res.status(409).json({ error: 'Restore archived product to draft before submitting for review.' });
        return;
      }

      const now = formatUtcNow();
      await db.run(
        "UPDATE products SET status = 'pending_review', rejection_reason = '', updated_at = ? WHERE id = ? AND store_id = ?",
        now,
        productId,
        storeId
      );

      await db.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
        'admin',
        'Seller Product Submitted for Review',
        `${existing.name} was submitted by ${req.user!.name} for admin review.`
      );
      await logActivity(
        req.user!.id,
        req.user!.name,
        'seller',
        'SELLER_PRODUCT_SUBMITTED',
        'product',
        String(productId),
        existing.name
      );

      const updated = await fetchEnrichedProductById(productId);
      if (updated) {
        broadcastProductEvent('product:updated', { product: updated }, { status: 'pending_review', storeId: storeId ?? undefined });
      }
      res.json({ product: updated });
    })
  );

  router.post(
    '/seller/products/:id/archive',
    requireSeller,
    asyncHandler(async (req, res) => {
      const productId = parsePositiveIntId(req.params.id);
      if (!productId) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }
      const storeId = req.user!.storeId;
      const storeRow = storeId
        ? await db.get<{ status: string }>('SELECT status FROM stores WHERE id = ? AND owner_user_id = ?', storeId, req.user!.id)
        : undefined;
      if (!storeRow || storeRow.status !== 'active') {
        res.status(403).json({ error: 'Active store ownership verification failed.' });
        return;
      }
      const existing = await db.get<{ id: number; name: string }>(
        'SELECT id, name FROM products WHERE id = ? AND store_id = ?',
        productId,
        storeId
      );
      if (!existing) {
        res.status(404).json({ error: 'Product not found in your store.' });
        return;
      }

      const now = formatUtcNow();
      await db.run(
        "UPDATE products SET status = 'archived', archived_at = ?, updated_at = ? WHERE id = ? AND store_id = ?",
        now,
        now,
        productId,
        storeId
      );
      invalidatePublicCache();
      await logActivity(req.user!.id, req.user!.name, 'seller', 'SELLER_PRODUCT_ARCHIVED', 'product', String(productId), existing.name);
      const updated = await fetchEnrichedProductById(productId);
      if (updated) {
        broadcastProductEvent('product:updated', { product: updated }, { status: 'archived', storeId: storeId ?? undefined });
      }
      res.json({ product: updated });
    })
  );

  router.post(
    '/seller/products/:id/draft',
    requireSeller,
    asyncHandler(async (req, res) => {
      const productId = parsePositiveIntId(req.params.id);
      if (!productId) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }
      const storeId = req.user!.storeId;
      const storeRow = storeId
        ? await db.get<{ status: string }>('SELECT status FROM stores WHERE id = ? AND owner_user_id = ?', storeId, req.user!.id)
        : undefined;
      if (!storeRow || storeRow.status !== 'active') {
        res.status(403).json({ error: 'Active store ownership verification failed.' });
        return;
      }
      const existing = await db.get<{ id: number; name: string }>(
        'SELECT id, name FROM products WHERE id = ? AND store_id = ?',
        productId,
        storeId
      );
      if (!existing) {
        res.status(404).json({ error: 'Product not found in your store.' });
        return;
      }
      const now = formatUtcNow();
      await db.run(
        "UPDATE products SET status = 'draft', archived_at = '', updated_at = ? WHERE id = ? AND store_id = ?",
        now,
        productId,
        storeId
      );
      invalidatePublicCache();
      await logActivity(req.user!.id, req.user!.name, 'seller', 'SELLER_PRODUCT_MOVED_TO_DRAFT', 'product', String(productId), existing.name);
      const updated = await fetchEnrichedProductById(productId);
      if (updated) {
        broadcastProductEvent('product:updated', { product: updated }, { status: 'draft', storeId: storeId ?? undefined });
      }
      res.json({ product: updated });
    })
  );

  // ==================== ADMIN CENTRAL PRODUCT MANAGER WORKFLOWS ====================
  router.get(
    '/admin/products/export',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const format = String(req.query.format || 'csv').toLowerCase() === 'json' ? 'json' : 'csv';
      const status = String(req.query.status || '').trim();
      const categoryId = parsePositiveIntId(req.query.categoryId);
      const storeId = parsePositiveIntId(req.query.storeId);
      const q = String(req.query.q || '').trim();

      const where: string[] = [];
      const params: unknown[] = [];
      if (status && PRODUCT_LIFECYCLE_STATUSES.includes(status as ProductLifecycleStatus)) {
        if (status === 'pending_review') {
          where.push("p.status IN ('pending_review', 'pending')");
        } else {
          where.push('p.status = ?');
          params.push(status);
        }
      }
      if (categoryId) {
        where.push('p.category_id = ?');
        params.push(categoryId);
      }
      if (storeId) {
        where.push('p.store_id = ?');
        params.push(storeId);
      }
      if (q) {
        const escaped = q.replace(/[\\%_]/g, '\\$&');
        const like = `%${escaped}%`;
        where.push("(p.name LIKE ? ESCAPE '\\' OR p.brand LIKE ? ESCAPE '\\' OR p.slug LIKE ? ESCAPE '\\')");
        params.push(like, like, like);
      }

      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const rows = (await db.all(
        `SELECT p.id, p.name, p.slug, p.brand, c.name as category_name, s.name as store_name,
                p.status, p.reference_price, p.selling_price, p.discount_percent, p.stock_qty,
                p.condition, p.free_delivery, p.seo_title, p.seo_description,
                p.fb_post_count, p.fb_posted_at, p.fb_post_url, p.rejection_reason,
                p.created_at, p.updated_at
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         ${whereSql}
         ORDER BY p.id DESC
         LIMIT 2000`,
        ...params
      )) as Array<Record<string, unknown>>;

      await logActivity(req.user!.id, req.user!.name, 'admin', 'PRODUCT_DATA_EXPORTED', 'product', format, `${rows.length} rows`);

      if (format === 'json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="nexora-products-${new Date().toISOString().slice(0, 10)}.json"`);
        res.send(JSON.stringify({ exportedAt: new Date().toISOString(), count: rows.length, products: rows }, null, 2));
        return;
      }

      const headers = [
        'id',
        'name',
        'slug',
        'brand',
        'category_name',
        'store_name',
        'status',
        'reference_price',
        'selling_price',
        'discount_percent',
        'stock_qty',
        'condition',
        'free_delivery',
        'seo_title',
        'seo_description',
        'fb_post_count',
        'fb_posted_at',
        'fb_post_url',
        'rejection_reason',
        'created_at',
        'updated_at',
      ];
      const csvLines = [
        headers.map((h) => escapeCsvCell(h)).join(','),
        ...rows.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(',')),
      ];

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="nexora-products-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.send(csvLines.join('\n'));
    })
  );

  router.post(
    '/admin/products/:id/approve',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }
      const existing = await db.get<{ id: number; name: string; seller_id: number; status: string }>(
        'SELECT id, name, seller_id, status FROM products WHERE id = ?',
        id
      );
      if (!existing) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      const { publishNow = false, verificationStatus } = (req.body || {}) as {
        publishNow?: boolean;
        verificationStatus?: string;
      };
      const nextStatus = publishNow ? 'published' : 'approved';
      const now = formatUtcNow();
      const nextVerif =
        verificationStatus === 'verified_reference' || verificationStatus === 'awaiting_verification'
          ? verificationStatus
          : null;

      await db.run(
        `UPDATE products
         SET status = ?,
             rejection_reason = '',
             reviewed_by = ?,
             reviewed_at = ?,
             published_at = CASE WHEN ? = 'published' THEN ? ELSE published_at END,
             archived_at = '',
             verification_status = COALESCE(?, verification_status),
             updated_at = ?
         WHERE id = ?`,
        nextStatus,
        req.user!.name,
        now,
        nextStatus,
        now,
        nextVerif,
        now,
        id
      );

      await db.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
        existing.seller_id,
        'seller',
        nextStatus === 'published' ? 'Product Approved & Published Live' : 'Product Approved by Admin',
        `Your product "${existing.name}" has been ${nextStatus === 'published' ? 'approved and published live on NEXORA' : 'approved by Admin'}.`
      );

      invalidatePublicCache();
      await logActivity(req.user!.id, req.user!.name, 'admin', 'PRODUCT_APPROVED', 'product', String(id), `${existing.name} -> ${nextStatus}`);
      const updated = await fetchEnrichedProductById(id);
      if (updated) {
        broadcastProductEvent('product:updated', { product: updated }, { status: nextStatus });
      }
      res.json({ product: updated });
    })
  );

  router.post(
    '/admin/products/:id/reject',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }
      const existing = await db.get<{ id: number; name: string; seller_id: number }>(
        'SELECT id, name, seller_id FROM products WHERE id = ?',
        id
      );
      if (!existing) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      const cleanReason = String((req.body as { reason?: string })?.reason || '').trim().slice(0, 500);
      if (cleanReason.length < 3) {
        res.status(400).json({ error: 'A clear rejection reason (at least 3 characters) is required for the seller.' });
        return;
      }

      const now = formatUtcNow();
      await db.run(
        `UPDATE products
         SET status = 'rejected',
             rejection_reason = ?,
             reviewed_by = ?,
             reviewed_at = ?,
             updated_at = ?
         WHERE id = ?`,
        cleanReason,
        req.user!.name,
        now,
        now,
        id
      );

      await db.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
        existing.seller_id,
        'seller',
        'Product Rejected — Action Required',
        `Your product "${existing.name}" was rejected. Reason: ${cleanReason}. Edit and resubmit from your Seller Dashboard.`
      );

      invalidatePublicCache();
      await logActivity(req.user!.id, req.user!.name, 'admin', 'PRODUCT_REJECTED', 'product', String(id), `${existing.name}: ${cleanReason}`);
      const updated = await fetchEnrichedProductById(id);
      if (updated) {
        broadcastProductEvent('product:updated', { product: updated }, { status: 'rejected' });
      }
      res.json({ product: updated });
    })
  );

  router.post(
    '/admin/products/:id/publish',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }
      const existing = await db.get<{ id: number; name: string; seller_id: number }>(
        'SELECT id, name, seller_id FROM products WHERE id = ?',
        id
      );
      if (!existing) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      const now = formatUtcNow();
      await db.run(
        `UPDATE products
         SET status = 'published',
             rejection_reason = '',
             reviewed_by = ?,
             reviewed_at = ?,
             published_at = ?,
             archived_at = '',
             updated_at = ?
         WHERE id = ?`,
        req.user!.name,
        now,
        now,
        now,
        id
      );

      await db.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
        existing.seller_id,
        'seller',
        'Product Published Live',
        `Your product "${existing.name}" is now live on NEXORA Storefront.`
      );

      invalidatePublicCache();
      await logActivity(req.user!.id, req.user!.name, 'admin', 'PRODUCT_PUBLISHED', 'product', String(id), existing.name);
      const updated = await fetchEnrichedProductById(id);
      if (updated) {
        broadcastProductEvent('product:updated', { product: updated }, { status: 'published' });
      }
      res.json({ product: updated });
    })
  );

  router.post(
    '/admin/products/:id/archive',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }
      const existing = await db.get<{ id: number; name: string }>('SELECT id, name FROM products WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      const now = formatUtcNow();
      await db.run(
        "UPDATE products SET status = 'archived', archived_at = ?, updated_at = ? WHERE id = ?",
        now,
        now,
        id
      );

      invalidatePublicCache();
      await logActivity(req.user!.id, req.user!.name, 'admin', 'PRODUCT_ARCHIVED', 'product', String(id), existing.name);
      const updated = await fetchEnrichedProductById(id);
      if (updated) {
        broadcastProductEvent('product:updated', { product: updated }, { status: 'archived' });
      }
      res.json({ product: updated });
    })
  );

  router.post(
    '/admin/products/:id/restore',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }
      const existing = await db.get<{ id: number; name: string }>('SELECT id, name FROM products WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      const requested = String((req.body as { targetStatus?: string })?.targetStatus || 'approved');
      const nextStatus = ['draft', 'approved', 'published'].includes(requested) ? requested : 'approved';
      const now = formatUtcNow();
      await db.run(
        `UPDATE products
         SET status = ?,
             archived_at = '',
             published_at = CASE WHEN ? = 'published' AND published_at = '' THEN ? ELSE published_at END,
             updated_at = ?
         WHERE id = ?`,
        nextStatus,
        nextStatus,
        now,
        now,
        id
      );

      invalidatePublicCache();
      await logActivity(req.user!.id, req.user!.name, 'admin', 'PRODUCT_RESTORED', 'product', String(id), `${existing.name} -> ${nextStatus}`);
      const updated = await fetchEnrichedProductById(id);
      if (updated) {
        broadcastProductEvent('product:updated', { product: updated }, { status: nextStatus });
      }
      res.json({ product: updated });
    })
  );

  // ==================== MANUAL FACEBOOK PUBLISHING CENTER ====================
  router.get(
    '/admin/facebook-publisher/overview',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const [facebookPageUrl, rawProducts, history] = await Promise.all([
        resolveFacebookPageUrl(),
        db.all<Record<string, unknown>>(
          `SELECT p.id, p.name, p.slug, p.brand, p.description, p.selling_price, p.reference_price,
                  p.discount_percent, p.stock_qty, p.condition, p.free_delivery, p.image_url, p.gallery_json,
                  p.status, p.fb_caption_en, p.fb_caption_bn, p.fb_posted_at, p.fb_post_url, p.fb_post_count,
                  c.name as category_name, s.name as store_name
           FROM products p
           JOIN categories c ON c.id = p.category_id
           JOIN stores s ON s.id = p.store_id
           WHERE p.status != 'archived'
           ORDER BY CASE WHEN p.status IN ('published', 'approved') THEN 0 ELSE 1 END, p.id DESC
           LIMIT 300`
        ),
        db.all<Record<string, unknown>>(
          `SELECT fmp.*, p.name as product_name, p.slug as product_slug, p.image_url as product_image_url,
                  p.selling_price as product_selling_price
           FROM facebook_manual_posts fmp
           JOIN products p ON p.id = fmp.product_id
           ORDER BY fmp.id DESC
           LIMIT 50`
        ),
      ]);

      const origin = getCanonicalSiteOrigin(req);
      const products: Array<Record<string, unknown>> = rawProducts.map((p) => ({
        ...p,
        product_url: buildCanonicalProductUrl(String(p.slug || ''), req),
      }));

      const liveProducts = products.filter((p) => p.status === 'approved' || p.status === 'published');
      const postedLive = liveProducts.filter((p) => Number(p.fb_post_count || 0) > 0 || Boolean(p.fb_posted_at));
      const stats = {
        liveReadyCount: liveProducts.length,
        postedLiveCount: postedLive.length,
        unpostedLiveCount: liveProducts.length - postedLive.length,
        totalPostsLogged: history.length,
      };

      res.json({
        facebookPageUrl,
        canonicalBaseUrl: origin,
        products,
        history,
        stats,
      });
    })
  );

  router.put(
    '/admin/facebook-publisher/settings',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const cleanUrl = String((req.body as { facebookPageUrl?: string })?.facebookPageUrl || '').trim();
      if (!isValidHttpExternalUrl(cleanUrl)) {
        res.status(400).json({ error: 'Valid Facebook Page URL starting with https:// or http:// is required.' });
        return;
      }

      await db.transaction(async (tx) => {
        for (const key of ['facebook_page_url', 'facebook_page']) {
          await tx.run(
            'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
            key,
            JSON.stringify(cleanUrl)
          );
        }
      });

      invalidatePublicCache();
      await logActivity(req.user!.id, req.user!.name, 'admin', 'FB_PUBLISHER_PAGE_URL_UPDATED', 'site_settings', 'facebook_page_url', cleanUrl);
      res.json({ facebookPageUrl: cleanUrl });
    })
  );

  router.post(
    '/admin/facebook-publisher/captions/:id',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }

      const prod = await db.get<{
        id: number;
        name: string;
        slug: string;
        brand: string;
        description: string;
        selling_price: number;
        discount_percent: number;
        stock_qty: number;
        condition: string;
        free_delivery: number;
        category_id: number;
        category_name: string;
        store_name: string;
      }>(
        `SELECT p.id, p.name, p.slug, p.brand, p.description, p.selling_price, p.discount_percent,
                p.stock_qty, p.condition, p.free_delivery, p.category_id, c.name as category_name, s.name as store_name
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         WHERE p.id = ?`,
        id
      );

      if (!prod) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      const body = (req.body || {}) as { generate?: boolean; captionEn?: string; captionBn?: string; notes?: string };
      const productUrl = buildCanonicalProductUrl(prod.slug, req);
      const now = formatUtcNow();

      let captionEn = typeof body.captionEn === 'string' ? body.captionEn.trim().slice(0, 3000) : '';
      let captionBn = typeof body.captionBn === 'string' ? body.captionBn.trim().slice(0, 3000) : '';
      let modelUsed = 'manual-edit';
      let usedFallback = false;

      if (body.generate || (!captionEn && !captionBn)) {
        const effPrice = Math.max(1, Math.round(prod.selling_price * (1 - (prod.discount_percent || 0) / 100)));
        const generated = await generateProductAssistantContent({
          name: prod.name,
          brand: prod.brand,
          categoryId: prod.category_id,
          categoryName: prod.category_name,
          priceBdt: effPrice,
          discountPercent: prod.discount_percent,
          stockQty: prod.stock_qty,
          condition: prod.condition,
          freeDelivery: Boolean(prod.free_delivery),
          notes: body.notes || prod.description,
          productUrl,
          storeName: prod.store_name,
        });
        captionEn = generated.captionEn;
        captionBn = generated.captionBn;
        modelUsed = generated.modelUsed;
        usedFallback = generated.usedFallback;
      }

      await db.run(
        `UPDATE products
         SET fb_caption_en = CASE WHEN ? != '' THEN ? ELSE fb_caption_en END,
             fb_caption_bn = CASE WHEN ? != '' THEN ? ELSE fb_caption_bn END,
             updated_at = ?
         WHERE id = ?`,
        captionEn,
        captionEn,
        captionBn,
        captionBn,
        now,
        id
      );

      await logActivity(req.user!.id, req.user!.name, 'admin', 'FB_CAPTIONS_SAVED', 'product', String(id), `${prod.name} (${modelUsed})`);
      const updated = await fetchEnrichedProductById(id);

      res.json({
        captionEn,
        captionBn,
        productUrl,
        modelUsed,
        usedFallback,
        product: updated,
      });
    })
  );

  router.post(
    '/admin/facebook-publisher/mark-posted/:id',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }

      const prod = await db.get<{
        id: number;
        name: string;
        slug: string;
        fb_caption_en: string;
        fb_caption_bn: string;
      }>('SELECT id, name, slug, fb_caption_en, fb_caption_bn FROM products WHERE id = ?', id);

      if (!prod) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      const body = (req.body || {}) as {
        fbPostUrl?: string;
        language?: string;
        captionText?: string;
        captionEn?: string;
        captionBn?: string;
        note?: string;
      };

      const cleanFbPostUrl = String(body.fbPostUrl || '').trim();
      if (cleanFbPostUrl && !isValidHttpExternalUrl(cleanFbPostUrl)) {
        res.status(400).json({ error: 'Facebook Post URL must start with https:// or http://.' });
        return;
      }

      const lang = body.language === 'bn' || body.language === 'both' ? body.language : 'en';
      const productUrl = buildCanonicalProductUrl(prod.slug, req);
      const cleanCaption = String(
        body.captionText || (lang === 'bn' ? body.captionBn || prod.fb_caption_bn : body.captionEn || prod.fb_caption_en) || ''
      )
        .trim()
        .slice(0, 3000);
      const cleanNote = String(body.note || '').trim().slice(0, 300);
      const now = formatUtcNow();

      let historyId = 0;
      await db.transaction(async (tx) => {
        await tx.run(
          `UPDATE products
           SET fb_posted_at = ?,
               fb_post_url = CASE WHEN ? != '' THEN ? ELSE fb_post_url END,
               fb_post_count = COALESCE(fb_post_count, 0) + 1,
               fb_caption_en = CASE WHEN ? != '' THEN ? ELSE fb_caption_en END,
               fb_caption_bn = CASE WHEN ? != '' THEN ? ELSE fb_caption_bn END,
               updated_at = ?
           WHERE id = ?`,
          now,
          cleanFbPostUrl,
          cleanFbPostUrl,
          typeof body.captionEn === 'string' ? body.captionEn.trim().slice(0, 3000) : '',
          typeof body.captionEn === 'string' ? body.captionEn.trim().slice(0, 3000) : '',
          typeof body.captionBn === 'string' ? body.captionBn.trim().slice(0, 3000) : '',
          typeof body.captionBn === 'string' ? body.captionBn.trim().slice(0, 3000) : '',
          now,
          id
        );

        const ins = await tx.run(
          `INSERT INTO facebook_manual_posts (
            product_id, language, caption_text, product_url, fb_post_url, posted_by, note, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          lang,
          cleanCaption,
          productUrl,
          cleanFbPostUrl,
          req.user!.name,
          cleanNote,
          now
        );
        historyId = Number(ins.lastInsertRowid);
      });

      await logActivity(req.user!.id, req.user!.name, 'admin', 'FB_MANUAL_POST_RECORDED', 'product', String(id), `${prod.name} (${lang})`);

      const [updatedProduct, historyEntry] = await Promise.all([
        fetchEnrichedProductById(id),
        db.get(
          `SELECT fmp.*, p.name as product_name, p.slug as product_slug, p.image_url as product_image_url,
                  p.selling_price as product_selling_price
           FROM facebook_manual_posts fmp
           JOIN products p ON p.id = fmp.product_id
           WHERE fmp.id = ?`,
          historyId
        ),
      ]);

      if (updatedProduct) {
        broadcastProductEvent('product:updated', { product: updatedProduct }, { status: String(updatedProduct.status) });
      }

      res.status(201).json({
        product: updatedProduct,
        historyEntry,
        productUrl,
      });
    })
  );

  // ==================== MANUAL FACEBOOK PRODUCT IMPORT CENTER (ZERO BUDGET / NO META API) ====================
  router.get(
    '/admin/facebook-import/overview',
    requireAdminPermission('products'),
    asyncHandler(async (_req, res) => {
      const [products, categories, stores, settings] = await Promise.all([
        db.all<Record<string, unknown>>(
          `SELECT p.*, c.name as category_name, c.slug as category_slug,
                  s.name as store_name, s.slug as store_slug
           FROM products p
           JOIN categories c ON c.id = p.category_id
           JOIN stores s ON s.id = p.store_id
           WHERE p.status != 'archived'
             AND (
               COALESCE(p.fb_page_name, '') != ''
               OR COALESCE(p.fb_post_url, '') != ''
               OR COALESCE(p.source_reference, '') LIKE 'Facebook%'
             )
           ORDER BY p.id DESC
           LIMIT 250`
        ),
        db.all<Record<string, unknown>>(
          'SELECT id, name, slug FROM categories ORDER BY sort_order ASC, name ASC'
        ),
        db.all<Record<string, unknown>>(
          "SELECT id, name, slug, owner_user_id, status, verified FROM stores WHERE status != 'suspended' ORDER BY status = 'active' DESC, name ASC"
        ),
        getAllSettingsMap(),
      ]);

      const stats = {
        total: products.length,
        draft: 0,
        pending_review: 0,
        approved: 0,
        published: 0,
        rejected: 0,
      };
      const pageSet = new Set<string>();
      for (const p of products) {
        const st = String(p.status || '');
        if (st === 'draft') stats.draft++;
        else if (st === 'pending_review' || st === 'pending') stats.pending_review++;
        else if (st === 'approved') stats.approved++;
        else if (st === 'published') stats.published++;
        else if (st === 'rejected') stats.rejected++;
        const pg = String(p.fb_page_name || '').trim();
        if (pg) pageSet.add(pg);
      }

      res.json({
        products,
        categories,
        stores,
        pageNames: Array.from(pageSet).sort(),
        stats,
        permissions: {
          sellerProductUploadEnabled: settings.seller_product_upload_enabled !== false,
          productRequireAdminApproval: settings.product_require_admin_approval !== false,
        },
      });
    })
  );

  router.post(
    '/admin/facebook-import/check-duplicate',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const body = (req.body || {}) as Record<string, unknown>;
      const fbPostUrl = String(body.fbPostUrl || '').trim();
      const name = String(body.name || '').trim();
      const brand = String(body.brand || '').trim();
      const sellingPrice = Number(body.sellingPrice || 0);
      const storeId = parsePositiveIntId(body.storeId);
      const excludeId = parsePositiveIntId(body.excludeId);

      const urlValid = !fbPostUrl || isValidHttpExternalUrl(fbPostUrl);
      const duplicate = await findDuplicateProduct({
        fbPostUrl: urlValid ? fbPostUrl : '',
        name,
        brand,
        sellingPrice: Number.isFinite(sellingPrice) ? sellingPrice : 0,
        storeId,
        excludeId,
      });

      res.json({
        duplicate: Boolean(duplicate),
        match: duplicate,
        normalizedUrl: urlValid ? normalizeFacebookPostUrl(fbPostUrl) : '',
        urlValid,
      });
    })
  );

  router.post(
    '/admin/facebook-import/items',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const body = (req.body || {}) as Record<string, unknown>;
      const fbPageName = String(body.fbPageName || '').trim().slice(0, 120);
      const rawPostUrl = String(body.fbPostUrl || '').trim();
      if (rawPostUrl && !isValidHttpExternalUrl(rawPostUrl)) {
        res.status(400).json({ error: 'Facebook Post URL must be a valid https:// or http:// link.' });
        return;
      }
      const normalizedPostUrl = normalizeFacebookPostUrl(rawPostUrl);

      const name = String(body.name || '').trim().slice(0, 180);
      const brand = String(body.brand || 'Generic').trim().slice(0, 80) || 'Generic';
      const description = String(body.description || '').trim().slice(0, 5000);
      const categoryId = parsePositiveIntId(body.categoryId);
      const sellingPriceRaw = Number(body.sellingPrice);
      const discountPriceRaw =
        body.discountPrice !== undefined && body.discountPrice !== null && body.discountPrice !== ''
          ? Number(body.discountPrice)
          : null;
      const discountPercentRaw =
        body.discountPercent !== undefined && body.discountPercent !== null && body.discountPercent !== ''
          ? Number(body.discountPercent)
          : 0;
      const stockRaw = Number(body.stockQty ?? 0);
      const condition = body.condition === 'refurbished' ? 'refurbished' : 'new';
      const freeDelivery = body.freeDelivery ? 1 : 0;

      if (!name || name.length < 2) {
        res.status(400).json({ error: 'Product name is required (minimum 2 characters).' });
        return;
      }
      if (!categoryId) {
        res.status(400).json({ error: 'Please select a valid product category.' });
        return;
      }
      if (!Number.isFinite(sellingPriceRaw) || sellingPriceRaw <= 0) {
        res.status(400).json({ error: 'Valid selling price in BDT (greater than 0) is required.' });
        return;
      }
      if (!Number.isFinite(stockRaw) || stockRaw < 0) {
        res.status(400).json({ error: 'Stock quantity must be 0 or higher.' });
        return;
      }

      const sellingPrice = Math.max(1, Math.round(sellingPriceRaw));
      const discCalc = computeDiscountPercentFromPrices(sellingPrice, discountPriceRaw, discountPercentRaw);
      if (!discCalc.ok) {
        res.status(400).json({ error: discCalc.error });
        return;
      }

      const cat = await db.get<{ id: number; name: string }>('SELECT id, name FROM categories WHERE id = ?', categoryId);
      if (!cat) {
        res.status(400).json({ error: 'Selected category was not found.' });
        return;
      }

      const imgValidation = sanitizeProductImagesList(body.images, body.imageUrl);
      if (!imgValidation.ok) {
        res.status(400).json({ error: imgValidation.error });
        return;
      }

      const store = await resolveAdminTargetStore(body.storeId, req.user!.id);

      const dup = await findDuplicateProduct({
        fbPostUrl: normalizedPostUrl,
        name,
        brand,
        sellingPrice,
        storeId: store.id,
      });
      if (dup) {
        const reasonLabel =
          dup.reason === 'post_url'
            ? 'Facebook post URL'
            : dup.reason === 'name_and_store'
              ? 'product name in the same store'
              : 'product name, brand, and price';
        res.status(409).json({
          error: `Duplicate product detected (matching ${reasonLabel}: "${dup.name}", status: ${dup.status}). Edit the existing product instead.`,
          duplicate: dup,
        });
        return;
      }

      const rawVariants = Array.isArray(body.variants)
        ? body.variants
        : String(body.variants || '')
            .split(',')
            .map((v) => v.trim());
      const safeVariants = rawVariants
        .map((v) => String(v || '').trim().slice(0, 80))
        .filter(Boolean)
        .slice(0, 25);
      const finalVariants = safeVariants.length > 0 ? safeVariants : ['Standard'];

      // Manual Facebook imports ALWAYS save as Draft first (or pending_review if explicitly requested)
      const requestedStatus = String(body.status || 'draft').trim().toLowerCase();
      const targetStatus = requestedStatus === 'pending_review' ? 'pending_review' : 'draft';

      const cleanImages = imgValidation.urls;
      const mainImg = cleanImages[0] || '';
      const slug = `${slugify(name)}-${Date.now().toString(36)}`;
      const nowUtc = formatUtcNow();
      const safeDescription = description || `${name}${brand && brand !== 'Generic' ? ` by ${brand}` : ''}`;
      const seoTitle = String(body.seoTitle || '').trim().slice(0, 120);
      const seoDescription = String(body.seoDescription || '').trim().slice(0, 320);
      const fbCaptionEn = String(body.fbCaptionEn || '').trim().slice(0, 3000);
      const fbCaptionBn = String(body.fbCaptionBn || '').trim().slice(0, 3000);
      const sourceRef = fbPageName ? `Facebook Manual Import (${fbPageName})` : 'Facebook Manual Import';

      const ins = await db.run(
        `INSERT INTO products (
          seller_id, store_id, category_id, subcategory, name, slug, brand, description,
          specifications_json, reference_price, selling_price, discount_percent, free_delivery, condition,
          stock_qty, image_url, gallery_json, variants_json, status,
          seo_title, seo_description, fb_caption_en, fb_caption_bn,
          fb_post_url, fb_page_name, verification_status, source_reference, is_new_arrival, updated_at
        ) VALUES (?, ?, ?, '', ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified_reference', ?, 1, ?)`,
        store.owner_user_id,
        store.id,
        categoryId,
        name,
        slug,
        brand,
        safeDescription,
        sellingPrice,
        sellingPrice,
        discCalc.discountPercent,
        freeDelivery,
        condition,
        Math.floor(stockRaw),
        mainImg,
        JSON.stringify(cleanImages),
        JSON.stringify(finalVariants),
        targetStatus,
        seoTitle,
        seoDescription,
        fbCaptionEn,
        fbCaptionBn,
        normalizedPostUrl,
        fbPageName,
        sourceRef,
        nowUtc
      );

      await logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'FB_MANUAL_PRODUCT_IMPORTED',
        'product',
        String(ins.lastInsertRowid),
        `${name} [${fbPageName || 'Manual'}] -> ${targetStatus}`
      );

      const created = await fetchEnrichedProductById(Number(ins.lastInsertRowid));
      if (created) {
        broadcastProductEvent('product:created', { product: created }, { status: targetStatus, storeId: store.id });
      }
      res.status(201).json({ product: created, status: targetStatus });
    })
  );

  router.post(
    '/admin/facebook-import/bulk',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const body = (req.body || {}) as {
        defaultStoreId?: unknown;
        defaultPageName?: unknown;
        defaultCategoryId?: unknown;
        items?: Array<Record<string, unknown>>;
      };

      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Add at least one product row for bulk import.' });
        return;
      }
      if (rawItems.length > 50) {
        res.status(400).json({ error: 'Bulk import supports up to 50 products per batch.' });
        return;
      }

      const categories = await db.all<{ id: number; name: string; slug: string }>('SELECT id, name, slug FROM categories');
      const catById = new Map<number, string>();
      const catByName = new Map<string, number>();
      for (const c of categories) {
        catById.set(Number(c.id), c.name);
        catByName.set(c.name.toLowerCase().trim(), Number(c.id));
        catByName.set(c.slug.toLowerCase().trim(), Number(c.id));
      }

      const defaultCategoryId = parsePositiveIntId(body.defaultCategoryId) || (categories[0] ? Number(categories[0].id) : null);
      const defaultPageName = String(body.defaultPageName || '').trim().slice(0, 120);
      const defaultStore = await resolveAdminTargetStore(body.defaultStoreId, req.user!.id);
      const nowUtc = formatUtcNow();

      const createdProducts: Array<Record<string, unknown>> = [];
      const skippedDuplicates: Array<{ rowIndex: number; name: string; reason: string; existingId: number }> = [];
      const errors: Array<{ rowIndex: number; name: string; error: string }> = [];

      // Intra-batch deduplication
      const batchUrls = new Set<string>();
      const batchNames = new Set<string>();

      for (let i = 0; i < rawItems.length; i++) {
        const row = rawItems[i] || {};
        const name = String(row.name || '').trim().slice(0, 180);
        if (!name || name.length < 2) {
          errors.push({ rowIndex: i + 1, name: name || '(empty)', error: 'Product name is required.' });
          continue;
        }

        const sellingPriceRaw = Number(row.sellingPrice ?? row.price ?? 0);
        if (!Number.isFinite(sellingPriceRaw) || sellingPriceRaw <= 0) {
          errors.push({ rowIndex: i + 1, name, error: 'Valid selling price (> 0 BDT) is required.' });
          continue;
        }
        const sellingPrice = Math.max(1, Math.round(sellingPriceRaw));

        const discountPriceRaw =
          row.discountPrice !== undefined && row.discountPrice !== null && row.discountPrice !== ''
            ? Number(row.discountPrice)
            : null;
        const discCalc = computeDiscountPercentFromPrices(sellingPrice, discountPriceRaw, 0);
        if (!discCalc.ok) {
          errors.push({ rowIndex: i + 1, name, error: discCalc.error });
          continue;
        }

        const rawPostUrl = String(row.fbPostUrl || '').trim();
        if (rawPostUrl && !isValidHttpExternalUrl(rawPostUrl)) {
          errors.push({ rowIndex: i + 1, name, error: 'Invalid Facebook post URL (must start with https:// or http://).' });
          continue;
        }
        const normalizedPostUrl = normalizeFacebookPostUrl(rawPostUrl);

        let categoryId = parsePositiveIntId(row.categoryId);
        if (!categoryId && row.categoryName) {
          const matched = catByName.get(String(row.categoryName).toLowerCase().trim());
          if (matched) categoryId = matched;
        }
        if (!categoryId || !catById.has(categoryId)) {
          categoryId = defaultCategoryId;
        }
        if (!categoryId) {
          errors.push({ rowIndex: i + 1, name, error: 'Valid category is required.' });
          continue;
        }

        const rowStore = row.storeId ? await resolveAdminTargetStore(row.storeId, req.user!.id) : defaultStore;
        const brand = String(row.brand || 'Generic').trim().slice(0, 80) || 'Generic';
        const fbPageName = String(row.fbPageName || defaultPageName || '').trim().slice(0, 120);
        const stockRaw = Number(row.stockQty ?? row.stock ?? 0);
        const stockQty = Number.isFinite(stockRaw) && stockRaw >= 0 ? Math.floor(stockRaw) : 0;
        const condition = row.condition === 'refurbished' ? 'refurbished' : 'new';
        const description = String(row.description || '').trim().slice(0, 5000) || `${name} (${brand})`;
        const rawVariants = Array.isArray(row.variants)
          ? row.variants
          : String(row.variants || '')
              .split(',')
              .map((v) => v.trim());
        const variants = rawVariants.map((v) => String(v || '').trim().slice(0, 80)).filter(Boolean).slice(0, 25);
        const finalVariants = variants.length > 0 ? variants : ['Standard'];

        const imgValidation = sanitizeProductImagesList(row.images, row.imageUrl);
        if (!imgValidation.ok) {
          errors.push({ rowIndex: i + 1, name, error: imgValidation.error });
          continue;
        }

        // Check intra-batch duplicate
        if (normalizedPostUrl && batchUrls.has(normalizedPostUrl)) {
          skippedDuplicates.push({ rowIndex: i + 1, name, reason: 'Duplicate URL in this batch', existingId: 0 });
          continue;
        }
        const batchKey = `${rowStore.id}:${name.toLowerCase()}`;
        if (batchNames.has(batchKey)) {
          skippedDuplicates.push({ rowIndex: i + 1, name, reason: 'Duplicate product name in this batch', existingId: 0 });
          continue;
        }

        const dup = await findDuplicateProduct({
          fbPostUrl: normalizedPostUrl,
          name,
          brand,
          sellingPrice,
          storeId: rowStore.id,
        });
        if (dup) {
          skippedDuplicates.push({
            rowIndex: i + 1,
            name,
            reason: dup.reason === 'post_url' ? 'Matching Facebook post URL exists' : 'Matching product already exists',
            existingId: dup.id,
          });
          continue;
        }

        if (normalizedPostUrl) batchUrls.add(normalizedPostUrl);
        batchNames.add(batchKey);

        const slug = `${slugify(name)}-${Date.now().toString(36)}-${i}`;
        const sourceRef = fbPageName ? `Facebook Manual Import (${fbPageName})` : 'Facebook Manual Import';
        const cleanImages = imgValidation.urls;
        const mainImg = cleanImages[0] || '';

        const ins = await db.run(
          `INSERT INTO products (
            seller_id, store_id, category_id, subcategory, name, slug, brand, description,
            specifications_json, reference_price, selling_price, discount_percent, free_delivery, condition,
            stock_qty, image_url, gallery_json, variants_json, status,
            fb_post_url, fb_page_name, verification_status, source_reference, is_new_arrival, updated_at
          ) VALUES (?, ?, ?, '', ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, 'verified_reference', ?, 1, ?)`,
          rowStore.owner_user_id,
          rowStore.id,
          categoryId,
          name,
          slug,
          brand,
          description,
          sellingPrice,
          sellingPrice,
          discCalc.discountPercent,
          row.freeDelivery ? 1 : 0,
          condition,
          stockQty,
          mainImg,
          JSON.stringify(cleanImages),
          JSON.stringify(finalVariants),
          normalizedPostUrl,
          fbPageName,
          sourceRef,
          nowUtc
        );

        const created = await fetchEnrichedProductById(Number(ins.lastInsertRowid));
        if (created) {
          createdProducts.push(created);
          broadcastProductEvent('product:created', { product: created }, { status: 'draft', storeId: rowStore.id });
        }
      }

      if (createdProducts.length > 0) {
        await logActivity(
          req.user!.id,
          req.user!.name,
          'admin',
          'FB_MANUAL_BULK_IMPORTED',
          'product',
          String(createdProducts.length),
          `Imported ${createdProducts.length} drafts, skipped ${skippedDuplicates.length} duplicates, ${errors.length} errors`
        );
      }

      res.status(createdProducts.length > 0 ? 201 : 200).json({
        createdCount: createdProducts.length,
        skippedDuplicates,
        errors,
        createdProducts,
      });
    })
  );
}
