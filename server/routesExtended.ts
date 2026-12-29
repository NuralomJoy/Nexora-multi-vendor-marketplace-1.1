import crypto from 'crypto';
import express from 'express';
import multer from 'multer';
import { db, DatabaseNotConfiguredError, type DbExecutor } from './db.ts';
import {
  GUEST_COOKIE_NAME,
  getSessionSecret,
  hasAdminPermission,
  isSafeAssetOrHttpUrl,
  logActivity,
  parseCookies,
  requireAdminPermission,
  requireAuth,
  requireSeller,
  setGuestCookie,
} from './auth.ts';
import {
  awardOrderCompletionLoyalty,
  creditLoyaltyPoints,
  escapeCsvCell,
  parseCsvLine,
  recordOrderSellerLedgerCredit,
  recordOrderSellerLedgerRefundDebit,
  recordPaymentAuditLog,
} from './marketplaceHelpers.ts';
import {
  validateManualPaymentMethodConfigured,
} from './payments.ts';
import { broadcastOrderChange, broadcastProductEvent, broadcastPublicEvent } from './realtime.ts';
import { recalculateRanksForOrder } from './marketplaceUpgrades.ts';
import { getAllSettingsMap } from './settingsDefaults.ts';
import {
  readUploadedFile,
  sanitizeReceiptFilename,
  saveUploadedFile,
  StorageNotConfiguredError,
  validateImageDimensionsLimit,
  validateImageMagicBytes,
} from './storage.ts';

class ExtendedHttpError extends Error {
  public readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface ExtendedRouteDeps {
  asyncHandler: (fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>) => express.RequestHandler;
  parsePositiveIntId: (raw: unknown) => number | null;
  slugify: (input: string) => string;
  stripPublicProductInternals: <T extends Record<string, unknown>>(row: T) => T;
  fetchEnrichedProductById: (productId: number) => Promise<Record<string, unknown> | undefined>;
  getOrderStoreIds: (orderId: number) => Promise<number[]>;
  orderLimiter: express.RequestHandler;
}

function getCallbackBaseUrl(req: express.Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  return `${proto}://${host}`;
}

export function registerExtendedMarketplaceRoutes(router: express.Router, deps: ExtendedRouteDeps): void {
  const {
    asyncHandler,
    parsePositiveIntId,
    slugify,
    stripPublicProductInternals,
    fetchEnrichedProductById,
    getOrderStoreIds,
    orderLimiter,
  } = deps;

  // ==================== 1. PERSONALIZED RECOMMENDATIONS & CUSTOMER LOYALTY/NOTIFICATIONS ====================
  router.get('/recommendations', asyncHandler(async (req, res) => {
    const limit = Math.min(20, Math.max(4, Number(req.query.limit || 8)));
    const viewedSlugsRaw = String(req.query.viewedSlugs || '').trim();
    const viewedSlugs = viewedSlugsRaw
      ? viewedSlugsRaw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 12)
      : [];

    const preferredCategoryIds = new Set<number>();
    const preferredBrands = new Set<string>();
    const excludeProductIds = new Set<number>();

    if (req.user) {
      const [orderSignals, wishlistSignals] = await Promise.all([
        db.all<{ product_id: number; category_id: number; brand: string }>(
          `SELECT DISTINCT p.id as product_id, p.category_id, p.brand
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
           JOIN products p ON p.id = oi.product_id
           WHERE o.customer_id = ?
           ORDER BY o.id DESC LIMIT 20`,
          req.user.id
        ),
        db.all<{ product_id: number; category_id: number; brand: string }>(
          `SELECT p.id as product_id, p.category_id, p.brand
           FROM wishlists w
           JOIN products p ON p.id = w.product_id
           WHERE w.user_id = ?
           ORDER BY w.id DESC LIMIT 20`,
          req.user.id
        ),
      ]);
      for (const s of orderSignals) {
        preferredCategoryIds.add(Number(s.category_id));
        if (s.brand) preferredBrands.add(s.brand.toLowerCase());
        excludeProductIds.add(Number(s.product_id));
      }
      for (const s of wishlistSignals) {
        preferredCategoryIds.add(Number(s.category_id));
        if (s.brand) preferredBrands.add(s.brand.toLowerCase());
      }
    }

    if (viewedSlugs.length > 0) {
      const placeholders = viewedSlugs.map(() => '?').join(',');
      const viewedRows = await db.all<{ id: number; category_id: number; brand: string }>(
        `SELECT id, category_id, brand FROM products WHERE slug IN (${placeholders})`,
        ...viewedSlugs
      );
      for (const v of viewedRows) {
        preferredCategoryIds.add(Number(v.category_id));
        if (v.brand) preferredBrands.add(v.brand.toLowerCase());
      }
    }

    const candidates = (await db.all(
      `SELECT p.*, c.name as category_name, c.slug as category_slug,
              s.name as store_name, s.slug as store_slug, s.verified as store_verified,
              COALESCE((SELECT SUM(oi.quantity) FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.product_id = p.id AND o.order_status != 'cancelled' AND o.payment_status != 'refunded'), 0) as sold_count
       FROM products p
       JOIN categories c ON c.id = p.category_id
       JOIN stores s ON s.id = p.store_id
       WHERE p.status IN ('approved', 'published') AND c.is_visible = 1 AND s.status = 'active' AND p.stock_qty > 0
       ORDER BY p.is_best_seller DESC, p.rating_avg DESC, p.id DESC
       LIMIT 80`
    )) as Array<Record<string, unknown>>;

    const hasSignals = preferredCategoryIds.size > 0 || preferredBrands.size > 0;
    const scored = candidates.map((p) => {
      let score = Number(p.rating_avg || 0) * 8 + Math.min(20, Number(p.sold_count || 0));
      if (Number(p.is_featured || 0) === 1) score += 6;
      if (Number(p.is_trending || 0) === 1) score += 5;
      if (preferredCategoryIds.has(Number(p.category_id))) score += 45;
      if (preferredBrands.has(String(p.brand || '').toLowerCase())) score += 25;
      if (excludeProductIds.has(Number(p.id))) score -= 18;
      return { product: stripPublicProductInternals(p), score };
    });

    scored.sort((a, b) => b.score - a.score);
    const items = scored.slice(0, limit).map((x) => x.product);
    res.json({
      items,
      personalized: hasSignals,
      reason: hasSignals
        ? req.user
          ? 'Based on your orders, wishlist & recent browsing'
          : 'Based on your recently viewed items'
        : 'Popular verified marketplace picks',
    });
  }));

  router.get('/loyalty', requireAuth, asyncHandler(async (req, res) => {
    const [userRow, transactions, referrals, settings] = await Promise.all([
      db.get<{ loyalty_points: number; referral_code: string }>(
        'SELECT loyalty_points, referral_code FROM users WHERE id = ?',
        req.user!.id
      ),
      db.all(
        'SELECT * FROM loyalty_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 40',
        req.user!.id
      ),
      db.all(
        `SELECT r.*, u.name as referred_name, u.created_at as referred_joined_at
         FROM referrals r
         JOIN users u ON u.id = r.referred_user_id
         WHERE r.referrer_user_id = ?
         ORDER BY r.id DESC`,
        req.user!.id
      ) as Promise<Array<Record<string, unknown>>>,
      getAllSettingsMap(),
    ]);

    const creditedCount = referrals.filter((r) => r.status === 'credited').length;
    const pendingCount = referrals.filter((r) => r.status === 'pending').length;
    const totalBonusEarned = referrals
      .filter((r) => r.status === 'credited')
      .reduce((sum, r) => sum + Number(r.bonus_points || 0), 0);

    res.json({
      loyaltyPoints: Number(userRow?.loyalty_points || 0),
      referralCode: userRow?.referral_code || '',
      pointValueBdt: Number(settings.loyalty_point_value_bdt ?? 1),
      pointsPer100Bdt: Number(settings.loyalty_points_per_100_bdt ?? 2),
      referralBonusPoints: Number(settings.referral_bonus_points ?? 50),
      referralStats: {
        totalReferred: referrals.length,
        creditedCount,
        pendingCount,
        totalBonusEarned,
      },
      transactions,
      referrals,
    });
  }));

  router.post('/notifications/read', requireAuth, asyncHandler(async (req, res) => {
    const notificationId = parsePositiveIntId(req.body?.notificationId);
    if (notificationId) {
      await db.run('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', notificationId, req.user!.id);
    } else {
      await db.run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', req.user!.id);
    }
    const unreadRow = await db.get<{ c: number }>('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0', req.user!.id);
    res.json({ ok: true, unreadCount: Number(unreadRow?.c || 0) });
  }));

  // ==================== 2. PAYMENT GATEWAY SESSIONS, CALLBACKS & WEBHOOKS ====================
  async function finalizeGatewayOrderPayment(input: {
    tx: DbExecutor;
    orderNumber: string;
    gatewayCode: string;
    gatewayTrxId: string;
    gatewayValId?: string;
    paidAmount: number;
    rawPayload: string;
  }): Promise<{ orderId: number; customerId: number | null; orderNumber: string; alreadyVerified: boolean }> {
    const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const order = (await input.tx.get(`SELECT * FROM orders WHERE order_number = ?${lockClause}`, input.orderNumber)) as
      | Record<string, unknown>
      | undefined;
    if (!order) {
      throw new ExtendedHttpError(404, `Order ${input.orderNumber} not found.`);
    }
    if (order.order_status === 'cancelled' || order.order_status === 'returned') {
      throw new ExtendedHttpError(409, `Order ${input.orderNumber} is already ${order.order_status}.`);
    }
    if (order.payment_status === 'verified') {
      return {
        orderId: Number(order.id),
        customerId: order.customer_id ? Number(order.customer_id) : null,
        orderNumber: String(order.order_number),
        alreadyVerified: true,
      };
    }

    const expectedTotal = Math.round(Number(order.total_amount || 0));
    if (Math.abs(Math.round(input.paidAmount) - expectedTotal) > 1) {
      throw new ExtendedHttpError(
        400,
        `Payment amount mismatch for ${input.orderNumber}: expected ৳${expectedTotal}, gateway reported ৳${input.paidAmount}.`
      );
    }

    await input.tx.run(
      `UPDATE orders
       SET payment_status = 'verified',
           bkash_tx_id = ?,
           order_status = CASE WHEN order_status = 'pending' THEN 'confirmed' ELSE order_status END
       WHERE id = ?`,
      input.gatewayTrxId,
      order.id
    );

    const existingTx = await input.tx.get<{ id: number }>(
      "SELECT id FROM payment_transactions WHERE order_id = ? AND gateway_code = ? AND tx_type = 'payment' ORDER BY id DESC LIMIT 1",
      order.id,
      input.gatewayCode
    );
    if (existingTx) {
      await input.tx.run(
        `UPDATE payment_transactions
         SET status = 'verified', gateway_trx_id = ?, gateway_val_id = ?, raw_payload = ?, verified_at = datetime('now')
         WHERE id = ?`,
        input.gatewayTrxId,
        input.gatewayValId || '',
        input.rawPayload.slice(0, 4000),
        existingTx.id
      );
    } else {
      await input.tx.run(
        `INSERT INTO payment_transactions (order_id, gateway_code, tx_type, amount, currency, merchant_invoice, gateway_trx_id, gateway_val_id, status, raw_payload, verified_at)
         VALUES (?, ?, 'payment', ?, 'BDT', ?, ?, ?, 'verified', ?, datetime('now'))`,
        order.id,
        input.gatewayCode,
        expectedTotal,
        input.orderNumber,
        input.gatewayTrxId,
        input.gatewayValId || '',
        input.rawPayload.slice(0, 4000)
      );
    }

    if (order.customer_id) {
      await input.tx.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
        order.customer_id,
        'customer',
        `Payment Confirmed (${input.orderNumber})`,
        `${input.gatewayCode.toUpperCase()} verified transaction ${input.gatewayTrxId} (৳${expectedTotal.toLocaleString()}).`
      );
    }
    await input.tx.run(
      'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
      'admin',
      `Gateway Payment Verified (${input.orderNumber})`,
      `${input.gatewayCode.toUpperCase()} confirmed ৳${expectedTotal.toLocaleString()} (TrxID: ${input.gatewayTrxId}).`
    );

