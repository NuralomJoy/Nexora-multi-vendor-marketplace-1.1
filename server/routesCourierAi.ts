import crypto from 'crypto';
import express from 'express';
import { db } from './db.ts';
import {
  GUEST_COOKIE_NAME,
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
  evaluateOrderFraud,
  recordPaymentAuditLog,
} from './marketplaceHelpers.ts';
import {
  ADMIN_AI_MODULES,
  type AiLanguage,
  getLivePaymentGuide,
  invalidateAiReadCache,
  isGeminiAudioConfigured,
  processCustomerAiMessage,
  processCustomerAiStream,
  runAdminAiModule,
  synthesizeSpeechWithGemini,
  transcribeAudioWithGemini,
} from './nexoraAi.ts';

// Deduplicate concurrent identical chat submissions per conversation (prevents double-click duplicate AI turns)
const inFlightAiTurns = new Map<string, number>();
import { broadcastAiMessage, broadcastOrderChange, broadcastProductEvent } from './realtime.ts';
import { getAllSettingsMap } from './settingsDefaults.ts';

function normalizeBangladeshPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('8801') && digits.length === 13) return digits.slice(2);
  if (digits.startsWith('1') && digits.length === 10) return `0${digits}`;
  return digits;
}

const MANUAL_SHIPMENT_STATUSES = [
  'pending',
  'packed',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'returned',
  'cancelled',
  'failed',
] as const;

const MANUAL_ORDER_STATUSES = [
  'pending',
  'confirmed',
  'processing',
  'shipped',
  'out_for_delivery',
  'delivered',
  'cancelled',
  'returned',
] as const;

function mapShipmentStatusToOrderStatus(shipmentStatus: string): string | null {
  switch (shipmentStatus) {
    case 'pending':
    case 'packed':
      return 'processing';
    case 'picked_up':
    case 'in_transit':
      return 'shipped';
    case 'out_for_delivery':
      return 'out_for_delivery';
    case 'delivered':
      return 'delivered';
    case 'returned':
      return 'returned';
    case 'cancelled':
      return 'cancelled';
    default:
      return null;
  }
}

export interface CourierAiRouteDeps {
  asyncHandler: (fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>) => express.RequestHandler;
  parsePositiveIntId: (raw: unknown) => number | null;
  getOrderStoreIds: (orderId: number) => Promise<number[]>;
  orderLimiter: express.RequestHandler;
}

