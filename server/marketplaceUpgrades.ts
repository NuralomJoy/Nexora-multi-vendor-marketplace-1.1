import crypto from 'crypto';
import { db, type DbExecutor } from './db.ts';

export type SellerRankName =
  | 'Bronze Seller'
  | 'Silver Seller'
  | 'Gold Seller'
  | 'Platinum Seller'
  | 'Diamond Seller';

export interface SellerRankRule {
  rank: SellerRankName;
  level: number;
  minSalesBdt: number;
  minOrders: number;
  minRating: number;
  maxCancellationRate: number;
  badgeColor: string;
  perks: string[];
}

export const SELLER_RANK_TIERS: SellerRankRule[] = [
  {
    rank: 'Bronze Seller',
    level: 1,
    minSalesBdt: 0,
    minOrders: 0,
    minRating: 0,
    maxCancellationRate: 100,
    badgeColor: '#B45309',
    perks: ['Verified Storefront Access', 'Standard Payout Schedule', 'Seller AI Support'],
  },
  {
    rank: 'Silver Seller',
    level: 2,
    minSalesBdt: 50000,
    minOrders: 10,
    minRating: 3.5,
    maxCancellationRate: 15,
    badgeColor: '#64748B',
    perks: ['Silver Store Badge', 'Priority Catalog Review', 'Eligible for Silver Mystery Box'],
  },
  {
    rank: 'Gold Seller',
    level: 3,
    minSalesBdt: 150000,
    minOrders: 30,
    minRating: 4.0,
    maxCancellationRate: 10,
    badgeColor: '#D97706',
    perks: ['Gold Store Badge', 'Featured Campaign Access', 'Eligible for Gold Champions Box'],
  },
  {
    rank: 'Platinum Seller',
    level: 4,
    minSalesBdt: 350000,
    minOrders: 75,
    minRating: 4.3,
    maxCancellationRate: 7,
    badgeColor: '#0284C7',
    perks: ['Platinum Store Badge', 'Faster Escrow Clearance', 'Exclusive Platinum Rewards'],
  },
  {
    rank: 'Diamond Seller',
    level: 5,
    minSalesBdt: 750000,
    minOrders: 150,
    minRating: 4.6,
    maxCancellationRate: 5,
    badgeColor: '#0755E9',
    perks: ['Diamond Elite Badge', 'Homepage Flagship Spotlight', 'Diamond Mystery Box & Trophy'],
  },
];

export function getRankLevel(rank: string): number {
  const found = SELLER_RANK_TIERS.find((r) => r.rank === rank);
  return found ? found.level : 1;
}

export interface SellerMetricsSnapshot {
  storeId: number;
  storeName: string;
  sellerId: number;
  sellerName: string;
  currentRank: SellerRankName;
  completedSalesBdt: number;
  successfulOrders: number;
  totalOrders: number;
  cancelledOrders: number;
  returnedOrders: number;
  fraudExcludedOrders: number;
  approvedProducts: number;
  avgRating: number;
  reviewCount: number;
  cancellationRate: number;
  deliveryPerformanceRate: number;
  responseRate: number;
  nextRank: SellerRankRule | null;
  progressPercent: number;
  remainingSalesBdt: number;
  remainingOrders: number;
}