    return {
      orderId: Number(order.id),
      customerId: order.customer_id ? Number(order.customer_id) : null,
      orderNumber: String(order.order_number),
      alreadyVerified: false,
    };
  }


  // ==================== 3. SELLER ANALYTICS, FULFILLMENT, CSV & CUSTOMIZATION ====================
  router.get('/seller/analytics', requireSeller, asyncHandler(async (req, res) => {
    const storeId = req.user!.storeId!;
    const days = Math.min(365, Math.max(7, Number(req.query.days || 30)));
    const cutoffIso = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');
    const liveSettings = await getAllSettingsMap();
    const lowStockThreshold = Math.max(1, Number(liveSettings.product_low_stock_threshold ?? 5));

    const [rows, categoryRows, lowStockProducts] = await Promise.all([
      db.all<{
        order_id: number;
        line_total: number;
        commission_amount: number;
        seller_earning: number;
        quantity: number;
        fulfillment_status: string;
        order_status: string;
        payment_status: string;
        created_at: string;
      }>(
        `SELECT oi.order_id, oi.line_total, oi.commission_amount, oi.seller_earning, oi.quantity,
                oi.fulfillment_status, o.order_status, o.payment_status, o.created_at
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         WHERE oi.store_id = ? AND o.created_at >= ?
         ORDER BY o.created_at ASC`,
        storeId,
        cutoffIso
      ),
      db.all<{ category_name: string; gross_sales: number; units_sold: number; net_earning: number }>(
        `SELECT c.name as category_name,
                COALESCE(SUM(oi.line_total), 0) as gross_sales,
                COALESCE(SUM(oi.quantity), 0) as units_sold,
                COALESCE(SUM(oi.seller_earning), 0) as net_earning
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         JOIN products p ON p.id = oi.product_id
         JOIN categories c ON c.id = p.category_id
         WHERE oi.store_id = ? AND o.order_status != 'cancelled' AND o.payment_status NOT IN ('failed', 'refunded') AND o.created_at >= ?
         GROUP BY c.id, c.name
         ORDER BY gross_sales DESC`,
        storeId,
        cutoffIso
      ),
      db.all(
        'SELECT id, name, slug, stock_qty, selling_price, status FROM products WHERE store_id = ? AND stock_qty <= ? ORDER BY stock_qty ASC',
        storeId,
        lowStockThreshold
      ),
    ]);

    const orderIds = new Set<number>();
    let grossRevenue = 0;
    let commissionTotal = 0;
    let netRevenue = 0;
    let unitsSold = 0;
    let cancelledOrReturnedCount = 0;
    const fulfillmentBreakdown: Record<string, number> = { pending: 0, packed: 0, shipped: 0, delivered: 0 };
    const dailyMap = new Map<string, { date: string; gross: number; net: number; units: number }>();

    for (const r of rows) {
      if (r.order_status === 'cancelled' || r.order_status === 'returned' || r.payment_status === 'refunded' || r.payment_status === 'failed') {
        cancelledOrReturnedCount++;
        continue;
      }
      orderIds.add(Number(r.order_id));
      grossRevenue += Number(r.line_total || 0);
      commissionTotal += Number(r.commission_amount || 0);
      netRevenue += Number(r.seller_earning || 0);
      unitsSold += Number(r.quantity || 0);
      const fStatus = r.fulfillment_status || 'pending';
      fulfillmentBreakdown[fStatus] = (fulfillmentBreakdown[fStatus] || 0) + 1;
      const dayKey = String(r.created_at || '').slice(0, 10) || 'Unknown';
      const bucket = dailyMap.get(dayKey) || { date: dayKey, gross: 0, net: 0, units: 0 };
      bucket.gross += Number(r.line_total || 0);
      bucket.net += Number(r.seller_earning || 0);
      bucket.units += Number(r.quantity || 0);
      dailyMap.set(dayKey, bucket);
    }

    const totalOrders = orderIds.size;
    res.json({
      days,
      summary: {
        totalOrders,
        unitsSold,
        grossRevenue,
        commissionTotal,
        netRevenue,
        averageOrderValue: totalOrders > 0 ? Math.round(grossRevenue / totalOrders) : 0,
        cancelledOrReturnedCount,
        lowStockCount: lowStockProducts.length,
        lowStockThreshold,
      },
      fulfillmentBreakdown,
      dailySeries: Array.from(dailyMap.values()),
      categoryBreakdown: categoryRows,
      lowStockProducts,
    });
  }));

  router.patch('/seller/order-items/:id', requireSeller, asyncHandler(async (req, res) => {
    const itemId = parsePositiveIntId(req.params.id);
    if (!itemId) {
      res.status(400).json({ error: 'Invalid order item ID.' });
      return;
    }
    const storeId = req.user!.storeId!;
    const { fulfillmentStatus, trackingNumber, courierName } = req.body as {
      fulfillmentStatus?: string;
      trackingNumber?: string;
      courierName?: string;
    };
    const allowedFulfillment = ['pending', 'packed', 'shipped', 'delivered'];
    if (fulfillmentStatus !== undefined && !allowedFulfillment.includes(fulfillmentStatus)) {
      res.status(400).json({ error: 'Invalid fulfillment status.' });
      return;
    }

    const liveSettings = await getAllSettingsMap();
    let parentOrderSnapshot: Record<string, unknown> | undefined;

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const item = (await tx.get(
        `SELECT oi.*, o.order_number, o.customer_id, o.order_status, o.payment_status, o.tracking_number as order_tracking, o.courier_name as order_courier
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         WHERE oi.id = ? AND oi.store_id = ?${lockClause}`,
        itemId,
        storeId
      )) as Record<string, unknown> | undefined;

      if (!item) {
        throw new ExtendedHttpError(404, 'Order item not found in your store.');
      }
      if (item.order_status === 'cancelled' || item.order_status === 'returned') {
        throw new ExtendedHttpError(409, 'Cancelled or returned order items cannot be fulfilled.');
      }

      const nextStatus = fulfillmentStatus || String(item.fulfillment_status || 'pending');
      const nextTracking = trackingNumber !== undefined ? trackingNumber.trim().slice(0, 80) : String(item.tracking_number || '');
      const nextCourier = courierName !== undefined ? courierName.trim().slice(0, 80) : String(item.courier_name || '');
      const fulfilledAtSql = nextStatus === 'delivered' || nextStatus === 'shipped' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : String(item.fulfilled_at || '');

      await tx.run(
        `UPDATE order_items
         SET fulfillment_status = ?, tracking_number = ?, courier_name = ?, fulfilled_at = ?
         WHERE id = ? AND store_id = ?`,
        nextStatus,
        nextTracking,
        nextCourier,
        fulfilledAtSql,
        itemId,
        storeId
      );

      // Sync parent order status based on all items across vendors in this order
      const siblings = (await tx.all('SELECT fulfillment_status FROM order_items WHERE order_id = ?', item.order_id)) as Array<{
        fulfillment_status: string;
      }>;
      const allDelivered = siblings.every((s) => s.fulfillment_status === 'delivered');
      const allShippedOrDelivered = siblings.every((s) => s.fulfillment_status === 'shipped' || s.fulfillment_status === 'delivered');
      const anyPacked = siblings.some((s) => s.fulfillment_status === 'packed');

      let targetOrderStatus: string | null = null;
      if (allDelivered) targetOrderStatus = 'delivered';
      else if (allShippedOrDelivered && !['delivered', 'out_for_delivery'].includes(String(item.order_status))) targetOrderStatus = 'shipped';
      else if (anyPacked && String(item.order_status) === 'pending') targetOrderStatus = 'processing';

      if (targetOrderStatus && targetOrderStatus !== item.order_status) {
        await tx.run('UPDATE orders SET order_status = ? WHERE id = ?', targetOrderStatus, item.order_id);
      }
      if (nextTracking && !String(item.order_tracking || '').trim()) {
        await tx.run('UPDATE orders SET tracking_number = ? WHERE id = ?', nextTracking, item.order_id);
      }
      if (nextCourier && !String(item.order_courier || '').trim()) {
        await tx.run('UPDATE orders SET courier_name = ? WHERE id = ?', nextCourier, item.order_id);
      }

      if (targetOrderStatus === 'delivered') {
        await awardOrderCompletionLoyalty(tx, Number(item.order_id), liveSettings);
      }

      if (item.customer_id) {
        await tx.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
          item.customer_id,
          'customer',
          `Item Update (${item.order_number})`,
          `${item.product_name}: marked ${nextStatus}${nextTracking ? ` (Tracking: ${nextTracking})` : ''}.`
        );
      }
      parentOrderSnapshot = (await tx.get('SELECT * FROM orders WHERE id = ?', item.order_id)) as Record<string, unknown>;
    });

    await logActivity(req.user!.id, req.user!.name, 'seller', 'SELLER_ITEM_FULFILLED', 'order_item', String(itemId), `status=${fulfillmentStatus || 'tracking_updated'}`);
    if (parentOrderSnapshot) {
      await recalculateRanksForOrder(Number(parentOrderSnapshot.id));
      broadcastOrderChange({
        orderId: Number(parentOrderSnapshot.id),
        orderNumber: String(parentOrderSnapshot.order_number),
        orderStatus: String(parentOrderSnapshot.order_status),
        paymentStatus: String(parentOrderSnapshot.payment_status),
        customerId: parentOrderSnapshot.customer_id ? Number(parentOrderSnapshot.customer_id) : null,
        storeIds: await getOrderStoreIds(Number(parentOrderSnapshot.id)),
      });
    }
    res.json({ item: await db.get('SELECT * FROM order_items WHERE id = ?', itemId) });
  }));

  router.get('/seller/products/export-csv', requireSeller, asyncHandler(async (req, res) => {
    const storeId = req.user!.storeId!;
    const rows = (await db.all(
      `SELECT p.name, p.brand, c.name as category, p.subcategory, p.reference_price, p.selling_price, p.discount_percent,
              p.stock_qty, p.condition, p.status, p.image_url, p.description
       FROM products p
       JOIN categories c ON c.id = p.category_id
       WHERE p.store_id = ?
       ORDER BY p.id DESC`,
      storeId
    )) as Array<Record<string, unknown>>;

    const headers = ['name', 'brand', 'category', 'subcategory', 'reference_price', 'selling_price', 'discount_percent', 'stock_qty', 'condition', 'status', 'image_url', 'description'];
    const csvLines = [
      headers.join(','),
      ...rows.map((r) => headers.map((h) => escapeCsvCell(r[h])).join(',')),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="nexora-store-${storeId}-products.csv"`);
    res.send(`\uFEFF${csvLines.join('\r\n')}`);
  }));

  router.get('/seller/orders/export-csv', requireSeller, asyncHandler(async (req, res) => {
    const storeId = req.user!.storeId!;
    const rows = (await db.all(
      `SELECT o.order_number, o.created_at, o.customer_name, o.division, o.district,
              o.payment_method, o.payment_status, o.order_status,
              oi.product_name, oi.variant_label, oi.quantity, oi.unit_price, oi.line_total,
              oi.commission_amount, oi.seller_earning, oi.fulfillment_status,
              oi.courier_name, oi.tracking_number
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE oi.store_id = ?
       ORDER BY o.created_at DESC, oi.id DESC`,
      storeId
    )) as Array<Record<string, unknown>>;

    const headers = [
      'Order Number',
      'Order Date',
      'Customer',
      'Division',
      'District',
      'Payment Method',
      'Payment Status',
      'Order Status',
      'Product',
      'Variant',
      'Qty',
      'Unit Price (BDT)',
      'Line Total (BDT)',
      'Commission (BDT)',
      'Net Earning (BDT)',
      'Fulfillment Status',
      'Courier',
      'Tracking Number',
    ];
    const lines = [
      headers.join(','),
      ...rows.map((r) =>
        [
          r.order_number,
          r.created_at,
          r.customer_name,
          r.division,
          r.district,
          r.payment_method,
          r.payment_status,
          r.order_status,
          r.product_name,
          r.variant_label,
          r.quantity,
          r.unit_price,
          r.line_total,
          r.commission_amount,
          r.seller_earning,
          r.fulfillment_status,
          r.courier_name,
          r.tracking_number,
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="nexora-store-${storeId}-sales-report.csv"`);
    res.send(`\uFEFF${lines.join('\r\n')}`);
  }));

  router.post('/seller/products/import-csv', requireSeller, asyncHandler(async (req, res) => {
    const storeId = req.user!.storeId!;
    const storeRow = await db.get<{ status: string }>('SELECT status FROM stores WHERE id = ? AND owner_user_id = ?', storeId, req.user!.id);
    if (!storeRow || storeRow.status !== 'active') {
      res.status(403).json({ error: 'Only active stores can import products.' });
      return;
    }

    const { csvText } = req.body as { csvText?: string };
    if (!csvText?.trim()) {
      res.status(400).json({ error: 'CSV content is empty.' });
      return;
    }
    const lines = csvText.trim().split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      res.status(400).json({ error: 'CSV must include a header row and at least one product row.' });
      return;
    }
    if (lines.length > 201) {
      res.status(400).json({ error: 'Seller CSV import is limited to 200 product rows per batch.' });
      return;
    }

    const liveSettings = await getAllSettingsMap();
    const maxProducts = Math.max(1, Number(liveSettings.seller_max_products || 500));
    const currentCount = ((await db.get('SELECT COUNT(*) as c FROM products WHERE store_id = ?', storeId)) as { c: number }).c;
    const remainingSlots = Math.max(0, maxProducts - currentCount);
    if (remainingSlots === 0) {
      res.status(403).json({ error: `Store product limit (${maxProducts}) reached.` });
      return;
    }

    const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
    const initialStatus = liveSettings.product_require_admin_approval === false ? 'approved' : 'pending';
    let imported = 0;
    let skipped = 0;

    await db.transaction(async (tx) => {
      for (let i = 1; i < lines.length; i++) {
        if (imported >= remainingSlots) {
          skipped++;
          continue;
        }
        const cols = parseCsvLine(lines[i]);
        const row: Record<string, string> = {};
        headers.forEach((h, idx) => {
          row[h] = cols[idx] || '';
        });

        const name = (row.name || row.product_name || '').trim();
        const brand = (row.brand || 'Generic').trim();
        const categoryName = (row.category || 'Electronics').trim();
        const parsedRef = Number(row.reference_price || row.price || 0);
        const parsedSelling = Number(row.selling_price || 0);
        const parsedStock = Number(row.stock_qty ?? row.stock ?? 0);
        const parsedDisc = Number(row.discount_percent || 0);
        const imgUrl = (row.image_url || '').trim();

        if (!name || !Number.isFinite(parsedRef) || parsedRef <= 0 || (imgUrl && !isSafeAssetOrHttpUrl(imgUrl)) || imgUrl.startsWith('data:')) {
          skipped++;
          continue;
        }

        const cat =
          (await tx.get<{ id: number }>(
            'SELECT id FROM categories WHERE LOWER(name) = LOWER(?) OR LOWER(slug) = LOWER(?)',
            categoryName,
            categoryName
          )) || (await tx.get<{ id: number }>('SELECT id FROM categories ORDER BY id ASC LIMIT 1'));
        if (!cat) {
          skipped++;
          continue;
        }

        const refPrice = Math.max(1, Math.round(parsedRef));
        const sellingPrice = parsedSelling > 0 ? Math.max(1, Math.round(parsedSelling)) : refPrice + 50;
        const stock = Number.isFinite(parsedStock) ? Math.max(0, Math.floor(parsedStock)) : 0;
        const discount = Number.isFinite(parsedDisc) ? Math.min(85, Math.max(0, Math.round(parsedDisc))) : 0;
        const condition = row.condition === 'refurbished' ? 'refurbished' : 'new';
        const slug = `${slugify(name) || 'item'}-${Date.now().toString(36)}-${i}`;

        await tx.run(
          `INSERT INTO products (
            seller_id, store_id, category_id, subcategory, name, slug, brand, description,
            reference_price, selling_price, discount_percent, free_delivery, condition, stock_qty,
            image_url, gallery_json, variants_json, status, verification_status, is_new_arrival
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '["Standard"]', ?, 'awaiting_verification', 1)`,
          req.user!.id,
          storeId,
          cat.id,
          (row.subcategory || '').trim(),
          name.slice(0, 180),
          slug,
          brand.slice(0, 80),
          (row.description || `${brand} ${name}`).slice(0, 2000),
          refPrice,
          sellingPrice,
          discount,
          sellingPrice >= 3000 ? 1 : 0,
          condition,
          stock,
          imgUrl,
          JSON.stringify(imgUrl ? [imgUrl] : []),
          initialStatus
        );
        imported++;
      }
    });

    if (imported > 0) {
      broadcastPublicEvent('category:changed', { action: 'seller-csv-import', storeId, count: imported });
      const createdSample = await db.all('SELECT id FROM products WHERE store_id = ? ORDER BY id DESC LIMIT ?', storeId, Math.min(imported, 10)) as Array<{ id: number }>;
      for (const p of createdSample) {
        const enriched = await fetchEnrichedProductById(p.id);
        if (enriched) broadcastProductEvent('product:created', { product: enriched }, { status: String(enriched.status), storeId });
      }
    }
    await logActivity(req.user!.id, req.user!.name, 'seller', 'SELLER_CSV_IMPORT', 'product', String(imported), `Imported ${imported}, skipped ${skipped}`);
    res.status(201).json({ imported, skipped });
  }));

  router.post('/seller/verification', requireSeller, asyncHandler(async (req, res) => {
    const storeId = req.user!.storeId!;
    const { businessDocRef, verificationNote = '' } = req.body as { businessDocRef?: string; verificationNote?: string };
    const cleanRef = String(businessDocRef || '').trim();
    const cleanNote = String(verificationNote || '').trim().slice(0, 800);
    if (cleanRef.length < 4 || cleanRef.length > 200) {
      res.status(400).json({ error: 'Valid NID / Trade License / Business Document reference (4-200 chars) is required.' });
      return;
    }
    await db.run(
      'UPDATE stores SET business_doc_ref = ?, verification_note = ? WHERE id = ? AND owner_user_id = ?',
      cleanRef,
      cleanNote,
      storeId,
      req.user!.id
    );
    await db.run(
      'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
      'admin',
      'Seller Verification Submitted',
      `Store #${storeId} submitted verification reference (${cleanRef}).`
    );
    await logActivity(req.user!.id, req.user!.name, 'seller', 'SELLER_VERIFICATION_SUBMITTED', 'store', String(storeId), cleanRef);
    res.json({ ok: true, store: await db.get('SELECT * FROM stores WHERE id = ?', storeId) });
  }));

  router.post('/seller/upload-store-asset', requireSeller, asyncHandler(async (req, res) => {
    const storeId = req.user!.storeId!;
    const { dataUrl } = (req.body || {}) as { dataUrl?: string };
    if (!dataUrl || typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'Image data is required.' });
      return;
    }
    const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|avif);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Supported formats: PNG, JPG, WebP, or AVIF.' });
      return;
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.byteLength === 0 || buffer.byteLength > 2.5 * 1024 * 1024) {
      res.status(400).json({ error: 'Store asset must be under 2.5 MB.' });
      return;
    }
    const detected = validateImageMagicBytes(buffer);
    if (!detected) {
      res.status(400).json({ error: 'Uploaded file does not match a valid PNG, JPG, WebP, or AVIF image header.' });
      return;
    }
    const dimCheck = validateImageDimensionsLimit(buffer, detected.ext);
    if (!dimCheck.ok) {
      res.status(400).json({ error: dimCheck.error });
      return;
    }
    const fileName = `store-${storeId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${detected.ext}`;
    const url = await saveUploadedFile({ folder: 'assets', fileName, buffer, mimeType: detected.mime });
    await logActivity(req.user!.id, req.user!.name, 'seller', 'STORE_ASSET_UPLOADED', 'asset', fileName, url);
    res.status(201).json({ url });
  }));

  // ==================== 4. ADMIN PAYMENTS, RECONCILIATION, FRAUD, CUSTOMERS & REPORTS ====================

  router.post('/admin/transactions/:id/reconcile', requireAdminPermission('payments'), asyncHandler(async (req, res) => {
    const txId = parsePositiveIntId(req.params.id);
    if (!txId) {
      res.status(400).json({ error: 'Invalid transaction ID.' });
      return;
    }
    const { gatewayTrxId } = (req.body || {}) as { gatewayTrxId?: string };

    const txRow = await db.get<{
      id: number;
      order_id: number;
      amount: number;
      status: string;
      gateway_trx_id: string;
      merchant_invoice: string;
    }>('SELECT * FROM payment_transactions WHERE id = ?', txId);
    if (!txRow) {
      res.status(404).json({ error: 'Payment transaction not found.' });
      return;
    }

    const orderRow = await db.get<{ id: number; total_amount: number; payment_status: string; order_number: string }>(
      'SELECT id, total_amount, payment_status, order_number FROM orders WHERE id = ?',
      txRow.order_id
    );
    if (!orderRow) {
      res.status(404).json({ error: 'Linked order not found.' });
      return;
    }
    if (Math.round(txRow.amount) !== Math.round(orderRow.total_amount)) {
      res.status(409).json({
        error: `Amount mismatch: ledger ৳${txRow.amount} vs order ৳${orderRow.total_amount}. Cannot auto-reconcile.`,
      });
      return;
    }

    await db.transaction(async (tx) => {
      const nextTrx = gatewayTrxId?.trim() || txRow.gateway_trx_id;
      await tx.run(
        "UPDATE payment_transactions SET status = 'reconciled', gateway_trx_id = ?, verified_at = CASE WHEN verified_at = '' THEN datetime('now') ELSE verified_at END WHERE id = ?",
        nextTrx,
        txId
      );
      if (orderRow.payment_status === 'pending') {
        await tx.run(
          "UPDATE orders SET payment_status = 'verified', bkash_tx_id = COALESCE(NULLIF(?, ''), bkash_tx_id), order_status = CASE WHEN order_status = 'pending' THEN 'confirmed' ELSE order_status END WHERE id = ?",
          nextTrx,
          orderRow.id
        );
      }
    });

    await logActivity(req.user!.id, req.user!.name, 'admin', 'TRANSACTION_RECONCILED', 'payment_transaction', String(txId), orderRow.order_number);
    res.json({ ok: true });
  }));

  router.post('/admin/transactions/:id/refund', requireAdminPermission('payments'), asyncHandler(async (req, res) => {
    const txId = parsePositiveIntId(req.params.id);
    if (!txId) {
      res.status(400).json({ error: 'Invalid transaction ID.' });
      return;
    }
    const reason = String(req.body?.reason || 'Admin payment refund reconciliation').trim().slice(0, 200);
    const txRow = await db.get<{
      id: number;
      order_id: number;
      gateway_code: string;
      amount: number;
      status: string;
      gateway_trx_id: string;
      gateway_val_id: string;
      merchant_invoice: string;
    }>('SELECT * FROM payment_transactions WHERE id = ?', txId);
    if (!txRow) {
      res.status(404).json({ error: 'Transaction record not found.' });
      return;
    }
    if (txRow.status === 'refunded') {
      res.status(409).json({ error: 'Transaction has already been refunded.' });
      return;
    }

    const refundRefId = `REF-MANUAL-${Date.now().toString(36).toUpperCase()}`;
    const gatewayRefund = {
      refundRefId,
      detail: `Manual refund processed by admin (${reason})`,
    };

    const restoredProductIds: number[] = [];
    let updatedOrder: Record<string, unknown> | undefined;

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const ord = (await tx.get(`SELECT * FROM orders WHERE id = ?${lockClause}`, txRow.order_id)) as
        | Record<string, unknown>
        | undefined;
      if (!ord) throw new ExtendedHttpError(404, 'Linked order not found.');

      await tx.run("UPDATE payment_transactions SET status = 'refunded' WHERE id = ?", txId);
      await tx.run(
        `INSERT INTO payment_transactions (order_id, gateway_code, tx_type, amount, currency, merchant_invoice, gateway_trx_id, status, raw_payload, verified_at)
         VALUES (?, ?, 'refund', ?, 'BDT', ?, ?, 'refunded', ?, datetime('now'))`,
        txRow.order_id,
        txRow.gateway_code,
        txRow.amount,
        txRow.merchant_invoice,
        gatewayRefund.refundRefId,
        JSON.stringify({ reason, detail: gatewayRefund.detail })
      );

      if (ord.order_status !== 'cancelled' && ord.order_status !== 'returned' && ord.payment_status !== 'refunded') {
        const items = (await tx.all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', txRow.order_id)) as Array<{
          product_id: number;
          quantity: number;
        }>;
        for (const it of items) {
          await tx.run("UPDATE products SET stock_qty = stock_qty + ?, updated_at = datetime('now') WHERE id = ?", it.quantity, it.product_id);
          restoredProductIds.push(it.product_id);
        }
      }

      const earnedPts = Number(ord.loyalty_points_earned || 0);
      if (ord.customer_id && earnedPts > 0) {
        await creditLoyaltyPoints(tx, {
          userId: Number(ord.customer_id),
          orderId: txRow.order_id,
          delta: -earnedPts,
          reason: `Reversed points from refunded order ${ord.order_number}`,
        });
        await tx.run('UPDATE orders SET loyalty_points_earned = 0 WHERE id = ?', txRow.order_id);
      }

      await recordOrderSellerLedgerRefundDebit(tx, txRow.order_id, String(ord.order_number), reason);
      await tx.run(
        "UPDATE payment_submissions SET status = 'refunded', updated_at = datetime('now') WHERE order_id = ? AND status IN ('pending', 'under_review', 'verified', 'refund_pending')",
        txRow.order_id
      );
      await tx.run("UPDATE orders SET payment_status = 'refunded', order_status = 'returned' WHERE id = ?", txRow.order_id);
      await tx.run("UPDATE return_requests SET status = 'refunded' WHERE order_id = ? AND status IN ('pending', 'approved')", txRow.order_id);
      await recordPaymentAuditLog(tx, {
        orderId: txRow.order_id,
        orderNumber: String(ord.order_number),
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: 'admin',
        action: 'TRANSACTION_REFUNDED',
        previousStatus: String(ord.payment_status),
        newStatus: 'refunded',
        amount: txRow.amount,
        details: `${gatewayRefund.refundRefId} · ${reason}`,
      });
      if (ord.customer_id) {
        await tx.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
          ord.customer_id,
          'customer',
          `Refund Processed (${ord.order_number})`,
          `৳${txRow.amount.toLocaleString()} refunded (${gatewayRefund.detail})`
        );
      }
      updatedOrder = (await tx.get('SELECT * FROM orders WHERE id = ?', txRow.order_id)) as Record<string, unknown>;
    });

    if (updatedOrder) {
      broadcastOrderChange({
        orderId: Number(updatedOrder.id),
        orderNumber: String(updatedOrder.order_number),
        orderStatus: String(updatedOrder.order_status),
        paymentStatus: String(updatedOrder.payment_status),
        customerId: updatedOrder.customer_id ? Number(updatedOrder.customer_id) : null,
        storeIds: await getOrderStoreIds(Number(updatedOrder.id)),
      });
    }
    for (const pid of restoredProductIds) {
      const p = await fetchEnrichedProductById(pid);
      if (p) broadcastProductEvent('product:updated', { product: p }, { status: String(p.status) });
    }

    await logActivity(req.user!.id, req.user!.name, 'admin', 'TRANSACTION_REFUNDED', 'payment_transaction', String(txId), `${gatewayRefund.refundRefId} - ${reason}`);
    res.json({ ok: true, refundRefId: gatewayRefund.refundRefId, detail: gatewayRefund.detail });
  }));

  router.patch('/admin/customers/:id', requireAdminPermission('customers'), asyncHandler(async (req, res) => {
    const custId = parsePositiveIntId(req.params.id);
    if (!custId) {
      res.status(400).json({ error: 'Invalid customer ID.' });
      return;
    }
    const { isSuspended, loyaltyPointsDelta, loyaltyReason } = req.body as {
      isSuspended?: boolean;
      loyaltyPointsDelta?: number;
      loyaltyReason?: string;
    };

    const target = await db.get<{ id: number; name: string; role: string; is_suspended: number; loyalty_points: number }>(
      'SELECT id, name, role, is_suspended, loyalty_points FROM users WHERE id = ? AND role = ?',
      custId,
      'customer'
    );
    if (!target) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }

    await db.transaction(async (tx) => {
      if (isSuspended !== undefined) {
        await tx.run(
          'UPDATE users SET is_suspended = ?, token_version = token_version + 1 WHERE id = ?',
          isSuspended ? 1 : 0,
          custId
        );
      }
      if (loyaltyPointsDelta !== undefined && Number.isFinite(Number(loyaltyPointsDelta)) && Math.trunc(Number(loyaltyPointsDelta)) !== 0) {
        const delta = Math.max(-100000, Math.min(100000, Math.trunc(Number(loyaltyPointsDelta))));
        await creditLoyaltyPoints(tx, {
          userId: custId,
          delta,
          reason: String(loyaltyReason || `Admin adjustment by ${req.user!.name}`).trim(),
        });
      }
    });

    await logActivity(
      req.user!.id,
      req.user!.name,
      'admin',
      'CUSTOMER_UPDATED',
      'user',
      String(custId),
      `suspended=${isSuspended ?? 'unchanged'}, ptsDelta=${loyaltyPointsDelta ?? 0}`
    );
    res.json({ ok: true });
  }));

  router.patch('/admin/fraud/:id', requireAdminPermission('fraud'), asyncHandler(async (req, res) => {
    const alertId = parsePositiveIntId(req.params.id);
    if (!alertId) {
      res.status(400).json({ error: 'Invalid fraud alert ID.' });
      return;
    }
    const { action } = req.body as { action?: 'resolve' | 'dismiss' | 'block_order' | 'suspend_customer' };
    if (!action || !['resolve', 'dismiss', 'block_order', 'suspend_customer'].includes(action)) {
      res.status(400).json({ error: 'Valid action (resolve, dismiss, block_order, suspend_customer) is required.' });
      return;
    }

    const alertRow = await db.get<{ id: number; order_id: number | null; user_id: number | null; status: string }>(
      'SELECT id, order_id, user_id, status FROM fraud_alerts WHERE id = ?',
      alertId
    );
    if (!alertRow) {
      res.status(404).json({ error: 'Fraud alert not found.' });
      return;
    }

    const restoredProductIds: number[] = [];
    let blockedOrder: Record<string, unknown> | undefined;

    await db.transaction(async (tx) => {
      if (action === 'block_order' && alertRow.order_id) {
        const ord = (await tx.get('SELECT * FROM orders WHERE id = ?', alertRow.order_id)) as Record<string, unknown> | undefined;
        if (ord && ord.order_status !== 'cancelled' && ord.order_status !== 'returned' && ord.order_status !== 'delivered') {
          const items = (await tx.all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', alertRow.order_id)) as Array<{
            product_id: number;
            quantity: number;
          }>;
          for (const it of items) {
            await tx.run("UPDATE products SET stock_qty = stock_qty + ?, updated_at = datetime('now') WHERE id = ?", it.quantity, it.product_id);
            restoredProductIds.push(it.product_id);
          }
          await tx.run("UPDATE orders SET order_status = 'cancelled', payment_status = 'failed' WHERE id = ?", alertRow.order_id);
          blockedOrder = (await tx.get('SELECT * FROM orders WHERE id = ?', alertRow.order_id)) as Record<string, unknown>;
        }
      }
      if (action === 'suspend_customer' && alertRow.user_id) {
        await tx.run("UPDATE users SET is_suspended = 1, token_version = token_version + 1 WHERE id = ? AND role != 'admin'", alertRow.user_id);
      }

      const nextStatus = action === 'dismiss' ? 'dismissed' : action === 'resolve' ? 'resolved' : 'blocked';
      await tx.run(
        "UPDATE fraud_alerts SET status = ?, resolved_by = ?, resolved_at = datetime('now') WHERE id = ?",
        nextStatus,
        req.user!.name,
        alertId
      );
    });

    if (blockedOrder) {
      broadcastOrderChange({
        orderId: Number(blockedOrder.id),
        orderNumber: String(blockedOrder.order_number),
        orderStatus: String(blockedOrder.order_status),
        paymentStatus: String(blockedOrder.payment_status),
        customerId: blockedOrder.customer_id ? Number(blockedOrder.customer_id) : null,
        storeIds: await getOrderStoreIds(Number(blockedOrder.id)),
      });
    }
    for (const pid of restoredProductIds) {
      const p = await fetchEnrichedProductById(pid);
      if (p) broadcastProductEvent('product:updated', { product: p }, { status: String(p.status) });
    }

    await logActivity(req.user!.id, req.user!.name, 'admin', 'FRAUD_ALERT_ACTION', 'fraud_alert', String(alertId), action);
    res.json({ ok: true });
  }));

  router.get('/admin/reports/financial', requireAdminPermission('reports'), asyncHandler(async (req, res) => {
    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      clauses.push('o.created_at >= ?');
      params.push(`${from} 00:00:00`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      clauses.push('o.created_at <= ?');
      params.push(`${to} 23:59:59`);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

    const [orders, itemAgg, payoutRow] = await Promise.all([
      db.all<{
        id: number;
        total_amount: number;
        subtotal: number;
        delivery_charge: number;
        discount_amount: number;
        loyalty_discount: number;
        payment_method: string;
        payment_status: string;
        order_status: string;
        created_at: string;
      }>(`SELECT o.id, o.total_amount, o.subtotal, o.delivery_charge, o.discount_amount, o.loyalty_discount, o.payment_method, o.payment_status, o.order_status, o.created_at FROM orders o ${whereSql} ORDER BY o.created_at ASC`, ...params),
      db.all<{ store_id: number; store_name: string; gross_sales: number; commission_amount: number; seller_earning: number }>(
        `SELECT oi.store_id, s.name as store_name,
                COALESCE(SUM(oi.line_total), 0) as gross_sales,
                COALESCE(SUM(oi.commission_amount), 0) as commission_amount,
                COALESCE(SUM(oi.seller_earning), 0) as seller_earning
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         JOIN stores s ON s.id = oi.store_id
         ${whereSql ? `${whereSql} AND` : 'WHERE'} o.order_status != 'cancelled' AND o.payment_status NOT IN ('failed', 'refunded')
         GROUP BY oi.store_id, s.name
         ORDER BY gross_sales DESC`,
        ...params
      ),
      db.get<{ paid_total: number; pending_total: number }>(
        "SELECT COALESCE(SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END), 0) as paid_total, COALESCE(SUM(CASE WHEN status IN ('pending', 'approved') THEN amount ELSE 0 END), 0) as pending_total FROM payouts"
      ),
    ]);

    let grossGmv = 0;
    let verifiedRevenue = 0;
    let refundedTotal = 0;
    let totalDiscounts = 0;
    const byPaymentMethod = new Map<string, { method: string; orders: number; total: number }>();
    const dailyMap = new Map<string, { date: string; orders: number; gross: number; verified: number }>();

    for (const o of orders) {
      if (o.order_status === 'cancelled') continue;
      const amt = Number(o.total_amount || 0);
      grossGmv += amt;
      totalDiscounts += Number(o.discount_amount || 0) + Number(o.loyalty_discount || 0);
      if (o.payment_status === 'refunded') refundedTotal += amt;
      if (o.payment_status === 'verified') verifiedRevenue += amt;

      const pm = byPaymentMethod.get(o.payment_method) || { method: o.payment_method, orders: 0, total: 0 };
      pm.orders += 1;
      pm.total += amt;
      byPaymentMethod.set(o.payment_method, pm);

      const dKey = String(o.created_at || '').slice(0, 10) || 'Unknown';
      const day = dailyMap.get(dKey) || { date: dKey, orders: 0, gross: 0, verified: 0 };
      day.orders += 1;
      day.gross += amt;
      if (o.payment_status === 'verified') day.verified += amt;
      dailyMap.set(dKey, day);
    }

    const totalCommission = itemAgg.reduce((s, r) => s + Number(r.commission_amount || 0), 0);
    const totalSellerNet = itemAgg.reduce((s, r) => s + Number(r.seller_earning || 0), 0);

    res.json({
      from: from || null,
      to: to || null,
      summary: {
        orderCount: orders.filter((o) => o.order_status !== 'cancelled').length,
        grossGmv,
        verifiedRevenue,
        refundedTotal,
        totalDiscounts,
        totalCommission,
        totalSellerNet,
        paidPayouts: Number(payoutRow?.paid_total || 0),
        pendingPayouts: Number(payoutRow?.pending_total || 0),
      },
      byPaymentMethod: Array.from(byPaymentMethod.values()),
      byStore: itemAgg,
      dailySeries: Array.from(dailyMap.values()),
    });
  }));

  // ==================== 5. MANUAL PAYMENT RECEIPTS, RESUBMISSION & VERIFICATION CENTER ====================
  const receiptUploadMiddleware = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 4 * 1024 * 1024,
      files: 1,
    },
  });

  function resolveReceiptSubject(req: express.Request, res?: express.Response): string {
    if (req.user?.id) return `u:${req.user.id}`;
    const cookies = parseCookies(req.headers.cookie);
    const existingGuest = String(cookies[GUEST_COOKIE_NAME] || '').trim();
    if (/^[a-zA-Z0-9_-]{12,128}$/.test(existingGuest)) {
      return `g:${existingGuest}`;
    }
    if (res) {
      const created = crypto.randomBytes(16).toString('hex');
      setGuestCookie(req, res, created);
      return `g:${created}`;
    }
    return 'anon';
  }

  async function signReceiptPreviewToken(fileName: string, sub: string): Promise<string> {
    const secret = await getSessionSecret();
    const payload = { fileName, sub, exp: Date.now() + 2 * 60 * 60 * 1000 };
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  async function verifyReceiptPreviewToken(token: string, expectedFileName: string, currentSub: string): Promise<boolean> {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return false;
    const [encoded, sig] = parts;
    if (!encoded || !sig) return false;
    const secret = await getSessionSecret();
    const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return false;
    try {
      const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
        fileName?: string;
        sub?: string;
        exp?: number;
      };
      if (!parsed.exp || parsed.exp < Date.now()) return false;
      if (parsed.fileName !== expectedFileName) return false;
      if (parsed.sub && parsed.sub !== currentSub) return false;
      return true;
    } catch {
      return false;
    }
  }

  function normalizeBdSenderPhone(raw: string): string {
    const digits = String(raw || '').replace(/\D/g, '');
    if (digits.startsWith('8801') && digits.length === 13) return digits.slice(2);
    if (digits.startsWith('1') && digits.length === 10) return `0${digits}`;
    return digits;
  }

  router.post(
    '/payments/upload-receipt',
    orderLimiter,
    (req, res, next) => {
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (contentType.includes('multipart/form-data')) {
        receiptUploadMiddleware.single('receipt')(req, res, (err) => {
          if (err) {
            const msg = err instanceof Error ? err.message : 'Receipt upload failed.';
            res.status(400).json({ error: msg.includes('File too large') ? 'Receipt image must be under 4 MB.' : msg });
            return;
          }
          next();
        });
        return;
      }
      next();
    },
    asyncHandler(async (req, res) => {
      const liveSettings = await getAllSettingsMap();
      if (liveSettings.payment_receipt_upload_enabled !== true) {
        res.status(403).json({
          error: 'Payment screenshot upload is disabled. Submit your sender number and Transaction ID only.',
        });
        return;
      }
      let buffer: Buffer | null = null;
      if (req.file?.buffer) {
        buffer = req.file.buffer;
      } else if (typeof req.body?.dataUrl === 'string') {
        const match = req.body.dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|avif);base64,([A-Za-z0-9+/=]+)$/);
        if (!match) {
          res.status(400).json({ error: 'Invalid receipt image format. Upload a PNG, JPG, WebP, or AVIF screenshot.' });
          return;
        }
        buffer = Buffer.from(match[2], 'base64');
      }

      if (!buffer || buffer.byteLength === 0) {
        res.status(400).json({ error: 'Receipt image file is required.' });
        return;
      }
      if (buffer.byteLength > 4 * 1024 * 1024) {
        res.status(400).json({ error: 'Receipt image must be under 4 MB.' });
        return;
      }

      const detected = validateImageMagicBytes(buffer, { allowIco: false });
      if (!detected || detected.ext === 'ico') {
        res.status(400).json({ error: 'Uploaded file does not match a valid PNG, JPG, WebP, or AVIF image header.' });
        return;
      }
      const dimCheck = validateImageDimensionsLimit(buffer, detected.ext);
      if (!dimCheck.ok) {
        res.status(400).json({ error: dimCheck.error });
        return;
      }

      const fileName = `receipt-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${detected.ext}`;
      const sub = resolveReceiptSubject(req, res);
      try {
        const url = await saveUploadedFile({
          folder: 'receipts',
          fileName,
          buffer,
          mimeType: detected.mime,
        });
        const previewToken = await signReceiptPreviewToken(fileName, sub);
        res.status(201).json({
          url,
          previewUrl: `${url}?previewToken=${encodeURIComponent(previewToken)}`,
          fileName,
        });
      } catch (err) {
        if (err instanceof StorageNotConfiguredError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        throw err;
      }
    })
  );

  router.get('/payments/receipts/:filename', asyncHandler(async (req, res) => {
    const safeName = sanitizeReceiptFilename(req.params.filename);
    if (!safeName) {
      res.status(400).json({ error: 'Invalid receipt filename.' });
      return;
    }

    const receiptPath = `/api/payments/receipts/${safeName}`;
    const previewToken = String(req.query.previewToken || '').trim();
    let authorized = false;

    if (req.user?.role === 'admin' && (hasAdminPermission(req.user, 'payments') || hasAdminPermission(req.user, 'support'))) {
      authorized = true;
    } else if (req.user?.id) {
      const owned = await db.get<{ id: number }>(
        `SELECT o.id
         FROM orders o
         LEFT JOIN payment_submissions ps ON ps.order_id = o.id
         WHERE o.customer_id = ? AND (o.payment_receipt_url = ? OR ps.receipt_url = ?)
         LIMIT 1`,
        req.user.id,
        receiptPath,
        receiptPath
      );
      const ownedPremium = owned
        ? null
        : await db.get<{ id: number }>(
            'SELECT id FROM premium_payment_requests WHERE user_id = ? AND screenshot_url = ? LIMIT 1',
            req.user.id,
            receiptPath
          );
      const ownedTicket =
        owned || ownedPremium
          ? null
          : await db.get<{ id: number }>(
              `SELECT st.id
               FROM support_tickets st
               LEFT JOIN support_ticket_messages stm ON stm.ticket_id = st.id
               WHERE st.user_id = ? AND (st.attachment_url = ? OR stm.attachment_url = ?)
               LIMIT 1`,
              req.user.id,
              receiptPath,
              receiptPath
            );
      if (owned || ownedPremium || ownedTicket) authorized = true;
    }

    if (!authorized && previewToken) {
      const sub = resolveReceiptSubject(req);
      if (await verifyReceiptPreviewToken(previewToken, safeName, sub)) {
        authorized = true;
      }
    }

    if (!authorized) {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required to access private payment receipts.' });
        return;
      }
      res.status(403).json({ error: 'You do not have permission to view this payment receipt.' });
      return;
    }

    const fileData = await readUploadedFile('receipts', safeName);
    if (!fileData) {
      res.status(404).json({ error: 'Payment receipt not found.' });
      return;
    }

    res.setHeader('Content-Type', fileData.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(fileData.buffer);
  }));

  router.post('/orders/:id/payment-resubmit', orderLimiter, asyncHandler(async (req, res) => {
    const orderId = parsePositiveIntId(req.params.id);
    if (!orderId) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }

    const {
      paymentMethod,
      bkashSenderNumber = '',
      bkashTxId = '',
      senderBankName = '',
      paymentReceiptUrl = '',
      paymentNote = '',
      phone = '',
    } = (req.body || {}) as {
      paymentMethod?: string;
      bkashSenderNumber?: string;
      bkashTxId?: string;
      senderBankName?: string;
      paymentReceiptUrl?: string;
      paymentNote?: string;
      phone?: string;
    };

    const existingOrder = await db.get<{
      id: number;
      order_number: string;
      customer_id: number | null;
      customer_name: string;
      phone: string;
      payment_method: string;
      payment_status: string;
      order_status: string;
      total_amount: number;
      payment_receipt_url: string;
    }>('SELECT * FROM orders WHERE id = ?', orderId);

    if (!existingOrder) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    const isOwnerOrAdmin = Boolean(req.user && (req.user.role === 'admin' || Number(existingOrder.customer_id) === req.user.id));
    let guestAuthorized = false;
    if (!isOwnerOrAdmin && existingOrder.customer_id == null) {
      const cleanInputPhone = String(phone || '').replace(/\D/g, '');
      const cleanOrderPhone = String(existingOrder.phone || '').replace(/\D/g, '');
      const matchLen = Math.min(cleanOrderPhone.length, 10);
      if (cleanInputPhone.length >= 8 && matchLen >= 8 && cleanOrderPhone.endsWith(cleanInputPhone.slice(-matchLen))) {
        guestAuthorized = true;
      }
    }

    if (!isOwnerOrAdmin && !guestAuthorized) {
      if (!req.user) {
        res.status(401).json({ error: 'Sign in or verify your order phone number to resubmit payment details.' });
        return;
      }
      res.status(403).json({ error: 'You do not have permission to modify this order payment.' });
      return;
    }

    if (!['rejected', 'failed'].includes(existingOrder.payment_status)) {
      res.status(400).json({ error: 'Payment resubmission is only allowed when a payment was rejected or failed.' });
      return;
    }
    if (existingOrder.order_status === 'cancelled' || existingOrder.order_status === 'returned') {
      res.status(400).json({ error: 'Cannot resubmit payment for a cancelled or returned order.' });
      return;
    }

    const targetMethodCode = String(paymentMethod || existingOrder.payment_method).trim().toLowerCase();
    const activeMethod = await db.get<{
      code: string;
      display_name: string;
      payment_type: string;
      is_enabled: number;
      merchant_account?: string;
      account_type?: string;
      bank_details?: string;
    }>('SELECT code, display_name, payment_type, is_enabled, merchant_account, account_type, bank_details FROM payment_methods WHERE code = ?', targetMethodCode);

    if (!activeMethod || Number(activeMethod.is_enabled) !== 1 || activeMethod.payment_type !== 'manual') {
      res.status(400).json({ error: 'Selected manual payment method is unavailable.' });
      return;
    }

    const cfgCheck = validateManualPaymentMethodConfigured(activeMethod);
    if (!cfgCheck.configured) {
      res.status(400).json({ error: cfgCheck.reason || `${activeMethod.display_name} receiving account is not configured yet.` });
      return;
    }

    let cleanSender = String(bkashSenderNumber || '').trim().slice(0, 80);
    if (['bkash', 'nagad', 'rocket'].includes(activeMethod.code)) {
      const normSender = normalizeBdSenderPhone(cleanSender);
      if (!/^01[3-9]\d{8}$/.test(normSender)) {
        res.status(400).json({ error: `Valid 11-digit ${activeMethod.display_name} sender number (e.g. 017XXXXXXXX) is required.` });
        return;
      }
      cleanSender = normSender;
    } else if (cleanSender.length < 4) {
      res.status(400).json({ error: 'Valid sender account number or account title is required.' });
      return;
    }

    const cleanTxId = String(bkashTxId || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{6,40}$/.test(cleanTxId)) {
      res.status(400).json({ error: `Valid Transaction ID / Transfer Reference (6-40 alphanumeric characters) is required for ${activeMethod.display_name}.` });
      return;
    }

    const cleanBankName = String(senderBankName || '').trim().slice(0, 120);
    const cleanNote = String(paymentNote || '').trim().slice(0, 500);
    const livePaySettings = await getAllSettingsMap();
    const cleanReceiptRaw =
      livePaySettings.payment_receipt_upload_enabled === true ? String(paymentReceiptUrl || '').trim() : '';
    let cleanReceiptUrl = '';
    if (cleanReceiptRaw) {
      const m = cleanReceiptRaw.match(/^\/api\/payments\/receipts\/([a-zA-Z0-9._-]+)$/);
      if (!m || !sanitizeReceiptFilename(m[1])) {
        res.status(400).json({ error: 'Invalid receipt reference. Please re-upload your payment screenshot.' });
        return;
      }
      cleanReceiptUrl = `/api/payments/receipts/${m[1]}`;
    }

    const paymentAccountSnapshot = JSON.stringify({
      code: activeMethod.code,
      displayName: activeMethod.display_name,
      accountType: activeMethod.account_type || '',
      merchantAccount: activeMethod.merchant_account || '',
      bankDetails: activeMethod.bank_details || '',
      capturedAt: new Date().toISOString(),
    });

    let createdSubmission: Record<string, unknown> | undefined;
    try {
      await db.transaction(async (tx) => {
        const subRes = await tx.run(
          `INSERT INTO payment_submissions (
             order_id, order_number, user_id, payment_method, expected_amount, submitted_amount, received_amount,
             sender_number, trx_id, trx_id_norm, sender_bank_name, receipt_url, payment_account_snapshot, note, status
           ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
          orderId,
          existingOrder.order_number,
          req.user?.id ?? existingOrder.customer_id ?? null,
          activeMethod.code,
          existingOrder.total_amount,
          existingOrder.total_amount,
          cleanSender,
          cleanTxId,
          cleanTxId,
          cleanBankName,
          cleanReceiptUrl || existingOrder.payment_receipt_url || '',
          paymentAccountSnapshot,
          cleanNote
        );

        await tx.run(
          `UPDATE orders
           SET payment_method = ?, bkash_tx_id = ?, bkash_sender_number = ?, payment_status = 'pending',
               payment_rejection_reason = '', payment_account_snapshot = ?,
               payment_receipt_url = COALESCE(NULLIF(?, ''), payment_receipt_url)
           WHERE id = ?`,
          activeMethod.code,
          cleanTxId,
          cleanSender,
          paymentAccountSnapshot,
          cleanReceiptUrl,
          orderId
        );

        await tx.run(
          "UPDATE payment_transactions SET gateway_code = ?, gateway_trx_id = ?, status = 'pending' WHERE order_id = ? AND tx_type = 'payment'",
          activeMethod.code,
          cleanTxId,
          orderId
        );

        await recordPaymentAuditLog(tx, {
          submissionId: Number(subRes.lastInsertRowid),
          orderId,
          orderNumber: existingOrder.order_number,
          actorId: req.user?.id ?? existingOrder.customer_id ?? null,
          actorName: req.user?.name || existingOrder.customer_name,
          actorRole: req.user ? req.user.role : 'guest',
          action: 'PAYMENT_RESUBMITTED',
          previousStatus: existingOrder.payment_status,
          newStatus: 'pending',
          amount: existingOrder.total_amount,
          details: `Resubmitted ${activeMethod.display_name} · Sender: ${cleanSender} · TrxID: ${cleanTxId}`,
        });

        await tx.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
          'admin',
          `Payment Resubmitted (${existingOrder.order_number})`,
          `${existingOrder.customer_name} resubmitted ${activeMethod.display_name} TrxID ${cleanTxId} for ৳${Number(existingOrder.total_amount).toLocaleString()}.`
        );

        createdSubmission = (await tx.get('SELECT * FROM payment_submissions WHERE id = ?', Number(subRes.lastInsertRowid))) as
          | Record<string, unknown>
          | undefined;
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : '';
      const pgCode = (err as { code?: string })?.code;
      if (pgCode === '23505' || /unique|constraint/i.test(errMsg)) {
        res.status(409).json({
          error: `Transaction ID ${cleanTxId} has already been used for an active or verified payment on ${activeMethod.display_name}.`,
        });
        return;
      }
      throw err;
    }

    const updatedOrder = (await db.get('SELECT * FROM orders WHERE id = ?', orderId)) as Record<string, unknown>;
    broadcastOrderChange({
      orderId,
      orderNumber: existingOrder.order_number,
      orderStatus: String(updatedOrder.order_status),
      paymentStatus: String(updatedOrder.payment_status),
      customerId: updatedOrder.customer_id ? Number(updatedOrder.customer_id) : null,
      storeIds: await getOrderStoreIds(orderId),
    });

    res.status(201).json({ ok: true, order: updatedOrder, submission: createdSubmission });
  }));

  router.get('/admin/payments/center', requireAdminPermission('payments'), asyncHandler(async (req, res) => {
    const status = String(req.query.status || 'all').trim().toLowerCase();
    const method = String(req.query.method || 'all').trim().toLowerCase();
    const q = String(req.query.q || '').trim().toLowerCase();
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();

    const conditions: string[] = [];
    const params: unknown[] = [];
    if (status && status !== 'all') {
      conditions.push('ps.status = ?');
      params.push(status);
    }
    if (method && method !== 'all') {
      conditions.push('ps.payment_method = ?');
      params.push(method);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      conditions.push('ps.created_at >= ?');
      params.push(dateFrom);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      conditions.push('ps.created_at <= ?');
      params.push(`${dateTo}~`);
    }
    if (q) {
      const like = `%${q}%`;
      conditions.push(
        '(LOWER(ps.order_number) LIKE ? OR LOWER(ps.trx_id) LIKE ? OR LOWER(ps.sender_number) LIKE ? OR LOWER(o.customer_name) LIKE ? OR LOWER(o.phone) LIKE ?)'
      );
      params.push(like, like, like, like, like);
    }
    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [submissionsRaw, trxCountsRaw, codOrders, auditLogs, allSubsStats, allCodStats] = await Promise.all([
      db.all<Record<string, unknown>>(
        `SELECT ps.*, o.customer_name, o.phone as customer_phone, o.order_status, o.payment_status as order_payment_status,
                o.cod_status, o.total_amount as order_total_amount, o.payment_rejection_reason as order_rejection_reason
         FROM payment_submissions ps
         JOIN orders o ON o.id = ps.order_id
         ${whereSql}
         ORDER BY CASE WHEN ps.status IN ('pending', 'under_review', 'refund_pending') THEN 0 ELSE 1 END, ps.id DESC
         LIMIT 250`,
        ...params
      ),
      db.all<{ payment_method: string; trx_id_norm: string; c: number }>(
        "SELECT payment_method, trx_id_norm, COUNT(*) as c FROM payment_submissions WHERE trx_id_norm != '' GROUP BY payment_method, trx_id_norm HAVING COUNT(*) > 1"
      ),
      db.all<Record<string, unknown>>(
        `SELECT id, order_number, customer_id, customer_name, phone, division, district, total_amount,
                payment_status, order_status, cod_status, cod_collected_amount, cod_collected_by,
                cod_collected_at, cod_reconciled_at, cod_note, created_at
         FROM orders
         WHERE payment_method = 'cod'
         ORDER BY CASE WHEN cod_status IN ('pending', 'collected') AND order_status != 'cancelled' THEN 0 ELSE 1 END, id DESC
         LIMIT 200`
      ),
      db.all<Record<string, unknown>>('SELECT * FROM payment_audit_logs ORDER BY id DESC LIMIT 150'),
      db.all<{ status: string; cnt: number; expected_sum: number; received_sum: number }>(
        'SELECT status, COUNT(*) as cnt, COALESCE(SUM(expected_amount), 0) as expected_sum, COALESCE(SUM(received_amount), 0) as received_sum FROM payment_submissions GROUP BY status'
      ),
      db.all<{ cod_status: string; cnt: number; total_sum: number; collected_sum: number }>(
        "SELECT cod_status, COUNT(*) as cnt, COALESCE(SUM(total_amount), 0) as total_sum, COALESCE(SUM(cod_collected_amount), 0) as collected_sum FROM orders WHERE payment_method = 'cod' AND order_status != 'cancelled' GROUP BY cod_status"
      ),
    ]);

    const dupMap = new Map<string, number>();
    for (const r of trxCountsRaw) {
      dupMap.set(`${r.payment_method}:${r.trx_id_norm}`, Number(r.c || 0));
    }
    const submissions = submissionsRaw.map((s) => ({
      ...s,
      duplicate_count: s.trx_id_norm ? dupMap.get(`${s.payment_method}:${s.trx_id_norm}`) || 1 : 0,
    }));

    const summary = {
      pendingSubmissions: 0,
      underReviewSubmissions: 0,
      verifiedSubmissions: 0,
      rejectedSubmissions: 0,
      refundPendingSubmissions: 0,
      refundedSubmissions: 0,
      pendingAmount: 0,
      verifiedAmount: 0,
      codPendingCount: 0,
      codCollectedCount: 0,
      codReconciledCount: 0,
      codPendingAmount: 0,
      codCollectedAmount: 0,
      codReconciledAmount: 0,
    };

    for (const r of allSubsStats) {
      if (r.status === 'pending') {
        summary.pendingSubmissions = Number(r.cnt || 0);
        summary.pendingAmount += Number(r.expected_sum || 0);
      } else if (r.status === 'under_review') {
        summary.underReviewSubmissions = Number(r.cnt || 0);
        summary.pendingAmount += Number(r.expected_sum || 0);
      } else if (r.status === 'verified') {
        summary.verifiedSubmissions = Number(r.cnt || 0);
        summary.verifiedAmount = Number(r.received_sum || r.expected_sum || 0);
      } else if (r.status === 'rejected') {
        summary.rejectedSubmissions = Number(r.cnt || 0);
      } else if (r.status === 'refund_pending') {
        summary.refundPendingSubmissions = Number(r.cnt || 0);
      } else if (r.status === 'refunded') {
        summary.refundedSubmissions = Number(r.cnt || 0);
      }
    }
    for (const r of allCodStats) {
      if (r.cod_status === 'pending') {
        summary.codPendingCount = Number(r.cnt || 0);
        summary.codPendingAmount = Number(r.total_sum || 0);
      } else if (r.cod_status === 'collected') {
        summary.codCollectedCount = Number(r.cnt || 0);
        summary.codCollectedAmount = Number(r.collected_sum || r.total_sum || 0);
      } else if (r.cod_status === 'reconciled') {
        summary.codReconciledCount = Number(r.cnt || 0);
        summary.codReconciledAmount = Number(r.collected_sum || r.total_sum || 0);
      }
    }

    res.json({ submissions, codOrders, auditLogs, summary });
  }));

  router.post('/admin/payments/:submissionId/verify', requireAdminPermission('payments'), asyncHandler(async (req, res) => {
    const submissionId = parsePositiveIntId(req.params.submissionId);
    if (!submissionId) {
      res.status(400).json({ error: 'Invalid payment submission ID.' });
      return;
    }

    const { receivedAmount, allowMismatch = false, note = '' } = (req.body || {}) as {
      receivedAmount?: number;
      allowMismatch?: boolean;
      note?: string;
    };
    const cleanNote = String(note || '').trim().slice(0, 500);
    const liveSettings = await getAllSettingsMap();
    let updatedOrder: Record<string, unknown> | undefined;

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const sub = (await tx.get(`SELECT * FROM payment_submissions WHERE id = ?${lockClause}`, submissionId)) as
        | {
            id: number;
            order_id: number;
            order_number: string;
            payment_method: string;
            expected_amount: number;
            trx_id: string;
            status: string;
          }
        | undefined;
      if (!sub) throw new ExtendedHttpError(404, 'Payment submission not found.');
      if (!['pending', 'under_review'].includes(sub.status)) {
        throw new ExtendedHttpError(409, `Submission is already ${sub.status}.`);
      }

      const ord = (await tx.get(`SELECT * FROM orders WHERE id = ?${lockClause}`, sub.order_id)) as
        | { id: number; order_number: string; customer_id: number | null; order_status: string; payment_status: string }
        | undefined;
      if (!ord) throw new ExtendedHttpError(404, 'Linked order not found.');
      if (ord.order_status === 'cancelled') {
        throw new ExtendedHttpError(409, 'Cannot verify payment for a cancelled order.');
      }

      const verifiedAmt =
        receivedAmount !== undefined && Number.isFinite(Number(receivedAmount))
          ? Math.round(Number(receivedAmount))
          : Math.round(Number(sub.expected_amount));
      if (verifiedAmt <= 0) {
        throw new ExtendedHttpError(400, 'Received amount must be greater than zero.');
      }
      if (verifiedAmt !== Math.round(Number(sub.expected_amount)) && (!allowMismatch || cleanNote.length < 4)) {
        throw new ExtendedHttpError(
          409,
          `Amount mismatch: expected ৳${sub.expected_amount}, received ৳${verifiedAmt}. Enable mismatch override and provide an admin note (min 4 chars).`
        );
      }

      await tx.run(
        `UPDATE payment_submissions
         SET status = 'verified', received_amount = ?, note = COALESCE(NULLIF(?, ''), note),
             verified_by = ?, verified_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ?`,
        verifiedAmt,
        cleanNote,
        req.user!.name,
        submissionId
      );

      await tx.run(
        `UPDATE orders
         SET payment_status = 'verified', payment_verified_at = datetime('now'), payment_rejection_reason = '',
             order_status = CASE WHEN order_status = 'pending' THEN 'confirmed' ELSE order_status END
         WHERE id = ?`,
        sub.order_id
      );

      await tx.run(
        `UPDATE payment_transactions
         SET status = 'verified', gateway_trx_id = COALESCE(NULLIF(?, ''), gateway_trx_id),
             verified_at = datetime('now')
         WHERE order_id = ? AND tx_type = 'payment'`,
        sub.trx_id,
        sub.order_id
      );

      await recordOrderSellerLedgerCredit(tx, sub.order_id, sub.order_number, `Admin verified ${sub.payment_method} payment`);
      await awardOrderCompletionLoyalty(tx, sub.order_id, liveSettings);
      await recordPaymentAuditLog(tx, {
        submissionId,
        orderId: sub.order_id,
        orderNumber: sub.order_number,
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: 'admin',
        action: 'PAYMENT_VERIFIED',
        previousStatus: sub.status,
        newStatus: 'verified',
        amount: verifiedAmt,
        details: `Verified ${sub.payment_method} TrxID ${sub.trx_id} · Received ৳${verifiedAmt}${cleanNote ? ` · Note: ${cleanNote}` : ''}`,
      });

      if (ord.customer_id) {
        await tx.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
          ord.customer_id,
          'customer',
          `Payment Verified (${sub.order_number})`,
          `Your ${sub.payment_method.toUpperCase()} payment of ৳${verifiedAmt.toLocaleString()} (TrxID: ${sub.trx_id}) has been verified.`
        );
      }

      updatedOrder = (await tx.get('SELECT * FROM orders WHERE id = ?', sub.order_id)) as Record<string, unknown>;
    });

    if (updatedOrder) {
      await recalculateRanksForOrder(Number(updatedOrder.id));
      broadcastOrderChange({
        orderId: Number(updatedOrder.id),
        orderNumber: String(updatedOrder.order_number),
        orderStatus: String(updatedOrder.order_status),
        paymentStatus: String(updatedOrder.payment_status),
        customerId: updatedOrder.customer_id ? Number(updatedOrder.customer_id) : null,
        storeIds: await getOrderStoreIds(Number(updatedOrder.id)),
      });
    }

    await logActivity(req.user!.id, req.user!.name, 'admin', 'PAYMENT_SUBMISSION_VERIFIED', 'payment_submission', String(submissionId), cleanNote);
    res.json({ ok: true, order: updatedOrder });
  }));

  router.post('/admin/payments/:submissionId/reject', requireAdminPermission('payments'), asyncHandler(async (req, res) => {
    const submissionId = parsePositiveIntId(req.params.submissionId);
    if (!submissionId) {
      res.status(400).json({ error: 'Invalid payment submission ID.' });
      return;
    }
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    if (reason.length < 4) {
      res.status(400).json({ error: 'Rejection reason (min 4 characters) is required so the customer knows what to fix.' });
      return;
    }

    let updatedOrder: Record<string, unknown> | undefined;

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const sub = (await tx.get(`SELECT * FROM payment_submissions WHERE id = ?${lockClause}`, submissionId)) as
        | {
            id: number;
            order_id: number;
            order_number: string;
            payment_method: string;
            expected_amount: number;
            trx_id: string;
            status: string;
          }
        | undefined;
      if (!sub) throw new ExtendedHttpError(404, 'Payment submission not found.');
      if (!['pending', 'under_review'].includes(sub.status)) {
        throw new ExtendedHttpError(409, `Cannot reject a payment submission that is already ${sub.status}.`);
      }

      const ord = (await tx.get(`SELECT * FROM orders WHERE id = ?${lockClause}`, sub.order_id)) as
        | { id: number; order_number: string; customer_id: number | null; payment_status: string }
        | undefined;
      if (!ord) throw new ExtendedHttpError(404, 'Linked order not found.');

      await tx.run(
        `UPDATE payment_submissions
         SET status = 'rejected', rejection_reason = ?, verified_by = ?, updated_at = datetime('now')
         WHERE id = ?`,
        reason,
        req.user!.name,
        submissionId
      );

      await tx.run(
        "UPDATE orders SET payment_status = 'rejected', payment_rejection_reason = ? WHERE id = ?",
        reason,
        sub.order_id
      );

      await tx.run(
        "UPDATE payment_transactions SET status = 'failed' WHERE order_id = ? AND tx_type = 'payment'",
        sub.order_id
      );

      await recordPaymentAuditLog(tx, {
        submissionId,
        orderId: sub.order_id,
        orderNumber: sub.order_number,
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: 'admin',
        action: 'PAYMENT_REJECTED',
        previousStatus: sub.status,
        newStatus: 'rejected',
        amount: sub.expected_amount,
        details: `Rejected ${sub.payment_method} TrxID ${sub.trx_id} · Reason: ${reason}`,
      });

      if (ord.customer_id) {
        await tx.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
          ord.customer_id,
          'customer',
          `Payment Rejected (${sub.order_number})`,
          `Your ${sub.payment_method.toUpperCase()} payment submission was rejected: ${reason}. Open My Orders to resubmit a valid Transaction ID or receipt.`
        );
      }

      updatedOrder = (await tx.get('SELECT * FROM orders WHERE id = ?', sub.order_id)) as Record<string, unknown>;
    });

    if (updatedOrder) {
      broadcastOrderChange({
        orderId: Number(updatedOrder.id),
        orderNumber: String(updatedOrder.order_number),
        orderStatus: String(updatedOrder.order_status),
        paymentStatus: String(updatedOrder.payment_status),
        customerId: updatedOrder.customer_id ? Number(updatedOrder.customer_id) : null,
        storeIds: await getOrderStoreIds(Number(updatedOrder.id)),
      });
    }

    await logActivity(req.user!.id, req.user!.name, 'admin', 'PAYMENT_SUBMISSION_REJECTED', 'payment_submission', String(submissionId), reason);
    res.json({ ok: true, order: updatedOrder });
  }));

  router.post('/admin/payments/:submissionId/review', requireAdminPermission('payments'), asyncHandler(async (req, res) => {
    const submissionId = parsePositiveIntId(req.params.submissionId);
    if (!submissionId) {
      res.status(400).json({ error: 'Invalid payment submission ID.' });
      return;
    }
    const cleanNote = String(req.body?.note || '').trim().slice(0, 500);
    let updatedOrder: Record<string, unknown> | undefined;

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const sub = (await tx.get(`SELECT * FROM payment_submissions WHERE id = ?${lockClause}`, submissionId)) as
        | { id: number; order_id: number; order_number: string; payment_method: string; expected_amount: number; trx_id: string; status: string }
        | undefined;
      if (!sub) throw new ExtendedHttpError(404, 'Payment submission not found.');
      if (sub.status !== 'pending') {
        throw new ExtendedHttpError(409, `Only pending submissions can be placed under review (currently ${sub.status}).`);
      }

      const ord = (await tx.get(`SELECT * FROM orders WHERE id = ?${lockClause}`, sub.order_id)) as
        | { id: number; order_number: string; customer_id: number | null; order_status: string; payment_status: string }
        | undefined;
      if (!ord) throw new ExtendedHttpError(404, 'Linked order not found.');

      await tx.run(
        `UPDATE payment_submissions
         SET status = 'under_review', note = COALESCE(NULLIF(?, ''), note),
             verified_by = ?, updated_at = datetime('now')
         WHERE id = ?`,
        cleanNote,
        req.user!.name,
        submissionId
      );
      await tx.run("UPDATE orders SET payment_status = 'under_review' WHERE id = ?", sub.order_id);

      await recordPaymentAuditLog(tx, {
        submissionId,
        orderId: sub.order_id,
        orderNumber: sub.order_number,
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: 'admin',
        action: 'PAYMENT_UNDER_REVIEW',
        previousStatus: sub.status,
        newStatus: 'under_review',
        amount: sub.expected_amount,
        details: `Placed ${sub.payment_method} TrxID ${sub.trx_id} under manual review${cleanNote ? ` · Note: ${cleanNote}` : ''}`,
      });

      if (ord.customer_id) {
        await tx.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
          ord.customer_id,
          'customer',
          `Payment Under Review (${sub.order_number})`,
          `Your ${sub.payment_method.toUpperCase()} TrxID ${sub.trx_id} is currently under verification review by NEXORA Finance.`
        );
      }
      updatedOrder = (await tx.get('SELECT * FROM orders WHERE id = ?', sub.order_id)) as Record<string, unknown>;
    });

    if (updatedOrder) {
      broadcastOrderChange({
        orderId: Number(updatedOrder.id),
        orderNumber: String(updatedOrder.order_number),
        orderStatus: String(updatedOrder.order_status),
        paymentStatus: String(updatedOrder.payment_status),
        customerId: updatedOrder.customer_id ? Number(updatedOrder.customer_id) : null,
        storeIds: await getOrderStoreIds(Number(updatedOrder.id)),
      });
    }

    await logActivity(req.user!.id, req.user!.name, 'admin', 'PAYMENT_SUBMISSION_UNDER_REVIEW', 'payment_submission', String(submissionId), cleanNote);
    res.json({ ok: true, order: updatedOrder });
  }));

  router.post('/admin/payments/:submissionId/refund-pending', requireAdminPermission('payments'), asyncHandler(async (req, res) => {
    const submissionId = parsePositiveIntId(req.params.submissionId);
    if (!submissionId) {
      res.status(400).json({ error: 'Invalid payment submission ID.' });
      return;
    }
    const reason = String(req.body?.reason || '').trim().slice(0, 400);
    if (reason.length < 4) {
      res.status(400).json({ error: 'Refund reason (min 4 characters) is required.' });
      return;
    }
    let updatedOrder: Record<string, unknown> | undefined;

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const sub = (await tx.get(`SELECT * FROM payment_submissions WHERE id = ?${lockClause}`, submissionId)) as
        | { id: number; order_id: number; order_number: string; payment_method: string; expected_amount: number; received_amount: number; trx_id: string; status: string }
        | undefined;
      if (!sub) throw new ExtendedHttpError(404, 'Payment submission not found.');
      if (!['pending', 'under_review', 'verified'].includes(sub.status)) {
        throw new ExtendedHttpError(409, `Cannot mark ${sub.status} submission as refund pending.`);
      }

      const ord = (await tx.get(`SELECT * FROM orders WHERE id = ?${lockClause}`, sub.order_id)) as
        | { id: number; order_number: string; customer_id: number | null; order_status: string; payment_status: string }
        | undefined;
      if (!ord) throw new ExtendedHttpError(404, 'Linked order not found.');

      const refundAmt = Math.max(0, Number(sub.received_amount || sub.expected_amount || 0));
      await tx.run(
        "UPDATE payment_submissions SET status = 'refund_pending', note = ?, updated_at = datetime('now') WHERE id = ?",
        reason,
        submissionId
      );
      await tx.run("UPDATE orders SET payment_status = 'refund_pending' WHERE id = ?", sub.order_id);

      await recordPaymentAuditLog(tx, {
        submissionId,
        orderId: sub.order_id,
        orderNumber: sub.order_number,
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: 'admin',
        action: 'PAYMENT_REFUND_PENDING',
        previousStatus: sub.status,
        newStatus: 'refund_pending',
        amount: refundAmt,
        details: `Marked refund pending (৳${refundAmt}) · Reason: ${reason}`,
      });

      if (ord.customer_id) {
        await tx.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
          ord.customer_id,
          'customer',
          `Refund Initiated (${sub.order_number})`,
          `Your refund of ৳${refundAmt.toLocaleString()} for order ${sub.order_number} is queued for payout (${reason}).`
        );
      }
      updatedOrder = (await tx.get('SELECT * FROM orders WHERE id = ?', sub.order_id)) as Record<string, unknown>;
    });

    if (updatedOrder) {
      broadcastOrderChange({
        orderId: Number(updatedOrder.id),
        orderNumber: String(updatedOrder.order_number),
        orderStatus: String(updatedOrder.order_status),
        paymentStatus: String(updatedOrder.payment_status),
        customerId: updatedOrder.customer_id ? Number(updatedOrder.customer_id) : null,
        storeIds: await getOrderStoreIds(Number(updatedOrder.id)),
      });
    }

    await logActivity(req.user!.id, req.user!.name, 'admin', 'PAYMENT_SUBMISSION_REFUND_PENDING', 'payment_submission', String(submissionId), reason);
    res.json({ ok: true, order: updatedOrder });
  }));

  router.post('/admin/payments/:submissionId/refund', requireAdminPermission('payments'), asyncHandler(async (req, res) => {
    const submissionId = parsePositiveIntId(req.params.submissionId);
    if (!submissionId) {
      res.status(400).json({ error: 'Invalid payment submission ID.' });
      return;
    }
    const reason = String(req.body?.reason || '').trim().slice(0, 400);
    if (reason.length < 4) {
      res.status(400).json({ error: 'Refund reason (min 4 characters) is required.' });
      return;
    }

    const restoredProductIds: number[] = [];
    let updatedOrder: Record<string, unknown> | undefined;

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const sub = (await tx.get(`SELECT * FROM payment_submissions WHERE id = ?${lockClause}`, submissionId)) as
        | {
            id: number;
            order_id: number;
            order_number: string;
            payment_method: string;
            expected_amount: number;
            received_amount: number;
            trx_id: string;
            status: string;
          }
        | undefined;
      if (!sub) throw new ExtendedHttpError(404, 'Payment submission not found.');
      if (sub.status === 'refunded') {
        throw new ExtendedHttpError(409, 'Payment submission is already refunded.');
      }
      if (sub.status === 'rejected') {
        throw new ExtendedHttpError(400, 'Rejected uncollected submissions cannot be refunded.');
      }

      const ord = (await tx.get(`SELECT * FROM orders WHERE id = ?${lockClause}`, sub.order_id)) as
        | Record<string, unknown>
        | undefined;
      if (!ord) throw new ExtendedHttpError(404, 'Linked order not found.');

      const refundAmt = Math.max(0, Number(sub.received_amount || sub.expected_amount || ord.total_amount || 0));

      await tx.run(
        "UPDATE payment_submissions SET status = 'refunded', note = ?, updated_at = datetime('now') WHERE id = ?",
        reason,
        submissionId
      );

      if (ord.order_status !== 'cancelled' && ord.order_status !== 'returned' && ord.payment_status !== 'refunded') {
        const items = (await tx.all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', sub.order_id)) as Array<{
          product_id: number;
          quantity: number;
        }>;
        for (const it of items) {
          await tx.run("UPDATE products SET stock_qty = stock_qty + ?, updated_at = datetime('now') WHERE id = ?", it.quantity, it.product_id);
          restoredProductIds.push(it.product_id);
        }
      }

      const earnedPts = Number(ord.loyalty_points_earned || 0);
      if (ord.customer_id && earnedPts > 0) {
        await creditLoyaltyPoints(tx, {
          userId: Number(ord.customer_id),
          orderId: sub.order_id,
          delta: -earnedPts,
          reason: `Reversed points from refunded order ${sub.order_number}`,
        });
        await tx.run('UPDATE orders SET loyalty_points_earned = 0 WHERE id = ?', sub.order_id);
      }

      await recordOrderSellerLedgerRefundDebit(tx, sub.order_id, sub.order_number, reason);
      await tx.run("UPDATE payment_transactions SET status = 'refunded' WHERE order_id = ? AND tx_type = 'payment'", sub.order_id);
      await tx.run(
        `INSERT INTO payment_transactions (order_id, gateway_code, tx_type, amount, currency, merchant_invoice, gateway_trx_id, status, raw_payload, verified_at)
         VALUES (?, ?, 'refund', ?, 'BDT', ?, ?, 'refunded', ?, datetime('now'))`,
        sub.order_id,
        sub.payment_method,
        refundAmt,
        sub.order_number,
        `MAN-REF-${submissionId}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        JSON.stringify({ submissionId, reason })
      );

      await tx.run("UPDATE orders SET payment_status = 'refunded', order_status = 'returned' WHERE id = ?", sub.order_id);
      await tx.run("UPDATE return_requests SET status = 'refunded' WHERE order_id = ? AND status IN ('pending', 'approved')", sub.order_id);

      await recordPaymentAuditLog(tx, {
        submissionId,
        orderId: sub.order_id,
        orderNumber: sub.order_number,
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: 'admin',
        action: 'PAYMENT_REFUNDED',
        previousStatus: sub.status,
        newStatus: 'refunded',
        amount: refundAmt,
        details: `Refunded ৳${refundAmt} · Reason: ${reason}`,
      });

      if (ord.customer_id) {
        await tx.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
          ord.customer_id,
          'customer',
          `Refund Recorded (${sub.order_number})`,
          `৳${refundAmt.toLocaleString()} refund recorded by NEXORA Admin (${reason}).`
        );
      }
      updatedOrder = (await tx.get('SELECT * FROM orders WHERE id = ?', sub.order_id)) as Record<string, unknown>;
    });

    if (updatedOrder) {
      broadcastOrderChange({
        orderId: Number(updatedOrder.id),
        orderNumber: String(updatedOrder.order_number),
        orderStatus: String(updatedOrder.order_status),
        paymentStatus: String(updatedOrder.payment_status),
        customerId: updatedOrder.customer_id ? Number(updatedOrder.customer_id) : null,
        storeIds: await getOrderStoreIds(Number(updatedOrder.id)),
      });
    }
    for (const pid of restoredProductIds) {
      const p = await fetchEnrichedProductById(pid);
      if (p) broadcastProductEvent('product:updated', { product: p }, { status: String(p.status) });
    }

    await logActivity(req.user!.id, req.user!.name, 'admin', 'PAYMENT_SUBMISSION_REFUNDED', 'payment_submission', String(submissionId), reason);
    res.json({ ok: true, order: updatedOrder });
  }));

  router.post('/admin/orders/:id/cod-reconcile', requireAdminPermission('payments'), asyncHandler(async (req, res) => {
    const orderId = parsePositiveIntId(req.params.id);
    if (!orderId) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }

    const { codStatus, collectedAmount, allowMismatch = false, codNote = '' } = (req.body || {}) as {
      codStatus?: 'collected' | 'reconciled';
      collectedAmount?: number;
      allowMismatch?: boolean;
      codNote?: string;
    };
    if (!codStatus || !['collected', 'reconciled'].includes(codStatus)) {
      res.status(400).json({ error: "Valid codStatus ('collected' or 'reconciled') is required." });
      return;
    }

    const cleanNote = String(codNote || '').trim().slice(0, 500);
    const liveSettings = await getAllSettingsMap();
    let updatedOrder: Record<string, unknown> | undefined;

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const ord = (await tx.get(`SELECT * FROM orders WHERE id = ?${lockClause}`, orderId)) as
        | {
            id: number;
            order_number: string;
            customer_id: number | null;
            payment_method: string;
            payment_status: string;
            order_status: string;
            total_amount: number;
            cod_status: string;
            cod_collected_amount: number;
            cod_collected_by: string;
            cod_collected_at: string;
          }
        | undefined;
      if (!ord) throw new ExtendedHttpError(404, 'Order not found.');
      if (ord.payment_method !== 'cod') {
        throw new ExtendedHttpError(400, 'COD reconciliation only applies to Cash on Delivery orders.');
      }
      if (ord.order_status === 'cancelled' || ord.order_status === 'returned' || ord.payment_status === 'refunded') {
        throw new ExtendedHttpError(409, 'Cannot collect or reconcile a cancelled, returned, or refunded COD order.');
      }

      const amt =
        collectedAmount !== undefined && Number.isFinite(Number(collectedAmount))
          ? Math.round(Number(collectedAmount))
          : Math.round(Number(ord.cod_collected_amount || ord.total_amount));

      if (amt <= 0) {
        throw new ExtendedHttpError(400, 'Collected COD amount must be greater than zero.');
      }
      if (amt !== Math.round(Number(ord.total_amount)) && (!allowMismatch || cleanNote.length < 4)) {
        throw new ExtendedHttpError(
          409,
          `COD amount mismatch: expected ৳${ord.total_amount}, entered ৳${amt}. Enable mismatch override with a note.`
        );
      }

      if (codStatus === 'collected') {
        await tx.run(
          `UPDATE orders
           SET cod_status = 'collected', cod_collected_amount = ?, cod_collected_by = ?,
               cod_collected_at = datetime('now'), cod_note = COALESCE(NULLIF(?, ''), cod_note),
               order_status = CASE WHEN order_status IN ('pending', 'confirmed', 'processing', 'packed', 'shipped') THEN 'delivered' ELSE order_status END
           WHERE id = ?`,
          amt,
          req.user!.name,
          cleanNote,
          orderId
        );
        await recordPaymentAuditLog(tx, {
          orderId,
          orderNumber: ord.order_number,
          actorId: req.user!.id,
          actorName: req.user!.name,
          actorRole: 'admin',
          action: 'COD_COLLECTED',
          previousStatus: ord.cod_status,
          newStatus: 'collected',
          amount: amt,
          details: `COD cash ৳${amt} marked collected by ${req.user!.name}${cleanNote ? ` · ${cleanNote}` : ''}`,
        });
      } else {
        await tx.run(
          `UPDATE orders
           SET cod_status = 'reconciled',
               cod_collected_amount = ?,
               cod_collected_by = CASE WHEN cod_collected_by = '' THEN ? ELSE cod_collected_by END,
               cod_collected_at = CASE WHEN cod_collected_at = '' THEN datetime('now') ELSE cod_collected_at END,
               cod_reconciled_at = datetime('now'),
               cod_note = COALESCE(NULLIF(?, ''), cod_note),
               payment_status = 'verified',
               payment_verified_at = datetime('now'),
               order_status = CASE WHEN order_status IN ('pending', 'confirmed', 'processing', 'packed', 'shipped') THEN 'delivered' ELSE order_status END
           WHERE id = ?`,
          amt,
          req.user!.name,
          cleanNote,
          orderId
        );
        await recordOrderSellerLedgerCredit(tx, orderId, ord.order_number, 'COD cash reconciled by Admin');
        await awardOrderCompletionLoyalty(tx, orderId, liveSettings);
        await recordPaymentAuditLog(tx, {
          orderId,
          orderNumber: ord.order_number,
          actorId: req.user!.id,
          actorName: req.user!.name,
          actorRole: 'admin',
          action: 'COD_RECONCILED',
          previousStatus: ord.cod_status,
          newStatus: 'reconciled',
          amount: amt,
          details: `COD ৳${amt} reconciled & settled${cleanNote ? ` · ${cleanNote}` : ''}`,
        });
        if (ord.customer_id) {
          await tx.run(
            'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
            ord.customer_id,
            'customer',
            `COD Payment Confirmed (${ord.order_number})`,
            `Cash collection of ৳${amt.toLocaleString()} for order ${ord.order_number} has been confirmed.`
          );
        }
      }

      updatedOrder = (await tx.get('SELECT * FROM orders WHERE id = ?', orderId)) as Record<string, unknown>;
    });

    if (updatedOrder) {
      broadcastOrderChange({
        orderId,
        orderNumber: String(updatedOrder.order_number),
        orderStatus: String(updatedOrder.order_status),
        paymentStatus: String(updatedOrder.payment_status),
        customerId: updatedOrder.customer_id ? Number(updatedOrder.customer_id) : null,
        storeIds: await getOrderStoreIds(orderId),
      });
    }

    await logActivity(req.user!.id, req.user!.name, 'admin', `COD_${codStatus.toUpperCase()}`, 'order', String(orderId), cleanNote);
    res.json({ ok: true, order: updatedOrder });
  }));

  router.get('/admin/payments/export-csv', requireAdminPermission('payments'), asyncHandler(async (_req, res) => {
    const rows = await db.all<Record<string, unknown>>(
      `SELECT ps.id, ps.order_number, o.customer_name, o.phone, ps.payment_method, ps.expected_amount,
              ps.submitted_amount, ps.received_amount, ps.sender_number, ps.trx_id, ps.sender_bank_name,
              ps.status, ps.rejection_reason, ps.verified_by, ps.verified_at, ps.created_at
       FROM payment_submissions ps
       JOIN orders o ON o.id = ps.order_id
       ORDER BY ps.id DESC`
    );
    const headers = [
      'Submission ID',
      'Order Number',
      'Customer',
      'Phone',
      'Method',
      'Expected BDT',
      'Submitted BDT',
      'Received BDT',
      'Sender',
      'TrxID',
      'Sender Bank',
      'Status',
      'Rejection Reason',
      'Verified By',
      'Verified At',
      'Submitted At',
    ];
    const lines = [headers.join(',')];
    for (const r of rows) {
      lines.push(
        [
          r.id,
          r.order_number,
          r.customer_name,
          r.phone,
          r.payment_method,
          r.expected_amount,
          r.submitted_amount,
          r.received_amount,
          r.sender_number,
          r.trx_id,
          r.sender_bank_name,
          r.status,
          r.rejection_reason,
          r.verified_by,
          r.verified_at,
          r.created_at,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="nexora-payment-submissions.csv"');
    res.send(`\uFEFF${lines.join('\r\n')}`);
  }));
}