export function registerCourierAndAiRoutes(router: express.Router, deps: CourierAiRouteDeps): void {
  const { asyncHandler, parsePositiveIntId, getOrderStoreIds, orderLimiter } = deps;

  // ==================== 1. MANUAL COURIER & SHIPMENT MANAGEMENT ====================
  router.get('/admin/courier/shipments', requireAdminPermission('delivery'), asyncHandler(async (_req, res) => {
    const shipments = await db.all(
      `SELECT cs.*,
              o.courier_name,
              o.tracking_number,
              o.delivery_charge,
              o.order_status,
              o.payment_status,
              o.payment_method,
              o.total_amount,
              o.division,
              o.district
       FROM courier_shipments cs
       LEFT JOIN orders o ON o.id = cs.order_id
       ORDER BY cs.id DESC
       LIMIT 200`
    );
    res.json({ mode: 'manual', shipments });
  }));

  async function upsertManualOrderCourier(input: {
    orderId: number;
    courierName?: string;
    trackingNumber?: string;
    deliveryCharge?: number;
    orderStatus?: string;
    shipmentStatus?: string;
    note?: string;
    actorId: number;
    actorName: string;
  }) {
    const liveSettings = await getAllSettingsMap();
    const restoredProductIds: number[] = [];
    let updatedOrder!: Record<string, unknown>;
    let updatedShipment: Record<string, unknown> | undefined;

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const existing = (await tx.get(`SELECT * FROM orders WHERE id = ?${lockClause}`, input.orderId)) as
        | Record<string, unknown>
        | undefined;
      if (!existing) {
        const err = new Error('Order not found.') as Error & { statusCode?: number };
        err.statusCode = 404;
        throw err;
      }

      const nextCourierName =
        input.courierName !== undefined
          ? input.courierName.trim().slice(0, 120)
          : String(existing.courier_name || '').trim();
      const nextTracking =
        input.trackingNumber !== undefined
          ? input.trackingNumber.trim().slice(0, 120)
          : String(existing.tracking_number || '').trim();
      const nextDeliveryCharge =
        input.deliveryCharge !== undefined
          ? Math.max(0, Math.round(input.deliveryCharge))
          : Math.max(0, Math.round(Number(existing.delivery_charge || 0)));

      const mappedOrderFromShip = input.shipmentStatus ? mapShipmentStatusToOrderStatus(input.shipmentStatus) : null;
      const requestedOrderStatus =
        input.orderStatus !== undefined
          ? input.orderStatus
          : mappedOrderFromShip &&
              existing.order_status !== 'cancelled' &&
              existing.order_status !== 'returned' &&
              existing.order_status !== 'delivered'
            ? mappedOrderFromShip
            : String(existing.order_status || 'pending');

      if (
        (existing.order_status === 'cancelled' || existing.order_status === 'returned') &&
        requestedOrderStatus !== existing.order_status
      ) {
        const err = new Error('Cancelled or returned orders cannot be reopened because stock was already restored.') as Error & {
          statusCode?: number;
        };
        err.statusCode = 409;
        throw err;
      }

      const stockAlreadyRestored =
        existing.order_status === 'cancelled' ||
        existing.order_status === 'returned' ||
        existing.payment_status === 'refunded';

      if ((requestedOrderStatus === 'cancelled' || requestedOrderStatus === 'returned') && !stockAlreadyRestored) {
        const items = (await tx.all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', input.orderId)) as Array<{
          product_id: number;
          quantity: number;
        }>;
        for (const it of items) {
          await tx.run(
            "UPDATE products SET stock_qty = stock_qty + ?, updated_at = datetime('now') WHERE id = ?",
            it.quantity,
            it.product_id
          );
          restoredProductIds.push(it.product_id);
        }
      }

      const latestExistingShip = (await tx.get(
        'SELECT * FROM courier_shipments WHERE order_id = ? ORDER BY id DESC LIMIT 1',
        input.orderId
      )) as Record<string, unknown> | undefined;

      const nextShipmentStatus =
        input.shipmentStatus !== undefined
          ? input.shipmentStatus
          : String(latestExistingShip?.courier_status || existing.steadfast_status || 'pending') || 'pending';

      const nextTotalAmount = Math.max(
        0,
        Number(existing.subtotal || 0) +
          nextDeliveryCharge -
          Number(existing.discount_amount || 0) -
          Number(existing.loyalty_discount || 0) +
          Number(existing.additional_fee || 0)
      );

      await tx.run(
        `UPDATE orders
         SET courier_name = ?,
             tracking_number = ?,
             delivery_charge = ?,
             total_amount = ?,
             order_status = ?,
             steadfast_status = ?
         WHERE id = ?`,
        nextCourierName,
        nextTracking,
        nextDeliveryCharge,
        nextTotalAmount,
        requestedOrderStatus,
        nextShipmentStatus,
        input.orderId
      );

      const addressLine = [existing.full_address, existing.upazila, existing.district, existing.division]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .join(', ');
      const codAmount =
        existing.payment_method === 'cod' && existing.payment_status !== 'verified'
          ? Math.max(0, Math.round(nextTotalAmount))
          : 0;
      const courierCode = (nextCourierName || 'manual').toLowerCase().slice(0, 60);
      const nextNote =
        input.note !== undefined
          ? input.note.trim().slice(0, 240)
          : String(latestExistingShip?.note || '');

      if (latestExistingShip) {
        await tx.run(
          `UPDATE courier_shipments
           SET courier_code = ?,
               tracking_code = ?,
               courier_status = ?,
               cod_amount = ?,
               note = ?,
               last_synced_at = datetime('now')
           WHERE id = ?`,
          courierCode,
          nextTracking,
          nextShipmentStatus,
          codAmount,
          nextNote,
          latestExistingShip.id
        );
        updatedShipment = (await tx.get('SELECT * FROM courier_shipments WHERE id = ?', latestExistingShip.id)) as Record<
          string,
          unknown
        >;
      } else {
        const ins = await tx.run(
          `INSERT INTO courier_shipments (
             order_id, order_number, courier_code, consignment_id, tracking_code, invoice,
             recipient_name, recipient_phone, recipient_address, cod_amount, delivery_type,
             courier_status, note, raw_payload, last_synced_at
           ) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, datetime('now'))`,
          input.orderId,
          String(existing.order_number),
          courierCode,
          nextTracking,
          String(existing.order_number),
          String(existing.customer_name || 'Customer'),
          String(existing.phone || ''),
          addressLine,
          codAmount,
          nextShipmentStatus,
          nextNote,
          JSON.stringify({ mode: 'manual', updatedBy: input.actorName })
        );
        updatedShipment = (await tx.get(
          'SELECT * FROM courier_shipments WHERE id = ?',
          Number(ins.lastInsertRowid)
        )) as Record<string, unknown>;
      }

      await awardOrderCompletionLoyalty(tx, input.orderId, liveSettings);
      updatedOrder = (await tx.get('SELECT * FROM orders WHERE id = ?', input.orderId)) as Record<string, unknown>;
      updatedOrder.shipment_status = nextShipmentStatus;
      updatedOrder.shipment_note = nextNote;

      if (existing.customer_id) {
        const courierSummary = nextCourierName ? `${nextCourierName}${nextTracking ? ` (${nextTracking})` : ''}` : nextTracking || 'Manual Courier';
        await tx.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
          existing.customer_id,
          'customer',
          `Shipment Updated (${existing.order_number})`,
          `Courier: ${courierSummary} · Shipment: ${nextShipmentStatus.replace(/_/g, ' ')} · Order: ${String(
            updatedOrder.order_status
          ).replace(/_/g, ' ')}`
        );
      }
    });

    await logActivity(
      input.actorId,
      input.actorName,
      'admin',
      'MANUAL_COURIER_UPDATED',
      'order',
      String(updatedOrder.order_number),
      `courier=${updatedOrder.courier_name || '-'}, tracking=${updatedOrder.tracking_number || '-'}, shipment=${
        updatedOrder.shipment_status || '-'
      }, charge=${updatedOrder.delivery_charge || 0}, status=${updatedOrder.order_status}`
    );

    broadcastOrderChange({
      orderId: input.orderId,
      orderNumber: String(updatedOrder.order_number),
      orderStatus: String(updatedOrder.order_status),
      paymentStatus: String(updatedOrder.payment_status || 'pending'),
      customerId: updatedOrder.customer_id ? Number(updatedOrder.customer_id) : null,
      storeIds: await getOrderStoreIds(input.orderId),
    });

    for (const pid of restoredProductIds) {
      const p = await db.get<Record<string, unknown>>(
        `SELECT p.*, c.name as category_name, c.slug as category_slug, s.name as store_name, s.slug as store_slug
         FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN stores s ON s.id = p.store_id
         WHERE p.id = ?`,
        pid
      );
      if (p) broadcastProductEvent('product:updated', { product: p }, { status: String(p.status) });
    }

    return { order: updatedOrder, shipment: updatedShipment };
  }

  router.put('/admin/courier/orders/:orderId', requireAdminPermission('orders'), asyncHandler(async (req, res) => {
    const orderId = parsePositiveIntId(req.params.orderId);
    if (!orderId) {
      res.status(400).json({ error: 'Valid orderId is required.' });
      return;
    }
    const body = (req.body || {}) as {
      courierName?: unknown;
      trackingNumber?: unknown;
      trackingId?: unknown;
      deliveryCharge?: unknown;
      orderStatus?: unknown;
      shipmentStatus?: unknown;
      note?: unknown;
    };

    const courierName = body.courierName !== undefined ? String(body.courierName) : undefined;
    const rawTracking = body.trackingNumber !== undefined ? body.trackingNumber : body.trackingId;
    const trackingNumber = rawTracking !== undefined ? String(rawTracking) : undefined;
    const deliveryCharge = body.deliveryCharge !== undefined && body.deliveryCharge !== '' ? Number(body.deliveryCharge) : undefined;
    const orderStatus = body.orderStatus !== undefined && String(body.orderStatus).trim() ? String(body.orderStatus).trim() : undefined;
    const shipmentStatus =
      body.shipmentStatus !== undefined && String(body.shipmentStatus).trim() ? String(body.shipmentStatus).trim() : undefined;
    const note = body.note !== undefined ? String(body.note) : undefined;

    if (deliveryCharge !== undefined && (!Number.isFinite(deliveryCharge) || deliveryCharge < 0)) {
      res.status(400).json({ error: 'Delivery charge must be a non-negative number.' });
      return;
    }
    if (orderStatus && !MANUAL_ORDER_STATUSES.includes(orderStatus as (typeof MANUAL_ORDER_STATUSES)[number])) {
      res.status(400).json({ error: 'Invalid order status.' });
      return;
    }
    if (shipmentStatus && !MANUAL_SHIPMENT_STATUSES.includes(shipmentStatus as (typeof MANUAL_SHIPMENT_STATUSES)[number])) {
      res.status(400).json({ error: 'Invalid shipment status.' });
      return;
    }

    try {
      const result = await upsertManualOrderCourier({
        orderId,
        courierName,
        trackingNumber,
        deliveryCharge,
        orderStatus,
        shipmentStatus,
        note,
        actorId: req.user!.id,
        actorName: req.user!.name,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      const status = (err as { statusCode?: number })?.statusCode || 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to update courier details.' });
    }
  }));

  router.post('/admin/courier/shipments', requireAdminPermission('orders'), asyncHandler(async (req, res) => {
    const body = (req.body || {}) as {
      orderId?: unknown;
      orderNumber?: unknown;
      courierName?: unknown;
      trackingNumber?: unknown;
      trackingId?: unknown;
      deliveryCharge?: unknown;
      orderStatus?: unknown;
      shipmentStatus?: unknown;
      note?: unknown;
    };

    let orderId = parsePositiveIntId(body.orderId);
    if (!orderId && body.orderNumber) {
      const ord = await db.get<{ id: number }>(
        'SELECT id FROM orders WHERE UPPER(order_number) = UPPER(?)',
        String(body.orderNumber).trim()
      );
      if (ord) orderId = ord.id;
    }
    if (!orderId) {
      res.status(400).json({ error: 'Valid orderId or orderNumber is required.' });
      return;
    }

    const courierName = body.courierName !== undefined ? String(body.courierName).trim() : '';
    const rawTracking = body.trackingNumber !== undefined ? body.trackingNumber : body.trackingId;
    const trackingNumber = rawTracking !== undefined ? String(rawTracking).trim() : '';
    if (!courierName) {
      res.status(400).json({ error: 'Courier company name is required.' });
      return;
    }
    const deliveryCharge = body.deliveryCharge !== undefined && body.deliveryCharge !== '' ? Number(body.deliveryCharge) : undefined;
    const orderStatus = body.orderStatus !== undefined && String(body.orderStatus).trim() ? String(body.orderStatus).trim() : undefined;
    const shipmentStatus =
      body.shipmentStatus !== undefined && String(body.shipmentStatus).trim() ? String(body.shipmentStatus).trim() : 'packed';
    const note = body.note !== undefined ? String(body.note) : undefined;

    if (deliveryCharge !== undefined && (!Number.isFinite(deliveryCharge) || deliveryCharge < 0)) {
      res.status(400).json({ error: 'Delivery charge must be a non-negative number.' });
      return;
    }
    if (orderStatus && !MANUAL_ORDER_STATUSES.includes(orderStatus as (typeof MANUAL_ORDER_STATUSES)[number])) {
      res.status(400).json({ error: 'Invalid order status.' });
      return;
    }
    if (!MANUAL_SHIPMENT_STATUSES.includes(shipmentStatus as (typeof MANUAL_SHIPMENT_STATUSES)[number])) {
      res.status(400).json({ error: 'Invalid shipment status.' });
      return;
    }

    try {
      const result = await upsertManualOrderCourier({
        orderId,
        courierName,
        trackingNumber,
        deliveryCharge,
        orderStatus,
        shipmentStatus,
        note,
        actorId: req.user!.id,
        actorName: req.user!.name,
      });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      const status = (err as { statusCode?: number })?.statusCode || 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to save manual shipment.' });
    }
  }));

  router.patch('/admin/courier/shipments/:id/status', requireAdminPermission('orders'), asyncHandler(async (req, res) => {
    const shipId = parsePositiveIntId(req.params.id);
    if (!shipId) {
      res.status(400).json({ error: 'Invalid shipment ID.' });
      return;
    }
    const existingShip = await db.get<{ id: number; order_id: number }>('SELECT id, order_id FROM courier_shipments WHERE id = ?', shipId);
    if (!existingShip) {
      res.status(404).json({ error: 'Shipment record not found.' });
      return;
    }

    const body = (req.body || {}) as {
      shipmentStatus?: unknown;
      courierStatus?: unknown;
      courierName?: unknown;
      trackingNumber?: unknown;
      trackingId?: unknown;
      deliveryCharge?: unknown;
      orderStatus?: unknown;
      note?: unknown;
    };
    const rawShipStatus = body.shipmentStatus !== undefined ? body.shipmentStatus : body.courierStatus;
    const shipmentStatus = rawShipStatus !== undefined && String(rawShipStatus).trim() ? String(rawShipStatus).trim() : undefined;
    const orderStatus = body.orderStatus !== undefined && String(body.orderStatus).trim() ? String(body.orderStatus).trim() : undefined;
    const deliveryCharge = body.deliveryCharge !== undefined && body.deliveryCharge !== '' ? Number(body.deliveryCharge) : undefined;
    const rawTracking = body.trackingNumber !== undefined ? body.trackingNumber : body.trackingId;

    if (!shipmentStatus) {
      res.status(400).json({ error: 'shipmentStatus is required.' });
      return;
    }
    if (!MANUAL_SHIPMENT_STATUSES.includes(shipmentStatus as (typeof MANUAL_SHIPMENT_STATUSES)[number])) {
      res.status(400).json({ error: 'Invalid shipment status.' });
      return;
    }
    if (orderStatus && !MANUAL_ORDER_STATUSES.includes(orderStatus as (typeof MANUAL_ORDER_STATUSES)[number])) {
      res.status(400).json({ error: 'Invalid order status.' });
      return;
    }
    if (deliveryCharge !== undefined && (!Number.isFinite(deliveryCharge) || deliveryCharge < 0)) {
      res.status(400).json({ error: 'Delivery charge must be a non-negative number.' });
      return;
    }

    try {
      const result = await upsertManualOrderCourier({
        orderId: Number(existingShip.order_id),
        courierName: body.courierName !== undefined ? String(body.courierName) : undefined,
        trackingNumber: rawTracking !== undefined ? String(rawTracking) : undefined,
        deliveryCharge,
        orderStatus,
        shipmentStatus,
        note: body.note !== undefined ? String(body.note) : undefined,
        actorId: req.user!.id,
        actorName: req.user!.name,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      const status = (err as { statusCode?: number })?.statusCode || 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Unable to update shipment status.' });
    }
  }));

  // ==================== 2. NEXORA AI PRO (CUSTOMER CONCIERGE & ORDER APPROVAL FLOW) ====================
  function resolveAiGuestId(req: express.Request, res: express.Response): string {
    const cookies = parseCookies(req.headers.cookie);
    const existing = String(cookies[GUEST_COOKIE_NAME] || req.headers['x-guest-session'] || '').trim();
    if (/^[a-zA-Z0-9_-]{8,128}$/.test(existing)) return existing;
    const generated = `ai-${crypto.randomUUID()}`;
    setGuestCookie(req, res, generated);
    return generated;
  }

  async function getAgentAvailability() {
    const configuredAgents = await db
      .all<{
        id: number;
        display_name: string;
        specialty: string;
        availability_status: string;
        is_active: number;
      }>('SELECT id, display_name, specialty, availability_status, is_active FROM support_agents WHERE is_active = 1 ORDER BY id ASC')
      .catch(() => []);

    if (configuredAgents.length > 0) {
      const onlineAgents = configuredAgents.filter((a) => a.availability_status === 'online');
      return {
        onlineCount: onlineAgents.length,
        available: onlineAgents.length > 0,
        totalConfigured: configuredAgents.length,
        agents: configuredAgents.map((a) => ({
          id: a.id,
          name: a.display_name,
          specialty: a.specialty,
          status: a.availability_status,
        })),
      };
    }

    const admins = await db.all<{ id: number; name: string; admin_label?: string; admin_permissions: string }>(
      "SELECT id, name, admin_label, admin_permissions FROM users WHERE role = 'admin'"
    );
    const supportAgents = admins.filter((a) => {
      try {
        const perms = JSON.parse(String(a.admin_permissions || '[]')) as string[];
        if (!Array.isArray(perms) || perms.length === 0) {
          const lbl = String(a.admin_label || '').toLowerCase();
          return !lbl || lbl.includes('super') || lbl.includes('owner') || lbl.includes('admin') || lbl.includes('support');
        }
        return perms.includes('*') || perms.includes('support') || perms.includes('all') || perms.includes('tickets');
      } catch {
        return true;
      }
    });
    return {
      onlineCount: supportAgents.length,
      available: supportAgents.length > 0,
      totalConfigured: supportAgents.length,
      agents: supportAgents.map((a) => ({ id: a.id, name: a.name, specialty: 'General Support', status: 'online' })),
    };
  }

  function normalizeMessageRow(m: Record<string, unknown>) {
    let meta: Record<string, unknown> = {};
    try {
      meta = JSON.parse(String(m.metadata_json || '{}')) as Record<string, unknown>;
    } catch {
      meta = {};
    }
    return { ...m, ...meta };
  }

  async function resolveCustomerConversation(req: express.Request, guestId: string, convId: number) {
    const existing = await db.get<{
      id: number;
      user_id: number | null;
      guest_session_id: string;
      ai_paused: number;
      escalated_ticket_id: number | null;
      language: string;
    }>(
      'SELECT id, user_id, guest_session_id, ai_paused, escalated_ticket_id, language FROM ai_conversations WHERE id = ?',
      convId
    );
    if (!existing) return null;
    const isAdmin = req.user?.role === 'admin';
    const isOwner = req.user
      ? Number(existing.user_id) === req.user.id || (existing.guest_session_id === guestId && !existing.user_id)
      : existing.guest_session_id === guestId;
    if (!isAdmin && !isOwner) return null;
    return existing;
  }

  router.get('/ai/agent-availability', asyncHandler(async (_req, res) => {
    const availability = await getAgentAvailability();
    res.json(availability);
  }));

  router.get('/ai/payment-guide', asyncHandler(async (_req, res) => {
    const methods = await getLivePaymentGuide();
    res.json({ methods });
  }));

  router.get('/ai/preferences', asyncHandler(async (req, res) => {
    const guestId = resolveAiGuestId(req, res);
    const row = req.user
      ? await db.get<{ personalization_consent: number; recently_viewed_json: string; preferred_language: string }>(
          'SELECT personalization_consent, recently_viewed_json, preferred_language FROM customer_ai_preferences WHERE user_id = ?',
          req.user.id
        )
      : await db.get<{ personalization_consent: number; recently_viewed_json: string; preferred_language: string }>(
          'SELECT personalization_consent, recently_viewed_json, preferred_language FROM customer_ai_preferences WHERE guest_session_id = ? AND user_id IS NULL LIMIT 1',
          guestId
        );
    let recentlyViewedIds: number[] = [];
    try {
      const parsed = JSON.parse(String(row?.recently_viewed_json || '[]'));
      if (Array.isArray(parsed)) recentlyViewedIds = parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 12);
    } catch {
      recentlyViewedIds = [];
    }
    res.json({
      personalizationConsent: row ? Number(row.personalization_consent) === 1 : true,
      preferredLanguage: row?.preferred_language || 'auto',
      recentlyViewedIds,
    });
  }));

  router.put('/ai/preferences', asyncHandler(async (req, res) => {
    const guestId = resolveAiGuestId(req, res);
    const consent = req.body?.personalizationConsent === undefined ? true : Boolean(req.body.personalizationConsent);
    const prefLangRaw = String(req.body?.preferredLanguage || 'auto');
    const preferredLanguage = ['auto', 'en', 'bn', 'banglish'].includes(prefLangRaw) ? prefLangRaw : 'auto';
    const clearHistory = Boolean(req.body?.clearHistory);
    let viewedIds: number[] | null = null;
    if (clearHistory) {
      viewedIds = [];
    } else if (Array.isArray(req.body?.recentlyViewedIds)) {
      viewedIds = req.body.recentlyViewedIds
        .map((x: unknown) => Number(x))
        .filter((n: number) => Number.isInteger(n) && n > 0)
        .slice(0, 12);
    }

    if (req.user) {
      const existing = await db.get<{ id: number; recently_viewed_json: string }>(
        'SELECT id, recently_viewed_json FROM customer_ai_preferences WHERE user_id = ?',
        req.user.id
      );
      const nextJson = JSON.stringify(viewedIds !== null ? viewedIds : existing ? JSON.parse(existing.recently_viewed_json || '[]') : []);
      if (existing) {
        await db.run(
          "UPDATE customer_ai_preferences SET personalization_consent = ?, preferred_language = ?, recently_viewed_json = ?, updated_at = datetime('now') WHERE id = ?",
          consent ? 1 : 0,
          preferredLanguage,
          nextJson,
          existing.id
        );
      } else {
        await db.run(
          'INSERT INTO customer_ai_preferences (user_id, guest_session_id, personalization_consent, recently_viewed_json, preferred_language) VALUES (?, ?, ?, ?, ?)',
          req.user.id,
          guestId,
          consent ? 1 : 0,
          nextJson,
          preferredLanguage
        );
      }
    } else {
      const existing = await db.get<{ id: number; recently_viewed_json: string }>(
        'SELECT id, recently_viewed_json FROM customer_ai_preferences WHERE guest_session_id = ? AND user_id IS NULL LIMIT 1',
        guestId
      );
      const nextJson = JSON.stringify(viewedIds !== null ? viewedIds : existing ? JSON.parse(existing.recently_viewed_json || '[]') : []);
      if (existing) {
        await db.run(
          "UPDATE customer_ai_preferences SET personalization_consent = ?, preferred_language = ?, recently_viewed_json = ?, updated_at = datetime('now') WHERE id = ?",
          consent ? 1 : 0,
          preferredLanguage,
          nextJson,
          existing.id
        );
      } else {
        await db.run(
          'INSERT INTO customer_ai_preferences (user_id, guest_session_id, personalization_consent, recently_viewed_json, preferred_language) VALUES (NULL, ?, ?, ?, ?)',
          guestId,
          consent ? 1 : 0,
          nextJson,
          preferredLanguage
        );
      }
    }
    res.json({ ok: true, personalizationConsent: consent, preferredLanguage, cleared: clearHistory });
  }));

  router.get('/ai/personalized', asyncHandler(async (req, res) => {
    const guestId = resolveAiGuestId(req, res);
    const prefs = req.user
      ? await db.get<{ personalization_consent: number; recently_viewed_json: string }>(
          'SELECT personalization_consent, recently_viewed_json FROM customer_ai_preferences WHERE user_id = ?',
          req.user.id
        )
      : await db.get<{ personalization_consent: number; recently_viewed_json: string }>(
          'SELECT personalization_consent, recently_viewed_json FROM customer_ai_preferences WHERE guest_session_id = ? AND user_id IS NULL LIMIT 1',
          guestId
        );
    const consent = prefs ? Number(prefs.personalization_consent) === 1 : true;
    const rawIdsParam = String(req.query.viewedIds || '').trim();
    const queryIds = rawIdsParam
      ? rawIdsParam.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0).slice(0, 8)
      : [];
    let storedIds: number[] = [];
    try {
      const parsed = JSON.parse(String(prefs?.recently_viewed_json || '[]'));
      if (Array.isArray(parsed)) storedIds = parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 8);
    } catch {
      storedIds = [];
    }
    const viewedIds = Array.from(new Set([...queryIds, ...storedIds])).slice(0, 8);

    const [campaigns, coupons] = await Promise.all([
      db.all('SELECT id, title, subtitle, badge_text, discount_label, target_flag FROM campaigns WHERE is_active = 1 ORDER BY sort_order ASC LIMIT 3').catch(() => []),
      db.all('SELECT id, code, discount_type, discount_value, min_order_amount, max_discount, expires_at FROM coupons WHERE is_active = 1 ORDER BY id DESC LIMIT 3').catch(() => []),
    ]);

    if (!consent) {
      res.json({ consent: false, recommended: [], recentlyViewed: [], promotions: campaigns, coupons });
      return;
    }

    let viewedProducts: Array<Record<string, unknown>> = [];
    const preferredCats = new Set<number>();
    if (viewedIds.length > 0) {
      const ph = viewedIds.map(() => '?').join(',');
      viewedProducts = (await db.all(
        `SELECT p.id, p.slug, p.name, p.brand, p.category_id, p.selling_price, p.discount_percent, p.stock_qty, p.rating_avg, p.image_url, p.free_delivery, s.name as store_name
         FROM products p JOIN stores s ON s.id = p.store_id
         WHERE p.id IN (${ph}) AND p.status IN ('approved', 'published')`,
        ...viewedIds
      )) as Array<Record<string, unknown>>;
      for (const vp of viewedProducts) preferredCats.add(Number(vp.category_id));
    }

    if (req.user) {
      const pastCats = await db.all<{ category_id: number }>(
        `SELECT DISTINCT p.category_id FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN products p ON p.id = oi.product_id WHERE o.customer_id = ? LIMIT 8`,
        req.user.id
      ).catch(() => []);
      for (const pc of pastCats) preferredCats.add(Number(pc.category_id));
    }

    const candidates = (await db.all(
      `SELECT p.id, p.slug, p.name, p.brand, p.category_id, p.selling_price, p.discount_percent, p.stock_qty, p.rating_avg, p.image_url, p.free_delivery, s.name as store_name
       FROM products p JOIN categories c ON c.id = p.category_id JOIN stores s ON s.id = p.store_id
       WHERE p.status IN ('approved', 'published') AND c.is_visible = 1 AND s.status = 'active' AND p.stock_qty > 0
       ORDER BY p.is_best_seller DESC, p.rating_avg DESC, p.id DESC LIMIT 40`
    )) as Array<Record<string, unknown>>;

    const viewedSet = new Set(viewedIds);
    const scored = candidates
      .map((p) => {
        const eff = Math.max(1, Math.round(Number(p.selling_price || 0) * (1 - Number(p.discount_percent || 0) / 100)));
        const score = (preferredCats.has(Number(p.category_id)) ? 40 : 0) + Number(p.rating_avg || 0) * 4 + (Number(p.discount_percent || 0) > 0 ? 5 : 0) - (viewedSet.has(Number(p.id)) ? 20 : 0);
        return { ...p, effective_price: eff, _score: score };
      })
      .sort((a, b) => b._score - a._score)
      .slice(0, 6);

    res.json({
      consent: true,
      recentlyViewed: viewedProducts.map((p) => ({
        ...p,
        effective_price: Math.max(1, Math.round(Number(p.selling_price || 0) * (1 - Number(p.discount_percent || 0) / 100))),
      })),
      recommended: scored,
      promotions: campaigns,
      coupons,
    });
  }));

  router.get('/ai/conversations', requireAuth, asyncHandler(async (req, res) => {
    const rows = await db.all(
      `SELECT ac.id, ac.title, ac.language, ac.detected_lang_style, ac.issue_category, ac.urgency, ac.ai_paused, ac.escalated_ticket_id, ac.status, ac.updated_at, ac.created_at,
              (SELECT COUNT(*) FROM ai_messages am WHERE am.conversation_id = ac.id) as message_count
       FROM ai_conversations ac
       WHERE ac.user_id = ? AND ac.mode = 'customer'
       ORDER BY ac.id DESC LIMIT 25`,
      req.user!.id
    );
    res.json({ conversations: rows });
  }));

  router.post('/ai/conversations/new', asyncHandler(async (req, res) => {
    const guestId = resolveAiGuestId(req, res);
    const lang: AiLanguage = req.body?.language === 'bn' ? 'bn' : 'en';
    const created = await db.run(
      "INSERT INTO ai_conversations (user_id, guest_session_id, language, language_selected, mode, title, status) VALUES (?, ?, ?, 1, 'customer', ?, 'active')",
      req.user?.id ?? null,
      guestId,
      lang,
      lang === 'bn' ? 'নতুন কথোপকথন' : 'New Support Chat'
    );
    res.status(201).json({ conversationId: Number(created.lastInsertRowid), language: lang });
  }));

  router.get('/ai/conversations/:id/messages', asyncHandler(async (req, res) => {
    const convId = parsePositiveIntId(req.params.id);
    if (!convId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const guestId = resolveAiGuestId(req, res);
    const conv = await resolveCustomerConversation(req, guestId, convId);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found or unauthorized.' });
      return;
    }
    const afterId = parsePositiveIntId(req.query.afterId) || 0;
    const rows = await db.all<Record<string, unknown>>(
      'SELECT id, conversation_id, sender_role, content, intent, model_used, metadata_json, feedback, input_mode, urgency, confidence, created_at FROM ai_messages WHERE conversation_id = ? AND id > ? ORDER BY id ASC LIMIT 120',
      convId,
      afterId
    );
    res.json({
      conversationId: convId,
      aiPaused: Number(conv.ai_paused) === 1,
      escalatedTicketId: conv.escalated_ticket_id || null,
      messages: rows.map(normalizeMessageRow),
    });
  }));

  router.get('/ai/session', asyncHandler(async (req, res) => {
    const guestId = resolveAiGuestId(req, res);
    const requestedConvId = parsePositiveIntId(req.query.conversationId);
    const [conv, settings, availability, prefs] = await Promise.all([
      requestedConvId
        ? resolveCustomerConversation(req, guestId, requestedConvId)
        : req.user
          ? db.get<{ id: number; language: string; language_selected: number; ai_paused: number; escalated_ticket_id: number | null }>(
              "SELECT id, language, language_selected, ai_paused, escalated_ticket_id FROM ai_conversations WHERE user_id = ? AND mode = 'customer' ORDER BY id DESC LIMIT 1",
              req.user.id
            )
          : db.get<{ id: number; language: string; language_selected: number; ai_paused: number; escalated_ticket_id: number | null }>(
              "SELECT id, language, language_selected, ai_paused, escalated_ticket_id FROM ai_conversations WHERE guest_session_id = ? AND mode = 'customer' ORDER BY id DESC LIMIT 1",
              guestId
            ),
      getAllSettingsMap(),
      getAgentAvailability(),
      req.user
        ? db.get<{ personalization_consent: number }>('SELECT personalization_consent FROM customer_ai_preferences WHERE user_id = ?', req.user.id).catch(() => undefined)
        : Promise.resolve(undefined),
    ]);

    const messages = conv
      ? await db.all<Record<string, unknown>>(
          'SELECT id, conversation_id, sender_role, content, intent, model_used, metadata_json, feedback, input_mode, urgency, confidence, created_at FROM ai_messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 80',
          conv.id
        )
      : [];

    const normalized = messages.map(normalizeMessageRow);

    res.json({
      conversationId: conv?.id || null,
      language: conv?.language || String(settings.ai_default_language || 'en'),
      languageSelected: Boolean(conv && (Number((conv as { language_selected?: number }).language_selected) === 1 || messages.length > 0)),
      aiPaused: Boolean(conv && Number(conv.ai_paused) === 1),
      escalatedTicketId: conv?.escalated_ticket_id || null,
      messages: normalized,
      aiConfigured: isGeminiAudioConfigured(),
      aiEnabled: settings.ai_assistant_enabled !== false,
      textEnabled: settings.ai_text_enabled !== false,
      voiceEnabled: settings.ai_voice_enabled !== false,
      voiceAutoReadDefault: Boolean(settings.ai_voice_auto_read_default),
      reasoningMode: String(settings.ai_reasoning_mode || 'advanced'),
      responseTone: String(settings.ai_response_tone || 'friendly'),
      welcomeMessageEn: String(settings.ai_welcome_message_en || ''),
      welcomeMessageBn: String(settings.ai_welcome_message_bn || ''),
      personalizationConsent: prefs ? Number(prefs.personalization_consent) === 1 : true,
      agentAvailability: availability,
    });
  }));

  router.post('/ai/language', asyncHandler(async (req, res) => {
    const lang: AiLanguage = req.body?.language === 'bn' ? 'bn' : 'en';
    const conversationIdInput = parsePositiveIntId(req.body?.conversationId);
    const guestId = resolveAiGuestId(req, res);

    let convId = conversationIdInput;
    if (convId) {
      const existing = await db.get<{ id: number; user_id: number | null; guest_session_id: string }>(
        'SELECT id, user_id, guest_session_id FROM ai_conversations WHERE id = ?',
        convId
      );
      if (
        !existing ||
        (req.user ? Number(existing.user_id) !== req.user.id && existing.guest_session_id !== guestId : existing.guest_session_id !== guestId)
      ) {
        convId = null;
      }
    }

    if (!convId) {
      const created = await db.run(
        "INSERT INTO ai_conversations (user_id, guest_session_id, language, language_selected, mode, title) VALUES (?, ?, ?, 1, 'customer', ?)",
        req.user?.id ?? null,
        guestId,
        lang,
        lang === 'bn' ? 'বাংলা কথোপকথন' : 'New Support Chat'
      );
      convId = Number(created.lastInsertRowid);
    } else {
      await db.run(
        "UPDATE ai_conversations SET language = ?, language_selected = 1, updated_at = datetime('now') WHERE id = ?",
        lang,
        convId
      );
    }

    res.json({ ok: true, conversationId: convId, language: lang, languageSelected: true });
  }));

  router.post('/ai/chat', asyncHandler(async (req, res) => {
    const message = String(req.body?.message || '').trim().slice(0, 1200);
    const requestedLang: AiLanguage = req.body?.language === 'bn' ? 'bn' : 'en';
    const inputMode: 'text' | 'voice' = req.body?.inputMode === 'voice' ? 'voice' : 'text';
    const conversationIdInput = parsePositiveIntId(req.body?.conversationId);
    if (!message) {
      res.status(400).json({ error: 'Please enter a message for NEXORA AI PRO.' });
      return;
    }

    const settings = await getAllSettingsMap();
    if (settings.ai_assistant_enabled === false || (inputMode === 'text' && settings.ai_text_enabled === false)) {
      res.status(503).json({
        error:
          requestedLang === 'bn'
            ? 'NEXORA AI PRO বর্তমানে রক্ষণাবেক্ষণের জন্য সাময়িকভাবে বন্ধ আছে। অনুগ্রহ করে মানব সহায়তা ব্যবহার করুন।'
            : 'NEXORA AI PRO is temporarily disabled by Admin. Please use Human Support.',
      });
      return;
    }

    const guestId = resolveAiGuestId(req, res);
    const dedupeKey = `${req.user?.id ?? guestId}:${conversationIdInput ?? 'new'}:${message.toLowerCase().slice(0, 180)}`;
    const prevTurnTs = inFlightAiTurns.get(dedupeKey);
    if (prevTurnTs && Date.now() - prevTurnTs < 8000) {
      res.status(409).json({ error: 'Your message is already being processed. Please wait a moment.' });
      return;
    }
    inFlightAiTurns.set(dedupeKey, Date.now());
    try {
    let convId = conversationIdInput;
    let isNewConversation = false;
    let isAiPaused = false;
    if (convId) {
      const existing = await db.get<{ id: number; user_id: number | null; guest_session_id: string; ai_paused: number }>(
        'SELECT id, user_id, guest_session_id, ai_paused FROM ai_conversations WHERE id = ?',
        convId
      );
      if (
        !existing ||
        (req.user ? Number(existing.user_id) !== req.user.id && existing.guest_session_id !== guestId : existing.guest_session_id !== guestId)
      ) {
        convId = null;
      } else {
        isAiPaused = Number(existing.ai_paused) === 1;
      }
    }

    if (!convId) {
      const created = await db.run(
        "INSERT INTO ai_conversations (user_id, guest_session_id, language, language_selected, mode, title) VALUES (?, ?, ?, 1, 'customer', ?)",
        req.user?.id ?? null,
        guestId,
        requestedLang,
        message.slice(0, 80)
      );
      convId = Number(created.lastInsertRowid);
      isNewConversation = true;
    } else {
      void db.run("UPDATE ai_conversations SET language = ?, language_selected = 1, updated_at = datetime('now') WHERE id = ?", requestedLang, convId).catch(() => {});
    }

    const custMsgRes = await db.run(
      "INSERT INTO ai_messages (conversation_id, sender_role, content, input_mode) VALUES (?, 'customer', ?, ?)",
      convId,
      message,
      inputMode
    );
    const custMsgId = Number(custMsgRes.lastInsertRowid);

    if (isAiPaused) {
      broadcastAiMessage({
        conversationId: convId,
        customerId: req.user?.id ?? null,
        aiPaused: true,
        message: {
          id: custMsgId,
          conversation_id: convId,
          sender_role: 'customer',
          content: message,
          created_at: new Date().toISOString(),
        },
      });
      res.json({
        conversationId: convId,
        aiPaused: true,
        message: {
          id: -Date.now(),
          conversation_id: convId,
          sender_role: 'admin',
          content:
            requestedLang === 'bn'
              ? 'আপনার বার্তাটি আমাদের সাপোর্ট টিমের কাছে পৌঁছেছে। একজন মানব প্রতিনিধি যুক্ত হয়ে উত্তর দেবেন — কোনো এজেন্ট এখনো সংযুক্ত হননি।'
              : 'Your message has been delivered to our support queue. A human agent has not joined yet and will respond as soon as available.',
          intent: 'human_handover_active',
          model_used: 'human-handover',
          created_at: new Date().toISOString(),
        },
      });
      return;
    }

    // Load strictly prior chronological messages (excluding the just-inserted customer message)
    const history = isNewConversation
      ? []
      : (
          await db.all<{ sender_role: string; content: string }>(
            'SELECT sender_role, content FROM ai_messages WHERE conversation_id = ? AND id < ? ORDER BY id DESC LIMIT 6',
            convId,
            custMsgId
          )
        ).reverse();

    const aiResult = await processCustomerAiMessage({
      message,
      language: requestedLang,
      userId: req.user?.id ?? null,
      conversationId: convId,
      inputMode,
      history,
      settings,
    });

    await db.run(
      `UPDATE ai_conversations
       SET issue_category = ?, urgency = ?, detected_lang_style = ?,
           unanswered_flag = CASE WHEN ? = 1 THEN 1 ELSE unanswered_flag END,
           escalation_priority = CASE WHEN ? = 'high' THEN 'high' ELSE escalation_priority END,
           escalation_reason = CASE WHEN ? != '' THEN ? ELSE escalation_reason END,
           resolved_by_ai = CASE WHEN ? = 'high' AND ? = 0 THEN 1 ELSE resolved_by_ai END,
           updated_at = datetime('now')
       WHERE id = ?`,
      String(aiResult.intent || ''),
      aiResult.urgency,
      aiResult.langStyle || requestedLang,
      aiResult.isUnanswered ? 1 : 0,
      aiResult.urgency,
      aiResult.escalationReason || '',
      aiResult.escalationReason || '',
      aiResult.confidence || 'high',
      aiResult.suggestEscalation ? 1 : 0,
      convId
    );

    const meta = {
      cards: aiResult.cards,
      alternatives: aiResult.alternatives,
      comparison: aiResult.comparison,
      payment_guide: aiResult.payment_guide,
      order_tracking: aiResult.order_tracking,
      order_draft: aiResult.order_draft,
      missing_info: aiResult.missingInfo,
      quickReplies: aiResult.quickReplies,
      suggestEscalation: aiResult.suggestEscalation,
      escalationReason: aiResult.escalationReason,
      langStyle: aiResult.langStyle,
    };

    const aiMsgRes = await db.run(
      `INSERT INTO ai_messages (conversation_id, sender_role, content, intent, intent_secondary, urgency, model_used, metadata_json, input_mode, latency_ms, tokens_used, is_unanswered, prompt_injection_flagged, confidence)
       VALUES (?, 'ai', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      convId,
      aiResult.reply,
      aiResult.intent,
      aiResult.secondaryIntent || '',
      aiResult.urgency,
      aiResult.modelUsed,
      JSON.stringify(meta),
      inputMode,
      aiResult.latencyMs,
      aiResult.tokensUsed,
      aiResult.isUnanswered ? 1 : 0,
      aiResult.promptInjectionFlagged ? 1 : 0,
      aiResult.confidence || 'high'
    );

    res.json({
      conversationId: convId,
      aiPaused: false,
      message: {
        id: Number(aiMsgRes.lastInsertRowid),
        conversation_id: convId,
        sender_role: 'ai',
        content: aiResult.reply,
        intent: aiResult.intent,
        urgency: aiResult.urgency,
        model_used: aiResult.modelUsed,
        confidence: aiResult.confidence,
        ...meta,
        created_at: new Date().toISOString(),
      },
    });
    } finally {
      inFlightAiTurns.delete(dedupeKey);
    }
  }));

  router.post('/ai/chat/stream', asyncHandler(async (req, res) => {
    const message = String(req.body?.message || '').trim().slice(0, 1200);
    const requestedLang: AiLanguage = req.body?.language === 'bn' ? 'bn' : 'en';
    const inputMode: 'text' | 'voice' = req.body?.inputMode === 'voice' ? 'voice' : 'text';
    const conversationIdInput = parsePositiveIntId(req.body?.conversationId);
    if (!message) {
      res.status(400).json({ error: 'Please enter a message for NEXORA AI PRO.' });
      return;
    }

    const settings = await getAllSettingsMap();
    if (settings.ai_assistant_enabled === false || (inputMode === 'text' && settings.ai_text_enabled === false)) {
      res.status(503).json({
        error:
          requestedLang === 'bn'
            ? 'NEXORA AI PRO বর্তমানে বন্ধ আছে। অনুগ্রহ করে মানব সহায়তা ব্যবহার করুন।'
            : 'NEXORA AI PRO is temporarily disabled. Please use Human Support.',
      });
      return;
    }

    const guestId = resolveAiGuestId(req, res);
    const dedupeKey = `${req.user?.id ?? guestId}:${conversationIdInput ?? 'new'}:${message.toLowerCase().slice(0, 180)}`;
    const prevTurnTs = inFlightAiTurns.get(dedupeKey);
    if (prevTurnTs && Date.now() - prevTurnTs < 8000) {
      res.status(409).json({ error: 'Your message is already being processed. Please wait a moment.' });
      return;
    }
    inFlightAiTurns.set(dedupeKey, Date.now());
    let convId = conversationIdInput;
    let isNewConversation = false;
    let isAiPaused = false;
    let custMsgId = 0;
    try {
      if (convId) {
        const existing = await db.get<{ id: number; user_id: number | null; guest_session_id: string; ai_paused: number }>(
          'SELECT id, user_id, guest_session_id, ai_paused FROM ai_conversations WHERE id = ?',
          convId
        );
        if (
          !existing ||
          (req.user ? Number(existing.user_id) !== req.user.id && existing.guest_session_id !== guestId : existing.guest_session_id !== guestId)
        ) {
          convId = null;
        } else {
          isAiPaused = Number(existing.ai_paused) === 1;
        }
      }

      if (!convId) {
        const created = await db.run(
          "INSERT INTO ai_conversations (user_id, guest_session_id, language, language_selected, mode, title) VALUES (?, ?, ?, 1, 'customer', ?)",
          req.user?.id ?? null,
          guestId,
          requestedLang,
          message.slice(0, 80)
        );
        convId = Number(created.lastInsertRowid);
        isNewConversation = true;
      } else {
        void db.run("UPDATE ai_conversations SET language = ?, language_selected = 1, updated_at = datetime('now') WHERE id = ?", requestedLang, convId).catch(() => {});
      }

      const custMsgRes = await db.run(
        "INSERT INTO ai_messages (conversation_id, sender_role, content, input_mode) VALUES (?, 'customer', ?, ?)",
        convId,
        message,
        inputMode
      );
      custMsgId = Number(custMsgRes.lastInsertRowid);
    } catch (initErr) {
      inFlightAiTurns.delete(dedupeKey);
      throw initErr;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (event: string, data: Record<string, unknown>) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    if (isAiPaused) {
      inFlightAiTurns.delete(dedupeKey);
      const text =
        requestedLang === 'bn'
          ? 'আপনার বার্তাটি আমাদের সাপোর্ট এজেন্টের কাছে পাঠানো হয়েছে। একজন প্রতিনিধি শীঘ্রই উত্তর দেবেন।'
          : 'Your message has been delivered to our support agent. A human representative will reply shortly.';
      writeEvent('meta', { conversationId: convId, aiPaused: true, intent: 'human_handover_active' });
      writeEvent('delta', { text });
      writeEvent('done', {
        conversationId: convId,
        aiPaused: true,
        message: {
          id: -Date.now(),
          conversation_id: convId,
          sender_role: 'admin',
          content: text,
          intent: 'human_handover_active',
          model_used: 'human-handover',
          created_at: new Date().toISOString(),
        },
      });
      res.end();
      return;
    }

    let aborted = false;
    req.on('close', () => {
      aborted = true;
    });

    try {
      const history = isNewConversation
        ? []
        : (
            await db.all<{ sender_role: string; content: string }>(
              'SELECT sender_role, content FROM ai_messages WHERE conversation_id = ? AND id < ? ORDER BY id DESC LIMIT 4',
              convId,
              custMsgId
            )
          ).reverse();

      const gen = processCustomerAiStream({
        message,
        language: requestedLang,
        userId: req.user?.id ?? null,
        conversationId: convId,
        inputMode,
        history,
        settings,
      });

      let step = await gen.next();
      while (!step.done) {
        if (aborted) return;
        writeEvent(step.value.event, { conversationId: convId, ...step.value.data });
        step = await gen.next();
      }
      if (aborted) return;
      const aiResult = step.value;

      void db.run(
        `UPDATE ai_conversations
         SET issue_category = ?, urgency = ?, detected_lang_style = ?,
             unanswered_flag = CASE WHEN ? = 1 THEN 1 ELSE unanswered_flag END,
             escalation_priority = CASE WHEN ? = 'high' THEN 'high' ELSE escalation_priority END,
             escalation_reason = CASE WHEN ? != '' THEN ? ELSE escalation_reason END,
             resolved_by_ai = CASE WHEN ? = 'high' AND ? = 0 THEN 1 ELSE resolved_by_ai END,
             updated_at = datetime('now')
         WHERE id = ?`,
        String(aiResult.intent || ''),
        aiResult.urgency,
        aiResult.langStyle || requestedLang,
        aiResult.isUnanswered ? 1 : 0,
        aiResult.urgency,
        aiResult.escalationReason || '',
        aiResult.escalationReason || '',
        aiResult.confidence || 'high',
        aiResult.suggestEscalation ? 1 : 0,
        convId
      ).catch(() => {});

      const meta = {
        cards: aiResult.cards,
        alternatives: aiResult.alternatives,
        comparison: aiResult.comparison,
        payment_guide: aiResult.payment_guide,
        order_tracking: aiResult.order_tracking,
        order_draft: aiResult.order_draft,
        missing_info: aiResult.missingInfo,
        quickReplies: aiResult.quickReplies,
        suggestEscalation: aiResult.suggestEscalation,
        escalationReason: aiResult.escalationReason,
        langStyle: aiResult.langStyle,
      };

      const aiMsgRes = await db.run(
        `INSERT INTO ai_messages (conversation_id, sender_role, content, intent, intent_secondary, urgency, model_used, metadata_json, input_mode, latency_ms, tokens_used, is_unanswered, prompt_injection_flagged, confidence)
         VALUES (?, 'ai', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        convId,
        aiResult.reply,
        aiResult.intent,
        aiResult.secondaryIntent || '',
        aiResult.urgency,
        aiResult.modelUsed,
        JSON.stringify(meta),
        inputMode,
        aiResult.latencyMs,
        aiResult.tokensUsed,
        aiResult.isUnanswered ? 1 : 0,
        aiResult.promptInjectionFlagged ? 1 : 0,
        aiResult.confidence || 'high'
      );

      writeEvent('done', {
        conversationId: convId,
        aiPaused: false,
        message: {
          id: Number(aiMsgRes.lastInsertRowid),
          conversation_id: convId,
          sender_role: 'ai',
          content: aiResult.reply,
          intent: aiResult.intent,
          urgency: aiResult.urgency,
          model_used: aiResult.modelUsed,
          confidence: aiResult.confidence,
          ...meta,
          created_at: new Date().toISOString(),
        },
      });
    } catch (err) {
      if (!aborted) {
        writeEvent('error', { error: err instanceof Error ? err.message : 'Streaming failed.' });
      }
    } finally {
      inFlightAiTurns.delete(dedupeKey);
      if (!res.writableEnded) res.end();
    }
  }));

  router.post('/ai/transcribe', asyncHandler(async (req, res) => {
    const settings = await getAllSettingsMap();
    if (settings.ai_assistant_enabled === false || settings.ai_voice_enabled === false) {
      res.status(503).json({ error: 'Voice input is currently disabled by Admin.' });
      return;
    }
    if (!isGeminiAudioConfigured()) {
      res.status(503).json({
        error: 'Voice transcription requires server-side GEMINI_API_KEY configuration. You can type your message directly or use browser speech input.',
        code: 'VOICE_NOT_CONFIGURED',
      });
      return;
    }
    const audioBase64 = String(req.body?.audioBase64 || '').trim();
    const mimeType = String(req.body?.mimeType || 'audio/webm').trim().slice(0, 80);
    const languageHint: AiLanguage = req.body?.language === 'bn' ? 'bn' : 'en';
    const conversationId = parsePositiveIntId(req.body?.conversationId);
    if (!audioBase64 || audioBase64.length > 6_000_000) {
      res.status(400).json({ error: 'Valid audio payload (under ~4 MB) is required.' });
      return;
    }
    try {
      const result = await transcribeAudioWithGemini({
        audioBase64,
        mimeType,
        languageHint,
        conversationId,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to transcribe audio right now.',
      });
    }
  }));

  router.post('/ai/tts', asyncHandler(async (req, res) => {
    const settings = await getAllSettingsMap();
    if (settings.ai_assistant_enabled === false || settings.ai_voice_enabled === false) {
      res.status(503).json({ error: 'Voice playback is currently disabled by Admin.' });
      return;
    }
    if (!isGeminiAudioConfigured()) {
      res.status(503).json({
        error: 'Neural voice playback requires server-side GEMINI_API_KEY configuration.',
        code: 'TTS_NOT_CONFIGURED',
      });
      return;
    }
    const text = String(req.body?.text || '').trim().slice(0, 900);
    const language: AiLanguage = req.body?.language === 'bn' ? 'bn' : 'en';
    const conversationId = parsePositiveIntId(req.body?.conversationId);
    if (!text) {
      res.status(400).json({ error: 'Text is required for speech synthesis.' });
      return;
    }
    try {
      const result = await synthesizeSpeechWithGemini({ text, language, conversationId });
      res.setHeader('Content-Type', result.mimeType);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(result.audioBuffer);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to synthesize speech right now.',
      });
    }
  }));

  router.post('/ai/messages/:id/feedback', asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    const feedback = req.body?.feedback === 'up' ? 'up' : req.body?.feedback === 'down' ? 'down' : null;
    if (!id || !feedback) {
      res.status(400).json({ error: 'Valid message ID and feedback ("up" or "down") required.' });
      return;
    }
    const msg = await db.get<{ id: number; conversation_id: number }>('SELECT id, conversation_id FROM ai_messages WHERE id = ?', id);
    await db.run('UPDATE ai_messages SET feedback = ? WHERE id = ?', feedback, id);
    if (msg) {
      await db.run(
        'INSERT INTO ai_feedback (conversation_id, message_id, user_id, sentiment) VALUES (?, ?, ?, ?)',
        msg.conversation_id,
        msg.id,
        req.user?.id ?? null,
        feedback
      ).catch(() => {});
    }
    res.json({ ok: true });
  }));

  router.post('/ai/escalate', asyncHandler(async (req, res) => {
    const conversationId = parsePositiveIntId(req.body?.conversationId);
    const customerName = String(req.body?.customerName || req.user?.name || 'NEXORA Customer').trim().slice(0, 120);
    const customerPhone = normalizeBangladeshPhone(String(req.body?.customerPhone || req.user?.phone || ''));
    const customerEmail = String(req.body?.customerEmail || req.user?.email || '').trim().slice(0, 160);
    const category = String(req.body?.category || 'AI Chat Escalation').trim().slice(0, 80);
    const rawPriority = String(req.body?.priority || 'normal').toLowerCase();
    const isUrgentCat = /payment|refund|security|fraud|complaint|dispute/i.test(category);
    const priority = ['low', 'normal', 'medium', 'high', 'urgent'].includes(rawPriority)
      ? (isUrgentCat && rawPriority === 'normal' ? 'high' : rawPriority)
      : isUrgentCat ? 'high' : 'normal';
    const summary = String(req.body?.summary || 'Escalated from NEXORA AI Support live chat for human assistance.').trim();

    if (!customerPhone && !customerEmail) {
      res.status(400).json({ error: 'Please provide your Bangladesh mobile number or email so support can reach you.' });
      return;
    }

    // Build full conversation transcript snippet for seamless human handover
    let transcript = '';
    if (conversationId) {
      const recentMsgs = await db.all<{ sender_role: string; content: string }>(
        'SELECT sender_role, content FROM ai_messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 10',
        conversationId
      );
      if (recentMsgs.length > 0) {
        recentMsgs.reverse();
        transcript = recentMsgs
          .map((m) => `[${m.sender_role.toUpperCase()}]: ${String(m.content || '').slice(0, 220)}`)
          .join('\n');
      }
    }

    const fullContext = transcript ? `${summary.slice(0, 350)}\n\n--- Chat Transcript ---\n${transcript}`.slice(0, 1800) : summary.slice(0, 1200);
    const availability = await getAgentAvailability();
    const onlineAgent = availability.agents.find((a) => a.status === 'online');

    const ticketRes = await db.run(
      `INSERT INTO support_tickets (user_id, customer_name, customer_email, customer_phone, category, subject, message, status, conversation_id, ai_paused, context_summary, priority, assigned_agent_id, source_channel)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, 1, ?, ?, ?, 'ai_chat')`,
      req.user?.id ?? null,
      customerName,
      customerEmail,
      customerPhone,
      category,
      `Support Request: ${category}`,
      summary.slice(0, 1200),
      conversationId,
      fullContext,
      priority,
      onlineAgent && typeof onlineAgent.id === 'number' && availability.totalConfigured > 0
        ? (await db.get<{ id: number }>('SELECT id FROM support_agents WHERE id = ?', onlineAgent.id))?.id ?? null
        : null
    );
    const ticketId = Number(ticketRes.lastInsertRowid);
    if (conversationId) {
      await db.run(
        "UPDATE ai_conversations SET escalated_ticket_id = ?, ai_paused = 1, status = 'escalated', escalation_priority = ?, escalation_reason = ?, updated_at = datetime('now') WHERE id = ?",
        ticketId,
        priority,
        summary.slice(0, 240),
        conversationId
      );
    }
    await db.run(
      'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
      'admin',
      `[${priority.toUpperCase()}] Chat Escalated (#${ticketId})`,
      `${customerName} requested human support (${category}).`
    );
    res.status(201).json({
      ok: true,
      ticketId,
      priority,
      aiPaused: true,
      agentJoined: false,
      agentsOnline: availability.onlineCount,
      assignedAgentName: onlineAgent ? onlineAgent.name : null,
      notice:
        availability.onlineCount > 0
          ? `Ticket #${ticketId} created and queued for our support team (${availability.onlineCount} online). A human agent has not joined this chat yet.`
          : `Ticket #${ticketId} created with your full chat history. All agents are currently offline and will respond soon.`,
    });
  }));

  router.post('/ai/tickets/:id/feedback', asyncHandler(async (req, res) => {
    const ticketId = parsePositiveIntId(req.params.id);
    const rating = Math.round(Number(req.body?.rating || 0));
    const comment = String(req.body?.comment || '').trim().slice(0, 500);
    if (!ticketId || rating < 1 || rating > 5) {
      res.status(400).json({ error: 'Valid ticket ID and rating (1–5) are required.' });
      return;
    }
    const ticket = await db.get<{ id: number; user_id: number | null; conversation_id: number | null }>(
      'SELECT id, user_id, conversation_id FROM support_tickets WHERE id = ?',
      ticketId
    );
    if (!ticket) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    if (ticket.user_id && req.user?.role !== 'admin' && req.user?.id !== ticket.user_id) {
      res.status(403).json({ error: 'You are not authorized to rate this ticket.' });
      return;
    }
    await db.run(
      "UPDATE support_tickets SET resolution_rating = ?, resolution_comment = ?, updated_at = datetime('now') WHERE id = ?",
      rating,
      comment,
      ticketId
    );
    await db.run(
      'INSERT INTO ai_feedback (conversation_id, ticket_id, user_id, rating, sentiment, comment) VALUES (?, ?, ?, ?, ?, ?)',
      ticket.conversation_id ?? null,
      ticketId,
      req.user?.id ?? null,
      rating,
      rating >= 4 ? 'up' : rating <= 2 ? 'down' : 'neutral',
      comment
    ).catch(() => {});
    res.json({ ok: true, rating });
  }));

  // Customer creates an AI Order Draft (must go through Admin approval before converting to an Order)
  router.post('/ai/order-requests', orderLimiter, asyncHandler(async (req, res) => {
    const {
      conversationId,
      productId,
      variantLabel = 'Standard',
      quantity = 1,
      customerName,
      customerPhone,
      division = 'Dhaka',
      district = 'Dhaka',
      upazila = 'Dhaka Metro',
      fullAddress,
      paymentMethod = 'cod',
      bkashTxId = '',
      bkashSenderNumber = '',
    } = req.body as Record<string, unknown>;

    const pid = parsePositiveIntId(productId);
    const qty = Math.max(1, Math.min(20, Math.floor(Number(quantity) || 1)));
    const cleanPhone = normalizeBangladeshPhone(String(customerPhone || ''));
    if (!pid || !String(customerName || '').trim() || !/^01[3-9]\d{8}$/.test(cleanPhone) || !String(fullAddress || '').trim()) {
      res.status(400).json({ error: 'Valid product, customer name, 11-digit BD mobile number, and full address are required.' });
      return;
    }

    const allowedAiMethods = new Set(['cod', 'bkash', 'nagad', 'rocket', 'bank']);
    const reqMethod = String(paymentMethod || 'cod').toLowerCase();
    const payMethod = allowedAiMethods.has(reqMethod) ? reqMethod : 'cod';
    const prod = await db.get<{
      id: number;
      name: string;
      selling_price: number;
      discount_percent: number;
      stock_qty: number;
      free_delivery: number;
    }>("SELECT id, name, selling_price, discount_percent, stock_qty, free_delivery FROM products WHERE id = ? AND status IN ('approved', 'published')", pid);

    if (!prod || prod.stock_qty < qty) {
      res.status(409).json({ error: 'Selected product is out of stock or unavailable.' });
      return;
    }

    // 30-second duplicate pending AI order guard (DB-agnostic UTC cutoff)
    const thirtySecAgo = new Date(Date.now() - 30_000).toISOString().slice(0, 19).replace('T', ' ');
    const dupCheck = await db.get<{ id: number }>(
      `SELECT id FROM ai_order_requests
       WHERE customer_phone = ? AND product_id = ? AND quantity = ? AND status = 'pending_admin_approval'
         AND created_at >= ?
       LIMIT 1`,
      cleanPhone,
      pid,
      qty,
      thirtySecAgo
    );
    if (dupCheck) {
      res.status(409).json({ error: 'An identical order request was just submitted. Please wait 30 seconds before retrying.' });
      return;
    }

    const unitPrice = Math.max(1, Math.round(prod.selling_price * (1 - (prod.discount_percent || 0) / 100)));
    const subtotal = unitPrice * qty;
    const zone = await db.get<{ standard_charge: number; free_threshold: number }>(
      'SELECT standard_charge, free_threshold FROM delivery_zones WHERE LOWER(division) = LOWER(?) LIMIT 1',
      String(division || 'Dhaka').trim()
    );
    const deliveryCharge =
      prod.free_delivery === 1 || subtotal >= Number(zone?.free_threshold ?? 3500)
        ? 0
        : Number(zone?.standard_charge ?? 100);
    const totalAmount = subtotal + deliveryCharge;

    const inserted = await db.run(
      `INSERT INTO ai_order_requests (
         conversation_id, customer_id, customer_name, customer_phone, division, district, upazila, full_address,
         product_id, product_name, variant_label, quantity, unit_price, delivery_charge, total_amount,
         payment_method, bkash_tx_id, bkash_sender_number, ai_summary, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_admin_approval')`,
      parsePositiveIntId(conversationId),
      req.user?.id ?? null,
      String(customerName).trim(),
      cleanPhone,
      String(division || 'Dhaka').trim(),
      String(district || division || 'Dhaka').trim(),
      String(upazila || 'Dhaka Metro').trim(),
      String(fullAddress).trim(),
      prod.id,
      prod.name,
      String(variantLabel || 'Standard').trim(),
      qty,
      unitPrice,
      deliveryCharge,
      totalAmount,
      payMethod,
      String(bkashTxId || '').trim().toUpperCase(),
      normalizeBangladeshPhone(String(bkashSenderNumber || '')),
      `AI Chat Order: ${prod.name} x${qty} (${payMethod.toUpperCase()}) · ৳${totalAmount}`
    );

    await db.run(
      'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
      'admin',
      `New AI Order Approval (#${inserted.lastInsertRowid})`,
      `${String(customerName).trim()} submitted ${prod.name} x${qty} (৳${totalAmount}) via NEXORA AI PRO.`
    );

    const requestRecord = await db.get('SELECT * FROM ai_order_requests WHERE id = ?', Number(inserted.lastInsertRowid));
    res.status(201).json({ ok: true, orderRequest: requestRecord });
  }));

  // ==================== 3. ADMIN NEXORA AI PRO WORKSPACE & ORDER APPROVALS ====================
  router.get('/admin/ai/overview', requireAdminPermission('ai_pro'), asyncHandler(async (_req, res) => {
    const [orderRequests, knowledgeBase, faqs, recentLogs, conversations, supportAgents, settings] = await Promise.all([
      db.all('SELECT * FROM ai_order_requests ORDER BY id DESC LIMIT 100'),
      db.all('SELECT * FROM ai_knowledge_base ORDER BY id DESC LIMIT 150'),
      db.all('SELECT * FROM faqs ORDER BY sort_order ASC, id DESC LIMIT 100').catch(() => []),
      db.all('SELECT * FROM ai_admin_logs ORDER BY id DESC LIMIT 50'),
      db.all(
        `SELECT ac.*, u.name as customer_name, u.email as customer_email,
                (SELECT COUNT(*) FROM ai_messages am WHERE am.conversation_id = ac.id) as message_count
         FROM ai_conversations ac
         LEFT JOIN users u ON u.id = ac.user_id
         ORDER BY ac.id DESC LIMIT 60`
      ),
      db.all('SELECT * FROM support_agents ORDER BY id ASC').catch(() => []),
      getAllSettingsMap(),
    ]);
    res.json({
      geminiConfigured: isGeminiAudioConfigured(),
      modules: ADMIN_AI_MODULES,
      orderRequests,
      knowledgeBase,
      faqs,
      recentLogs,
      conversations,
      supportAgents,
      settings: {
        ai_assistant_enabled: settings.ai_assistant_enabled !== false,
        ai_text_enabled: settings.ai_text_enabled !== false,
        ai_voice_enabled: settings.ai_voice_enabled !== false,
        ai_default_language: String(settings.ai_default_language || 'en'),
        ai_reasoning_mode: String(settings.ai_reasoning_mode || 'advanced'),
        ai_cache_enabled: settings.ai_cache_enabled !== false,
        ai_voice_auto_read_default: Boolean(settings.ai_voice_auto_read_default),
        ai_welcome_message_en: String(settings.ai_welcome_message_en || ''),
        ai_welcome_message_bn: String(settings.ai_welcome_message_bn || ''),
        ai_response_tone: String(settings.ai_response_tone || 'friendly'),
        ai_auto_escalate_disputes: settings.ai_auto_escalate_disputes !== false,
      },
    });
  }));

  router.patch('/admin/ai/settings', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const allowed: Record<string, (v: unknown) => string> = {
      ai_assistant_enabled: (v) => JSON.stringify(Boolean(v)),
      ai_text_enabled: (v) => JSON.stringify(Boolean(v)),
      ai_voice_enabled: (v) => JSON.stringify(Boolean(v)),
      ai_cache_enabled: (v) => JSON.stringify(Boolean(v)),
      ai_voice_auto_read_default: (v) => JSON.stringify(Boolean(v)),
      ai_auto_escalate_disputes: (v) => JSON.stringify(Boolean(v)),
      ai_default_language: (v) => JSON.stringify(v === 'bn' ? 'bn' : 'en'),
      ai_reasoning_mode: (v) =>
        JSON.stringify(['fast', 'balanced', 'advanced', 'deep'].includes(String(v)) ? String(v) : 'advanced'),
      ai_response_tone: (v) =>
        JSON.stringify(['friendly', 'concise', 'detailed'].includes(String(v)) ? String(v) : 'friendly'),
      ai_welcome_message_en: (v) => JSON.stringify(String(v || '').trim().slice(0, 400)),
      ai_welcome_message_bn: (v) => JSON.stringify(String(v || '').trim().slice(0, 400)),
    };
    const updates: string[] = [];
    for (const [k, serialize] of Object.entries(allowed)) {
      if (req.body && k in req.body) {
        const val = serialize(req.body[k]);
        await db.run(
          'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
          k,
          val
        );
        updates.push(`${k}=${val}`);
      }
    }
    if (updates.length > 0) {
      invalidateAiReadCache();
      await db.run('DELETE FROM ai_response_cache').catch(() => {});
      await logActivity(req.user!.id, req.user!.name, 'admin', 'AI_SETTINGS_UPDATED', 'ai_pro', 'settings', updates.join(', ').slice(0, 500));
      await db.run(
        'INSERT INTO settings_history (actor_id, actor_name, summary, snapshot_json) VALUES (?, ?, ?, ?)',
        req.user!.id,
        req.user!.name,
        `AI Config Updated: ${updates.length} field(s)`,
        JSON.stringify(req.body || {})
      ).catch(() => {});
    }
    const fresh = await getAllSettingsMap();
    res.json({
      ok: true,
      settings: {
        ai_assistant_enabled: fresh.ai_assistant_enabled !== false,
        ai_text_enabled: fresh.ai_text_enabled !== false,
        ai_voice_enabled: fresh.ai_voice_enabled !== false,
        ai_default_language: String(fresh.ai_default_language || 'en'),
        ai_reasoning_mode: String(fresh.ai_reasoning_mode || 'advanced'),
        ai_cache_enabled: fresh.ai_cache_enabled !== false,
        ai_voice_auto_read_default: Boolean(fresh.ai_voice_auto_read_default),
        ai_welcome_message_en: String(fresh.ai_welcome_message_en || ''),
        ai_welcome_message_bn: String(fresh.ai_welcome_message_bn || ''),
        ai_response_tone: String(fresh.ai_response_tone || 'friendly'),
        ai_auto_escalate_disputes: fresh.ai_auto_escalate_disputes !== false,
      },
    });
  }));

  router.get('/admin/ai/analytics', requireAdminPermission('ai_pro'), asyncHandler(async (_req, res) => {
    const [
      usageAgg,
      modeBreakdown,
      topIntents,
      feedbackAgg,
      ticketRating,
      convAgg,
      unansweredQuestions,
      secAgg,
    ] = await Promise.all([
      db.get<{
        total_requests: number;
        total_tokens: number;
        total_cost: number;
        avg_latency: number;
        cache_hits: number;
        err_cnt: number;
      }>(
        `SELECT COUNT(*) as total_requests,
                COALESCE(SUM(prompt_tokens + output_tokens), 0) as total_tokens,
                COALESCE(SUM(estimated_cost_usd), 0) as total_cost,
                COALESCE(AVG(latency_ms), 0) as avg_latency,
                COALESCE(SUM(cache_hit), 0) as cache_hits,
                COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0) as err_cnt
         FROM ai_usage_logs`
      ).catch(() => ({ total_requests: 0, total_tokens: 0, total_cost: 0, avg_latency: 0, cache_hits: 0, err_cnt: 0 })),
      db.all<{ input_mode: string; cnt: number }>(
        'SELECT channel as input_mode, COUNT(*) as cnt FROM ai_usage_logs GROUP BY channel'
      ).catch(() => []),
      db.all<{ intent: string; cnt: number }>(
        "SELECT intent, COUNT(*) as cnt FROM ai_messages WHERE sender_role = 'ai' AND intent != '' GROUP BY intent ORDER BY cnt DESC LIMIT 8"
      ).catch(() => []),
      db.get<{ up_cnt: number; down_cnt: number }>(
        "SELECT COALESCE(SUM(CASE WHEN feedback = 'up' THEN 1 ELSE 0 END), 0) as up_cnt, COALESCE(SUM(CASE WHEN feedback = 'down' THEN 1 ELSE 0 END), 0) as down_cnt FROM ai_messages"
      ).catch(() => ({ up_cnt: 0, down_cnt: 0 })),
      db.get<{ avg_rating: number; rated_cnt: number }>(
        'SELECT COALESCE(AVG(resolution_rating), 0) as avg_rating, COUNT(resolution_rating) as rated_cnt FROM support_tickets WHERE resolution_rating IS NOT NULL'
      ).catch(() => ({ avg_rating: 0, rated_cnt: 0 })),
      db.get<{
        total_convs: number;
        ai_resolved: number;
        escalated_cnt: number;
        unanswered_cnt: number;
      }>(
        `SELECT COUNT(*) as total_convs,
                COALESCE(SUM(CASE WHEN escalated_ticket_id IS NULL AND resolved_by_ai = 1 THEN 1 ELSE 0 END), 0) as ai_resolved,
                COALESCE(SUM(CASE WHEN escalated_ticket_id IS NOT NULL OR ai_paused = 1 THEN 1 ELSE 0 END), 0) as escalated_cnt,
                COALESCE(SUM(CASE WHEN unanswered_flag = 1 THEN 1 ELSE 0 END), 0) as unanswered_cnt
         FROM ai_conversations`
      ).catch(() => ({ total_convs: 0, ai_resolved: 0, escalated_cnt: 0, unanswered_cnt: 0 })),
      db.all<{ id: number; conversation_id: number; content: string; created_at: string }>(
        "SELECT m.id, m.conversation_id, m.content, m.created_at FROM ai_messages m WHERE m.sender_role = 'ai' AND m.is_unanswered = 1 ORDER BY m.id DESC LIMIT 15"
      ).catch(() => []),
      db.get<{ inj_cnt: number }>(
        'SELECT COALESCE(SUM(prompt_injection_flagged), 0) as inj_cnt FROM ai_messages'
      ).catch(() => ({ inj_cnt: 0 })),
    ]);

    const up = Number(feedbackAgg?.up_cnt || 0);
    const down = Number(feedbackAgg?.down_cnt || 0);
    const totalRequests = Number(usageAgg?.total_requests || 0);
    res.json({
      totalRequests,
      totalTokens: Number(usageAgg?.total_tokens || 0),
      estimatedCostUsd: Number(Number(usageAgg?.total_cost || 0).toFixed(4)),
      avgLatencyMs: Math.round(Number(usageAgg?.avg_latency || 0)),
      cacheHitRate: totalRequests > 0 ? Math.round((Number(usageAgg?.cache_hits || 0) / totalRequests) * 100) : 0,
      satisfactionRate: up + down > 0 ? Math.round((up / (up + down)) * 100) : null,
      thumbsUp: up,
      thumbsDown: down,
      avgTicketRating: Number(Number(ticketRating?.avg_rating || 0).toFixed(1)),
      ratedTickets: Number(ticketRating?.rated_cnt || 0),
      totalConversations: Number(convAgg?.total_convs || 0),
      aiResolvedCount: Number(convAgg?.ai_resolved || 0),
      humanEscalationsCount: Number(convAgg?.escalated_cnt || 0),
      unansweredCount: Number(convAgg?.unanswered_cnt || 0),
      unansweredQuestions,
      commonInquiries: topIntents,
      injectionBlockedCount: Number(secAgg?.inj_cnt || 0),
      errorCount: Number(usageAgg?.err_cnt || 0),
      modeBreakdown,
      topIntents,
    });
  }));

  router.get('/admin/ai/conversations', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const filter = String(req.query.filter || 'all').toLowerCase();
    const accountTypeFilter = String(req.query.accountType || 'all').toLowerCase();
    const lang = String(req.query.lang || 'all').toLowerCase();
    const rows = (await db.all(
      `SELECT ac.*, u.name as customer_name, u.email as customer_email, u.role as user_role,
              s.name as store_name,
              CASE WHEN ac.mode = 'seller' OR u.role = 'seller' THEN 'seller'
                   WHEN ac.user_id IS NOT NULL THEN 'customer'
                   ELSE 'guest' END as account_type,
              (SELECT COUNT(*) FROM ai_messages am WHERE am.conversation_id = ac.id) as message_count,
              (SELECT content FROM ai_messages am WHERE am.conversation_id = ac.id ORDER BY am.id DESC LIMIT 1) as last_message
       FROM ai_conversations ac
       LEFT JOIN users u ON u.id = ac.user_id
       LEFT JOIN stores s ON s.owner_user_id = u.id
       ORDER BY ac.id DESC LIMIT 160`
    )) as Array<Record<string, unknown>>;

    const filtered = rows.filter((c) => {
      const acct = String(c.account_type || 'guest').toLowerCase();
      if (accountTypeFilter !== 'all' && acct !== accountTypeFilter) return false;
      if (filter === 'customer' && acct !== 'customer' && acct !== 'guest') return false;
      if (filter === 'seller' && acct !== 'seller') return false;
      if (filter === 'unanswered' && Number(c.unanswered_flag) !== 1) return false;
      if (filter === 'escalated' && !c.escalated_ticket_id) return false;
      if (filter === 'paused' && Number(c.ai_paused) !== 1) return false;
      if (lang !== 'all' && String(c.detected_lang_style || c.language || '').toLowerCase() !== lang) return false;
      if (q) {
        const hay = `${c.id} ${c.title || ''} ${c.customer_name || ''} ${c.customer_email || ''} ${c.store_name || ''} ${acct} ${c.issue_category || ''} ${c.last_message || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    res.json({ conversations: filtered });
  }));

  router.get('/admin/ai/conversations/:id/messages', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const convId = parsePositiveIntId(req.params.id);
    if (!convId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const conv = await db.get(
      `SELECT ac.*, u.name as customer_name, u.email as customer_email, u.role as user_role,
              s.name as store_name,
              CASE WHEN ac.mode = 'seller' OR u.role = 'seller' THEN 'seller'
                   WHEN ac.user_id IS NOT NULL THEN 'customer'
                   ELSE 'guest' END as account_type
       FROM ai_conversations ac
       LEFT JOIN users u ON u.id = ac.user_id
       LEFT JOIN stores s ON s.owner_user_id = u.id
       WHERE ac.id = ?`,
      convId
    );
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    const messages = await db.all<Record<string, unknown>>(
      'SELECT * FROM ai_messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 200',
      convId
    );
    res.json({ conversation: conv, messages: messages.map(normalizeMessageRow) });
  }));

  router.post('/admin/ai/conversations/:id/reply', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const convId = parsePositiveIntId(req.params.id);
    const content = String(req.body?.content || '').trim().slice(0, 1500);
    if (!convId || !content) {
      res.status(400).json({ error: 'Valid conversation ID and reply message are required.' });
      return;
    }
    const conv = await db.get<{ id: number; user_id: number | null; mode: string; escalated_ticket_id: number | null }>(
      'SELECT id, user_id, mode, escalated_ticket_id FROM ai_conversations WHERE id = ?',
      convId
    );
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    const ins = await db.run(
      `INSERT INTO ai_messages (conversation_id, sender_role, content, intent, model_used, input_mode, confidence)
       VALUES (?, 'admin', ?, 'human_agent_reply', ?, 'text', 'high')`,
      convId,
      content,
      `agent:${req.user!.name}`
    );
    await db.run(
      "UPDATE ai_conversations SET ai_paused = 1, assigned_agent_id = ?, unanswered_flag = 0, status = 'in_progress', updated_at = datetime('now') WHERE id = ?",
      req.user!.id,
      convId
    );
    if (conv.escalated_ticket_id) {
      await db.run(
        "UPDATE support_tickets SET admin_reply = ?, replied_by = ?, status = 'in_progress', updated_at = datetime('now') WHERE id = ?",
        content,
        req.user!.name,
        conv.escalated_ticket_id
      );
    }
    if (conv.user_id) {
      await db.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
        conv.user_id,
        conv.mode === 'seller' ? 'seller' : 'customer',
        'Support Agent Replied',
        `${req.user!.name}: ${content.slice(0, 120)}`
      );
    }
    const savedMsg = {
      id: Number(ins.lastInsertRowid),
      conversation_id: convId,
      sender_role: 'admin',
      content,
      intent: 'human_agent_reply',
      model_used: `agent:${req.user!.name}`,
      created_at: new Date().toISOString(),
    };
    broadcastAiMessage({
      conversationId: convId,
      customerId: conv.user_id,
      aiPaused: true,
      message: savedMsg,
    });
    await logActivity(req.user!.id, req.user!.name, 'admin', 'AI_AGENT_REPLY', 'ai_conversation', String(convId), content.slice(0, 120));
    res.status(201).json({ ok: true, message: savedMsg });
  }));

  router.patch('/admin/ai/conversations/:id/pause', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const convId = parsePositiveIntId(req.params.id);
    if (!convId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const aiPaused = Boolean(req.body?.aiPaused);
    await db.run(
      "UPDATE ai_conversations SET ai_paused = ?, assigned_agent_id = ?, updated_at = datetime('now') WHERE id = ?",
      aiPaused ? 1 : 0,
      aiPaused ? req.user!.id : null,
      convId
    );
    await db.run(
      "UPDATE support_tickets SET ai_paused = ?, updated_at = datetime('now') WHERE conversation_id = ?",
      aiPaused ? 1 : 0,
      convId
    );
    await logActivity(req.user!.id, req.user!.name, 'admin', aiPaused ? 'AI_CONVERSATION_PAUSED' : 'AI_CONVERSATION_RESUMED', 'ai_conversation', String(convId), '');
    res.json({ ok: true, conversationId: convId, aiPaused });
  }));

  router.post('/admin/ai/run-module', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const moduleName = String(req.body?.moduleName || 'marketplace_overview').trim();
    const customPrompt = String(req.body?.customPrompt || '').trim();
    const result = await runAdminAiModule({
      moduleName,
      customPrompt,
      adminUserId: req.user!.id,
    });
    res.json(result);
  }));

  router.post('/admin/ai/knowledge-base', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const { category = 'Policy', language = 'en', title, keywords = '', content } = req.body as Record<string, unknown>;
    if (!String(title || '').trim() || !String(content || '').trim()) {
      res.status(400).json({ error: 'Knowledge article title and content are required.' });
      return;
    }
    const lang: AiLanguage = language === 'bn' ? 'bn' : 'en';
    const r = await db.run(
      'INSERT INTO ai_knowledge_base (category, language, title, keywords, content, is_active) VALUES (?, ?, ?, ?, ?, 1)',
      String(category).trim(),
      lang,
      String(title).trim(),
      String(keywords).trim(),
      String(content).trim()
    );
    const article = await db.get('SELECT * FROM ai_knowledge_base WHERE id = ?', Number(r.lastInsertRowid));
    invalidateAiReadCache();
    await db.run('DELETE FROM ai_response_cache').catch(() => {});
    await logActivity(req.user!.id, req.user!.name, 'admin', 'AI_KB_CREATED', 'ai_knowledge_base', String(r.lastInsertRowid), String(title).trim());
    res.status(201).json({ article });
  }));

  router.put('/admin/ai/knowledge-base/:id', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid article ID.' });
      return;
    }
    const existing = await db.get<Record<string, unknown>>('SELECT * FROM ai_knowledge_base WHERE id = ?', id);
    if (!existing) {
      res.status(404).json({ error: 'Knowledge base article not found.' });
      return;
    }
    const title = req.body?.title !== undefined ? String(req.body.title).trim() : String(existing.title);
    const content = req.body?.content !== undefined ? String(req.body.content).trim() : String(existing.content);
    const category = req.body?.category !== undefined ? String(req.body.category).trim() : String(existing.category);
    const keywords = req.body?.keywords !== undefined ? String(req.body.keywords).trim() : String(existing.keywords);
    const lang: AiLanguage = req.body?.language === 'bn' ? 'bn' : req.body?.language === 'en' ? 'en' : (existing.language === 'bn' ? 'bn' : 'en');
    const isActive = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : Number(existing.is_active);
    if (!title || !content) {
      res.status(400).json({ error: 'Title and content cannot be empty.' });
      return;
    }
    await db.run(
      "UPDATE ai_knowledge_base SET category = ?, language = ?, title = ?, keywords = ?, content = ?, is_active = ?, updated_at = datetime('now') WHERE id = ?",
      category,
      lang,
      title,
      keywords,
      content,
      isActive,
      id
    );
    invalidateAiReadCache();
    await db.run('DELETE FROM ai_response_cache').catch(() => {});
    await logActivity(req.user!.id, req.user!.name, 'admin', 'AI_KB_UPDATED', 'ai_knowledge_base', String(id), title);
    res.json({ ok: true, article: await db.get('SELECT * FROM ai_knowledge_base WHERE id = ?', id) });
  }));

  router.delete('/admin/ai/knowledge-base/:id', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid article ID.' });
      return;
    }
    await db.run('DELETE FROM ai_knowledge_base WHERE id = ?', id);
    invalidateAiReadCache();
    await db.run('DELETE FROM ai_response_cache').catch(() => {});
    await logActivity(req.user!.id, req.user!.name, 'admin', 'AI_KB_DELETED', 'ai_knowledge_base', String(id), '');
    res.json({ ok: true });
  }));

  // Human Support Agents CRUD
  router.get('/admin/ai/agents', requireAdminPermission('ai_pro'), asyncHandler(async (_req, res) => {
    const agents = await db.all(
      `SELECT sa.*,
              (SELECT COUNT(*) FROM support_tickets st WHERE st.assigned_agent_id = sa.id AND st.status IN ('open', 'in_progress')) as active_tickets
       FROM support_agents sa
       ORDER BY sa.id ASC`
    );
    res.json({ agents });
  }));

  router.post('/admin/ai/agents', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const displayName = String(req.body?.displayName || '').trim().slice(0, 100);
    const email = String(req.body?.email || '').trim().slice(0, 160);
    const specialty = String(req.body?.specialty || 'General Support').trim().slice(0, 80);
    const statusRaw = String(req.body?.availabilityStatus || 'online');
    const availabilityStatus = ['online', 'busy', 'offline'].includes(statusRaw) ? statusRaw : 'online';
    const maxConcurrent = Math.max(1, Math.min(50, Math.round(Number(req.body?.maxConcurrentChats || 5))));
    if (!displayName) {
      res.status(400).json({ error: 'Agent display name is required.' });
      return;
    }
    const r = await db.run(
      'INSERT INTO support_agents (display_name, email, specialty, availability_status, is_active, max_concurrent_chats) VALUES (?, ?, ?, ?, 1, ?)',
      displayName,
      email,
      specialty,
      availabilityStatus,
      maxConcurrent
    );
    await logActivity(req.user!.id, req.user!.name, 'admin', 'SUPPORT_AGENT_CREATED', 'support_agent', String(r.lastInsertRowid), displayName);
    res.status(201).json({ agent: await db.get('SELECT * FROM support_agents WHERE id = ?', Number(r.lastInsertRowid)) });
  }));

  router.patch('/admin/ai/agents/:id', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid agent ID.' });
      return;
    }
    const existing = await db.get<Record<string, unknown>>('SELECT * FROM support_agents WHERE id = ?', id);
    if (!existing) {
      res.status(404).json({ error: 'Support agent not found.' });
      return;
    }
    const displayName = req.body?.displayName !== undefined ? String(req.body.displayName).trim().slice(0, 100) : String(existing.display_name);
    const specialty = req.body?.specialty !== undefined ? String(req.body.specialty).trim().slice(0, 80) : String(existing.specialty);
    const statusRaw = req.body?.availabilityStatus !== undefined ? String(req.body.availabilityStatus) : String(existing.availability_status);
    const availabilityStatus = ['online', 'busy', 'offline'].includes(statusRaw) ? statusRaw : 'offline';
    const isActive = req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : Number(existing.is_active);
    await db.run(
      "UPDATE support_agents SET display_name = ?, specialty = ?, availability_status = ?, is_active = ?, updated_at = datetime('now') WHERE id = ?",
      displayName,
      specialty,
      availabilityStatus,
      isActive,
      id
    );
    await logActivity(req.user!.id, req.user!.name, 'admin', 'SUPPORT_AGENT_UPDATED', 'support_agent', String(id), `${displayName} (${availabilityStatus})`);
    res.json({ agent: await db.get('SELECT * FROM support_agents WHERE id = ?', id) });
  }));

  router.delete('/admin/ai/agents/:id', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const id = parsePositiveIntId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid agent ID.' });
      return;
    }
    await db.run('DELETE FROM support_agents WHERE id = ?', id);
    await logActivity(req.user!.id, req.user!.name, 'admin', 'SUPPORT_AGENT_DELETED', 'support_agent', String(id), '');
    res.json({ ok: true });
  }));

  router.patch('/admin/ai/tickets/:id/assign', requireAdminPermission('ai_pro'), asyncHandler(async (req, res) => {
    const ticketId = parsePositiveIntId(req.params.id);
    if (!ticketId) {
      res.status(400).json({ error: 'Invalid ticket ID.' });
      return;
    }
    const agentId = req.body?.agentId ? parsePositiveIntId(req.body.agentId) : null;
    const priorityRaw = req.body?.priority ? String(req.body.priority).toLowerCase() : undefined;
    const priority = priorityRaw && ['low', 'normal', 'medium', 'high', 'urgent'].includes(priorityRaw) ? priorityRaw : undefined;
    const statusRaw = req.body?.status ? String(req.body.status).toLowerCase() : undefined;
    const status = statusRaw && ['open', 'in_progress', 'resolved', 'closed'].includes(statusRaw) ? statusRaw : undefined;

    const existing = await db.get<Record<string, unknown>>('SELECT * FROM support_tickets WHERE id = ?', ticketId);
    if (!existing) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    let agentName = String(existing.assigned_admin_name || '');
    if (agentId) {
      const ag = await db.get<{ display_name: string }>('SELECT display_name FROM support_agents WHERE id = ?', agentId);
      if (ag) agentName = ag.display_name;
    }
    await db.run(
      "UPDATE support_tickets SET assigned_agent_id = ?, assigned_admin_name = ?, priority = COALESCE(?, priority), status = COALESCE(?, status), updated_at = datetime('now') WHERE id = ?",
      agentId,
      agentName,
      priority ?? null,
      status ?? null,
      ticketId
    );
    await logActivity(req.user!.id, req.user!.name, 'admin', 'TICKET_ASSIGNED', 'support_ticket', String(ticketId), `${agentName || 'Unassigned'} · ${priority || existing.priority}`);
    res.json({ ok: true, ticket: await db.get('SELECT * FROM support_tickets WHERE id = ?', ticketId) });
  }));

  router.get('/admin/ai/security-logs', requireAdminPermission('ai_pro'), asyncHandler(async (_req, res) => {
    const [activityLogs, settingsHistory, errorLogs, injectionAttempts] = await Promise.all([
      db.all(
        "SELECT * FROM activity_logs WHERE action LIKE 'AI_%' OR action LIKE 'SUPPORT_%' OR action LIKE 'TICKET_%' ORDER BY id DESC LIMIT 40"
      ).catch(() => []),
      db.all(
        "SELECT id, actor_name, summary, created_at FROM settings_history WHERE summary LIKE 'AI %' OR snapshot_json LIKE '%ai_%' ORDER BY id DESC LIMIT 25"
      ).catch(() => []),
      db.all(
        "SELECT id, channel, intent, model_used, error_message, latency_ms, created_at FROM ai_usage_logs WHERE status = 'error' OR error_message != '' ORDER BY id DESC LIMIT 30"
      ).catch(() => []),
      db.all(
        'SELECT id, conversation_id, content, created_at FROM ai_messages WHERE prompt_injection_flagged = 1 ORDER BY id DESC LIMIT 20'
      ).catch(() => []),
    ]);
    res.json({ activityLogs, settingsHistory, errorLogs, injectionAttempts });
  }));

  // Admin reviews & approves AI Order Requests -> safely converts into real order
  router.post('/admin/ai/order-requests/:id/decision', requireAdminPermission('orders'), asyncHandler(async (req, res) => {
    const reqId = parsePositiveIntId(req.params.id);
    const action = req.body?.action === 'reject' ? 'reject' : 'approve';
    const adminNote = String(req.body?.adminNote || '').trim().slice(0, 300);
    if (!reqId) {
      res.status(400).json({ error: 'Invalid AI order request ID.' });
      return;
    }

    const existing = await db.get<Record<string, unknown>>('SELECT * FROM ai_order_requests WHERE id = ?', reqId);
    if (!existing) {
      res.status(404).json({ error: 'AI order request not found.' });
      return;
    }
    if (existing.status !== 'pending_admin_approval') {
      res.status(409).json({ error: `AI order request is already ${existing.status}.` });
      return;
    }

    if (action === 'reject') {
      await db.run(
        "UPDATE ai_order_requests SET status = 'rejected', reviewed_by = ?, admin_note = ?, reviewed_at = datetime('now') WHERE id = ?",
        req.user!.name,
        adminNote,
        reqId
      );
      if (existing.customer_id) {
        await db.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
          existing.customer_id,
          'customer',
          'AI Order Draft Declined',
          `Your chat order request #${reqId} could not be approved.${adminNote ? ` Note: ${adminNote}` : ''}`
        );
      }
      await logActivity(req.user!.id, req.user!.name, 'admin', 'AI_ORDER_REJECTED', 'ai_order_request', String(reqId), adminNote);
      res.json({ ok: true, status: 'rejected' });
      return;
    }

    const liveSettings = await getAllSettingsMap();
    const commissionRate = Number(liveSettings.platform_commission_rate ?? 0.1);
    let convertedOrderNumber = '';
    let convertedOrderId = 0;

    await db.transaction(async (tx) => {
      const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const prod = (await tx.get(`SELECT * FROM products WHERE id = ?${lockClause}`, existing.product_id)) as
        | { id: number; store_id: number; name: string; stock_qty: number }
        | undefined;
      if (!prod || prod.stock_qty < Number(existing.quantity || 1)) {
        throw new Error('Insufficient stock to convert this AI order request.');
      }
      const qty = Number(existing.quantity || 1);
      const dec = await tx.run(
        "UPDATE products SET stock_qty = stock_qty - ?, updated_at = datetime('now') WHERE id = ? AND stock_qty >= ?",
        qty,
        prod.id,
        qty
      );
      if (dec.changes !== 1) {
        throw new Error('Stock changed before approval; unable to reserve inventory.');
      }

      const subtotal = Number(existing.unit_price || 0) * qty;
      const deliveryCharge = Number(existing.delivery_charge || 0);
      const totalAmount = subtotal + deliveryCharge;
      const nowStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      convertedOrderNumber = `NXR-${nowStr}-${crypto.randomInt(1000, 9999)}`;
      const isCod = existing.payment_method === 'cod';

      const ordRes = await tx.run(
        `INSERT INTO orders (
           order_number, customer_id, customer_name, phone, division, district, upazila, full_address,
           delivery_instructions, payment_method, bkash_tx_id, bkash_sender_number,
           payment_status, order_status, subtotal, delivery_charge, discount_amount, coupon_code,
           additional_fee, total_amount, courier_name, cod_status, ai_order_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'confirmed', ?, ?, 0, '', 0, ?, '', ?, ?)`,
        convertedOrderNumber,
        existing.customer_id ?? null,
        existing.customer_name,
        existing.customer_phone,
        existing.division,
        existing.district,
        existing.upazila,
        existing.full_address,
        `Converted from NEXORA AI PRO Request #${reqId}`,
        existing.payment_method,
        existing.bkash_tx_id || '',
        existing.bkash_sender_number || '',
        subtotal,
        deliveryCharge,
        totalAmount,
        isCod ? 'pending' : 'none',
        reqId
      );
      convertedOrderId = Number(ordRes.lastInsertRowid);

      const commAmount = Math.round(subtotal * commissionRate);
      const sellerEarning = Math.max(0, subtotal - commAmount);
      await tx.run(
        `INSERT INTO order_items (
           order_id, product_id, store_id, product_name, variant_label, quantity,
           unit_price, line_total, commission_rate, commission_amount, seller_earning
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        convertedOrderId,
        prod.id,
        prod.store_id,
        prod.name,
        existing.variant_label || 'Standard',
        qty,
        Number(existing.unit_price || 0),
        subtotal,
        commissionRate,
        commAmount,
        sellerEarning
      );

      if (!isCod && existing.bkash_tx_id) {
        await tx.run(
          `INSERT INTO payment_submissions (
             order_id, order_number, user_id, payment_method, expected_amount, submitted_amount, received_amount,
             sender_number, trx_id, trx_id_norm, note, status
           ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'pending')`,
          convertedOrderId,
          convertedOrderNumber,
          existing.customer_id ?? null,
          String(existing.payment_method || 'bkash'),
          totalAmount,
          totalAmount,
          existing.bkash_sender_number || '',
          existing.bkash_tx_id,
          String(existing.bkash_tx_id).toUpperCase().replace(/\s+/g, ''),
          `Submitted via NEXORA AI PRO Order #${reqId}`
        );
      }

      await recordPaymentAuditLog(tx, {
        orderId: convertedOrderId,
        orderNumber: convertedOrderNumber,
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: 'admin',
        action: 'AI_ORDER_APPROVED_AND_CONVERTED',
        previousStatus: 'pending_admin_approval',
        newStatus: 'confirmed',
        amount: totalAmount,
        details: adminNote || `Approved AI Order Request #${reqId}`,
      });

      await evaluateOrderFraud(tx, {
        orderId: convertedOrderId,
        userId: existing.customer_id ? Number(existing.customer_id) : null,
        phone: String(existing.customer_phone || ''),
        paymentMethod: String(existing.payment_method || 'cod'),
        paymentType: isCod ? 'cod' : 'manual',
        senderNumber: String(existing.bkash_sender_number || ''),
        totalAmount,
      });

      await tx.run(
        `UPDATE ai_order_requests
         SET status = 'converted',
             reviewed_by = ?,
             admin_note = ?,
             converted_order_id = ?,
             converted_order_number = ?,
             reviewed_at = datetime('now')
         WHERE id = ?`,
        req.user!.name,
        adminNote,
        convertedOrderId,
        convertedOrderNumber,
        reqId
      );

      if (existing.customer_id) {
        await tx.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
          existing.customer_id,
          'customer',
          `AI Order Confirmed (${convertedOrderNumber})`,
          `Your NEXORA AI PRO order request was approved and converted into Order ${convertedOrderNumber}.`
        );
      }
    });

    await logActivity(req.user!.id, req.user!.name, 'admin', 'AI_ORDER_CONVERTED', 'order', convertedOrderNumber, `From AI Draft #${reqId}`);
    const updatedProd = await db.get<Record<string, unknown>>(
      `SELECT p.*, c.name as category_name, c.slug as category_slug, s.name as store_name, s.slug as store_slug
       FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN stores s ON s.id = p.store_id
       WHERE p.id = ?`,
      Number(existing.product_id)
    );
    if (updatedProd) {
      broadcastProductEvent('product:updated', { product: updatedProd }, { status: String(updatedProd.status) });
    }
    broadcastOrderChange({
      orderId: convertedOrderId,
      orderNumber: convertedOrderNumber,
      orderStatus: 'confirmed',
      paymentStatus: 'pending',
      customerId: existing.customer_id ? Number(existing.customer_id) : null,
      storeIds: await getOrderStoreIds(convertedOrderId),
    });

    res.json({ ok: true, status: 'converted', orderId: convertedOrderId, orderNumber: convertedOrderNumber });
  }));
}