export async function recalculateSellerRank(
  storeId: number,
  exec: DbExecutor = db
): Promise<SellerMetricsSnapshot | null> {
  const store = await exec.get<{
    id: number;
    owner_user_id: number;
    name: string;
    seller_rank: string;
    rating_avg: number;
  }>('SELECT id, owner_user_id, name, seller_rank, rating_avg FROM stores WHERE id = ?', storeId);
  if (!store) return null;

  const owner = await exec.get<{ name: string }>('SELECT name FROM users WHERE id = ?', store.owner_user_id);

  // Per-order aggregation scoped ONLY to this store's order items
  const orderStats = (await exec.all<{
    order_id: number;
    order_status: string;
    payment_status: string;
    payment_method: string;
    store_line_total: number;
    has_packed_or_shipped: number;
    fraud_blocked: number;
  }>(
    `SELECT o.id as order_id,
            o.order_status,
            o.payment_status,
            o.payment_method,
            COALESCE(SUM(oi.line_total), 0) as store_line_total,
            MAX(CASE WHEN oi.fulfillment_status IN ('packed', 'shipped', 'delivered') THEN 1 ELSE 0 END) as has_packed_or_shipped,
            MAX(CASE WHEN fa.id IS NOT NULL THEN 1 ELSE 0 END) as fraud_blocked
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     LEFT JOIN fraud_alerts fa ON fa.order_id = o.id AND fa.status = 'blocked'
     WHERE oi.store_id = ?
     GROUP BY o.id, o.order_status, o.payment_status, o.payment_method`,
    storeId
  )) || [];

  let completedSalesBdt = 0;
  let successfulOrders = 0;
  let cancelledOrders = 0;
  let returnedOrders = 0;
  let fraudExcludedOrders = 0;
  let dispatchedOrDeliveredCount = 0;
  const totalOrders = orderStats.length;

  for (const row of orderStats) {
    const isFraud = Number(row.fraud_blocked || 0) === 1;
    const os = String(row.order_status || '').toLowerCase();
    const ps = String(row.payment_status || '').toLowerCase();

    if (isFraud) {
      fraudExcludedOrders++;
      continue;
    }
    if (os === 'cancelled') {
      cancelledOrders++;
      continue;
    }
    if (os === 'returned' || ps === 'refunded' || ps === 'refund_pending') {
      returnedOrders++;
      continue;
    }
    if (ps === 'rejected' || ps === 'failed') {
      continue;
    }
    if (['shipped', 'out_for_delivery', 'delivered'].includes(os) || Number(row.has_packed_or_shipped || 0) === 1) {
      dispatchedOrDeliveredCount++;
    }
    // Strictly count VERIFIED & DELIVERED completed orders (or COD delivered & non-rejected)
    const isPaidOrCodValid = row.payment_method === 'cod' ? ps !== 'rejected' && ps !== 'failed' : ps === 'verified';
    if (os === 'delivered' && isPaidOrCodValid) {
      successfulOrders++;
      completedSalesBdt += Math.max(0, Math.round(Number(row.store_line_total || 0)));
    }
  }

  const productAgg = await exec.get<{ approved_count: number }>(
    "SELECT COUNT(*) as approved_count FROM products WHERE store_id = ? AND status IN ('approved', 'published')",
    storeId
  );
  const reviewAgg = await exec.get<{ cnt: number; avg_rating: number }>(
    `SELECT COUNT(r.id) as cnt, COALESCE(AVG(r.rating), 0) as avg_rating
     FROM reviews r
     JOIN products p ON p.id = r.product_id
     WHERE p.store_id = ?`,
    storeId
  );
  const ticketAgg = await exec.get<{ total_cnt: number; resolved_cnt: number }>(
    `SELECT COUNT(*) as total_cnt,
            SUM(CASE WHEN status IN ('resolved', 'closed', 'in_progress') THEN 1 ELSE 0 END) as resolved_cnt
     FROM support_tickets
     WHERE user_id = ?`,
    store.owner_user_id
  );

  const reviewCount = Number(reviewAgg?.cnt || 0);
  const avgRating = reviewCount > 0 ? Math.round(Number(reviewAgg?.avg_rating || 0) * 100) / 100 : Number(store.rating_avg || 0);
  const cancellationRate =
    totalOrders > 0 ? Math.round(((cancelledOrders + returnedOrders) / totalOrders) * 1000) / 10 : 0;
  const nonTerminalBase = Math.max(1, totalOrders - cancelledOrders - fraudExcludedOrders);
  const deliveryPerformanceRate =
    totalOrders > 0 ? Math.min(100, Math.round((dispatchedOrDeliveredCount / nonTerminalBase) * 100)) : 100;
  const responseRate =
    Number(ticketAgg?.total_cnt || 0) > 0
      ? Math.round((Number(ticketAgg?.resolved_cnt || 0) / Number(ticketAgg?.total_cnt || 1)) * 100)
      : 100;

  // Determine highest eligible rank
  let computedRank: SellerRankName = 'Bronze Seller';
  for (const tier of SELLER_RANK_TIERS) {
    const ratingOk = reviewCount === 0 ? tier.level <= 3 : avgRating >= tier.minRating;
    if (
      completedSalesBdt >= tier.minSalesBdt &&
      successfulOrders >= tier.minOrders &&
      ratingOk &&
      cancellationRate <= tier.maxCancellationRate
    ) {
      computedRank = tier.rank;
    }
  }

  const prevRank = (store.seller_rank || 'Bronze Seller') as SellerRankName;
  if (prevRank !== computedRank) {
    await exec.run(
      "UPDATE stores SET seller_rank = ?, rank_updated_at = datetime('now') WHERE id = ?",
      computedRank,
      storeId
    );
    await exec.run(
      `INSERT INTO seller_rank_history (
         store_id, previous_rank, new_rank, completed_sales_amount, successful_orders_count, avg_rating, cancellation_rate, reason
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      storeId,
      prevRank,
      computedRank,
      completedSalesBdt,
      successfulOrders,
      avgRating,
      cancellationRate,
      getRankLevel(computedRank) > getRankLevel(prevRank)
        ? 'Promoted via verified delivered orders & performance metrics'
        : 'Adjusted after order refund/cancellation/fraud review'
    );
    if (getRankLevel(computedRank) > getRankLevel(prevRank)) {
      await exec.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
        store.owner_user_id,
        'seller',
        `Rank Promoted: ${computedRank}`,
        `Congratulations! ${store.name} has reached ${computedRank} with ৳${completedSalesBdt.toLocaleString()} in verified completed sales across ${successfulOrders} successful orders.`
      );
    }
  }

  // Evaluate automatic mystery box milestones (idempotent via UNIQUE(reward_id, store_id))
  const activeRewards = (await exec.all<{
    id: number;
    title: string;
    trigger_type: string;
    min_sales_bdt: number;
    min_orders_count: number;
    required_rank: string;
  }>(
    "SELECT id, title, trigger_type, min_sales_bdt, min_orders_count, required_rank FROM mystery_box_rewards WHERE is_active = 1 AND trigger_type != 'manual_gift'"
  )) || [];

  const computedLevel = getRankLevel(computedRank);
  for (const reward of activeRewards) {
    const meetsSales = Number(reward.min_sales_bdt || 0) <= 0 || completedSalesBdt >= Number(reward.min_sales_bdt || 0);
    const meetsOrders = Number(reward.min_orders_count || 0) <= 0 || successfulOrders >= Number(reward.min_orders_count || 0);
    const meetsRank = !reward.required_rank || computedLevel >= getRankLevel(reward.required_rank);

    let qualified = false;
    if (reward.trigger_type === 'sales_milestone') {
      qualified = completedSalesBdt >= Math.max(1, Number(reward.min_sales_bdt || 0)) && meetsOrders && meetsRank;
    } else if (reward.trigger_type === 'orders_milestone') {
      qualified = successfulOrders >= Math.max(1, Number(reward.min_orders_count || 0)) && meetsSales && meetsRank;
    } else if (reward.trigger_type === 'rank_tier') {
      qualified = Boolean(reward.required_rank) && computedLevel >= getRankLevel(reward.required_rank) && meetsSales && meetsOrders;
    }

    if (qualified) {
      const existingClaim = await exec.get<{ id: number }>(
        'SELECT id FROM seller_mystery_box_claims WHERE reward_id = ? AND store_id = ?',
        reward.id,
        storeId
      );
      if (!existingClaim) {
        await exec.run(
          `INSERT INTO seller_mystery_box_claims (reward_id, store_id, seller_id, assignment_source, status)
           VALUES (?, ?, ?, 'milestone', 'eligible')
           ON CONFLICT(reward_id, store_id) DO NOTHING`,
          reward.id,
          storeId,
          store.owner_user_id
        );
        await exec.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
          store.owner_user_id,
          'seller',
          `Mystery Box Unlocked: ${reward.title}`,
          `You unlocked "${reward.title}"! Visit Rank & Rewards in your Seller Dashboard to claim your Mystery Box.`
        );
      }
    }
  }

  const currentTier = SELLER_RANK_TIERS.find((t) => t.rank === computedRank) || SELLER_RANK_TIERS[0];
  const nextRank = SELLER_RANK_TIERS.find((t) => t.level === currentTier.level + 1) || null;
  let progressPercent = 100;
  let remainingSalesBdt = 0;
  let remainingOrders = 0;
  if (nextRank) {
    const salesRatio = nextRank.minSalesBdt > 0 ? Math.min(1, completedSalesBdt / nextRank.minSalesBdt) : 1;
    const ordersRatio = nextRank.minOrders > 0 ? Math.min(1, successfulOrders / nextRank.minOrders) : 1;
    progressPercent = Math.round(((salesRatio + ordersRatio) / 2) * 100);
    remainingSalesBdt = Math.max(0, nextRank.minSalesBdt - completedSalesBdt);
    remainingOrders = Math.max(0, nextRank.minOrders - successfulOrders);
  }

  return {
    storeId,
    storeName: store.name,
    sellerId: store.owner_user_id,
    sellerName: owner?.name || 'Seller',
    currentRank: computedRank,
    completedSalesBdt,
    successfulOrders,
    totalOrders,
    cancelledOrders,
    returnedOrders,
    fraudExcludedOrders,
    approvedProducts: Number(productAgg?.approved_count || 0),
    avgRating,
    reviewCount,
    cancellationRate,
    deliveryPerformanceRate,
    responseRate,
    nextRank,
    progressPercent,
    remainingSalesBdt,
    remainingOrders,
  };
}

export async function recalculateRanksForOrder(orderId: number, exec: DbExecutor = db): Promise<void> {
  const rows = (await exec.all<{ store_id: number }>('SELECT DISTINCT store_id FROM order_items WHERE order_id = ?', orderId)) || [];
  for (const r of rows) {
    if (r.store_id) {
      await recalculateSellerRank(Number(r.store_id), exec).catch(() => {});
    }
  }
}

export interface OrderReceiptLine {
  productId: number;
  productName: string;
  variantLabel: string;
  storeId: number;
  storeName: string;
  imageUrl: string;
  quantity: number;
  originalUnitPrice: number;
  discountPercent: number;
  discountAmount: number;
  finalUnitPrice: number;
  lineTotal: number;
  fulfillmentStatus: string;
}

export interface OrderReceiptPayload {
  orderId: number;
  orderNumber: string;
  createdAt: string;
  scope: 'customer' | 'seller';
  sellerStoreName?: string;
  customerName: string;
  phone: string;
  division: string;
  district: string;
  upazila: string;
  fullAddress: string;
  deliveryInstructions: string;
  paymentMethod: string;
  paymentStatus: string;
  orderStatus: string;
  transactionId: string;
  courierName: string;
  trackingNumber: string;
  items: OrderReceiptLine[];
  originalSubtotal: number;
  productDiscountTotal: number;
  couponDiscount: number;
  loyaltyDiscount: number;
  deliveryCharge: number;
  totalPayable: number;
}

export async function buildOrderReceiptData(
  orderId: number,
  options?: { sellerStoreId?: number | null }
): Promise<OrderReceiptPayload | null> {
  const order = await db.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) return null;

  const sellerStoreId = options?.sellerStoreId ? Number(options.sellerStoreId) : null;
  const rows = (await db.all<Record<string, unknown>>(
    `SELECT oi.*, p.image_url, p.selling_price as catalog_selling_price, p.discount_percent as catalog_discount_percent,
            s.name as store_name
     FROM order_items oi
     LEFT JOIN products p ON p.id = oi.product_id
     LEFT JOIN stores s ON s.id = oi.store_id
     WHERE oi.order_id = ?${sellerStoreId ? ' AND oi.store_id = ?' : ''}
     ORDER BY oi.id ASC`,
    ...(sellerStoreId ? [orderId, sellerStoreId] : [orderId])
  )) || [];

  if (sellerStoreId && rows.length === 0) {
    return null;
  }

  let originalSubtotal = 0;
  let scopedSubtotal = 0;
  const items: OrderReceiptLine[] = rows.map((r) => {
    const qty = Math.max(1, Number(r.quantity || 1));
    const finalUnit = Math.max(0, Number(r.unit_price || 0));
    const catalogSelling = Math.max(0, Number(r.catalog_selling_price || 0));
    const originalUnit = catalogSelling >= finalUnit ? catalogSelling : finalUnit;
    const discPct =
      originalUnit > finalUnit
        ? Math.round(((originalUnit - finalUnit) / originalUnit) * 100)
        : Math.max(0, Number(r.catalog_discount_percent || 0));
    const lineDisc = Math.max(0, (originalUnit - finalUnit) * qty);
    const lineTotal = Math.max(0, Number(r.line_total || finalUnit * qty));
    originalSubtotal += originalUnit * qty;
    scopedSubtotal += lineTotal;
    return {
      productId: Number(r.product_id || 0),
      productName: String(r.product_name || 'Product'),
      variantLabel: String(r.variant_label || 'Standard'),
      storeId: Number(r.store_id || 0),
      storeName: String(r.store_name || 'NEXORA Store'),
      imageUrl: String(r.image_url || ''),
      quantity: qty,
      originalUnitPrice: originalUnit,
      discountPercent: discPct,
      discountAmount: lineDisc,
      finalUnitPrice: finalUnit,
      lineTotal,
      fulfillmentStatus: String(r.fulfillment_status || 'pending'),
    };
  });

  const productDiscountTotal = Math.max(0, originalSubtotal - scopedSubtotal);
  const fullOrderSubtotal = Math.max(1, Number(order.subtotal || scopedSubtotal || 1));
  const fullCouponDiscount = Math.max(0, Number(order.discount_amount || 0));
  const fullLoyaltyDiscount = Math.max(0, Number(order.loyalty_discount || 0));
  const deliveryCharge = Math.max(0, Number(order.delivery_charge || 0));

  if (sellerStoreId) {
    const proportion = Math.min(1, scopedSubtotal / fullOrderSubtotal);
    const scopedCoupon = Math.round(fullCouponDiscount * proportion);
    const scopedLoyalty = Math.round(fullLoyaltyDiscount * proportion);
    const totalPayable = Math.max(0, scopedSubtotal - scopedCoupon - scopedLoyalty);
    return {
      orderId: Number(order.id),
      orderNumber: String(order.order_number || ''),
      createdAt: String(order.created_at || ''),
      scope: 'seller',
      sellerStoreName: items[0]?.storeName || 'Seller Store',
      customerName: String(order.customer_name || ''),
      phone: String(order.phone || ''),
      division: String(order.division || ''),
      district: String(order.district || ''),
      upazila: String(order.upazila || ''),
      fullAddress: String(order.full_address || ''),
      deliveryInstructions: String(order.delivery_instructions || ''),
      paymentMethod: String(order.payment_method || ''),
      paymentStatus: String(order.payment_status || 'pending'),
      orderStatus: String(order.order_status || 'pending'),
      transactionId: String(order.bkash_tx_id || ''),
      courierName: String(order.courier_name || ''),
      trackingNumber: String(order.tracking_number || order.steadfast_tracking_code || ''),
      items,
      originalSubtotal,
      productDiscountTotal,
      couponDiscount: scopedCoupon,
      loyaltyDiscount: scopedLoyalty,
      deliveryCharge: 0,
      totalPayable,
    };
  }

  return {
    orderId: Number(order.id),
    orderNumber: String(order.order_number || ''),
    createdAt: String(order.created_at || ''),
    scope: 'customer',
    customerName: String(order.customer_name || ''),
    phone: String(order.phone || ''),
    division: String(order.division || ''),
    district: String(order.district || ''),
    upazila: String(order.upazila || ''),
    fullAddress: String(order.full_address || ''),
    deliveryInstructions: String(order.delivery_instructions || ''),
    paymentMethod: String(order.payment_method || ''),
    paymentStatus: String(order.payment_status || 'pending'),
    orderStatus: String(order.order_status || 'pending'),
    transactionId: String(order.bkash_tx_id || ''),
    courierName: String(order.courier_name || ''),
    trackingNumber: String(order.tracking_number || order.steadfast_tracking_code || ''),
    items,
    originalSubtotal,
    productDiscountTotal,
    couponDiscount: fullCouponDiscount,
    loyaltyDiscount: fullLoyaltyDiscount,
    deliveryCharge,
    totalPayable: Math.max(0, Number(order.total_amount || 0)),
  };
}

export function generateTicketCode(id?: number): string {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = crypto.randomInt(100, 999);
  return id ? `NX-TKT-${datePart}-${String(id).padStart(4, '0')}` : `NX-TKT-${datePart}-${rand}`;
}

export function normalizeTicketPriority(raw: unknown): 'low' | 'medium' | 'high' | 'urgent' {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'low') return 'low';
  if (s === 'high') return 'high';
  if (s === 'urgent' || s === 'critical') return 'urgent';
  return 'medium';
}

export function normalizeTicketCategory(raw: unknown): string {
  const s = String(raw || '').trim();
  const allowed = [
    'Payment',
    'Order',
    'Delivery',
    'Account',
    'Seller',
    'Technical Issue',
    'Others',
    'General Inquiry',
  ];
  const exact = allowed.find((c) => c.toLowerCase() === s.toLowerCase());
  return exact || (s.slice(0, 60) || 'Others');
}
