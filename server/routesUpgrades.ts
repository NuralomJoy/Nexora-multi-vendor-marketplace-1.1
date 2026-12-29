import crypto from 'crypto';
import express from 'express';
import multer from 'multer';
import { db } from './db.ts';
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
  buildOrderReceiptData,
  generateTicketCode,
  normalizeTicketCategory,
  normalizeTicketPriority,
  recalculateSellerRank,
  SELLER_RANK_TIERS,
} from './marketplaceUpgrades.ts';
import { processSellerAiMessage } from './nexoraAi.ts';
import {
  sanitizeReceiptFilename,
  saveUploadedFile,
  StorageNotConfiguredError,
  validateImageDimensionsLimit,
  validateImageMagicBytes,
} from './storage.ts';

class UpgradeHttpError extends Error {
  public readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface UpgradeRouteDeps {
  asyncHandler: (
    fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>
  ) => express.RequestHandler;
  parsePositiveIntId: (raw: unknown) => number | null;
  orderLimiter: express.RequestHandler;
  aiAssistantLimiter: express.RequestHandler;
}

const privateImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 4 * 1024 * 1024,
    files: 1,
  },
});

function normalizeBdPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('8801') && digits.length === 13) return digits.slice(2);
  if (digits.startsWith('1') && digits.length === 10) return `0${digits}`;
  return digits;
}

function resolvePrivateSubject(req: express.Request, res?: express.Response): string {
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

async function signPrivatePreviewToken(fileName: string, sub: string): Promise<string> {
  const secret = await getSessionSecret();
  const payload = { fileName, sub, exp: Date.now() + 2 * 60 * 60 * 1000 };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

async function extractAndSavePrivateScreenshot(
  req: express.Request,
  res: express.Response,
  prefix: string
): Promise<{ url: string; previewUrl: string; fileName: string }> {
  let buffer: Buffer | null = null;
  if (req.file?.buffer) {
    buffer = req.file.buffer;
  } else if (typeof req.body?.dataUrl === 'string') {
    const match = req.body.dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|avif);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      throw new UpgradeHttpError(400, 'Invalid image format. Upload a PNG, JPG, WebP, or AVIF screenshot.');
    }
    buffer = Buffer.from(match[2], 'base64');
  }
  if (!buffer || buffer.byteLength === 0) {
    throw new UpgradeHttpError(400, 'Screenshot image file is required.');
  }
  if (buffer.byteLength > 4 * 1024 * 1024) {
    throw new UpgradeHttpError(400, 'Screenshot image must be under 4 MB.');
  }
  const detected = validateImageMagicBytes(buffer, { allowIco: false });
  if (!detected || detected.ext === 'ico') {
    throw new UpgradeHttpError(400, 'Uploaded file does not match a valid PNG, JPG, WebP, or AVIF image.');
  }
  const dimCheck = validateImageDimensionsLimit(buffer, detected.ext);
  if (!dimCheck.ok) {
    throw new UpgradeHttpError(400, dimCheck.error || 'Image dimensions exceed limits.');
  }

  const fileName = `${prefix}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${detected.ext}`;
  const sub = resolvePrivateSubject(req, res);
  const url = await saveUploadedFile({
    folder: 'receipts',
    fileName,
    buffer,
    mimeType: detected.mime,
  });
  const previewToken = await signPrivatePreviewToken(fileName, sub);
  return {
    url,
    previewUrl: `${url}?previewToken=${encodeURIComponent(previewToken)}`,
    fileName,
  };
}

function sanitizePrivateAttachmentRef(rawUrl: unknown): string {
  const clean = String(rawUrl || '').trim().split('?')[0];
  if (!clean) return '';
  if (!clean.startsWith('/api/payments/receipts/')) {
    throw new UpgradeHttpError(400, 'Invalid attachment reference URL.');
  }
  const fname = clean.slice('/api/payments/receipts/'.length);
  const safe = sanitizeReceiptFilename(fname);
  if (!safe) {
    throw new UpgradeHttpError(400, 'Invalid attachment filename.');
  }
  return `/api/payments/receipts/${safe}`;
}

export function registerUpgradeRoutes(router: express.Router, deps: UpgradeRouteDeps): void {
  const { asyncHandler, parsePositiveIntId, orderLimiter, aiAssistantLimiter } = deps;

  const parseMultipartField = (fieldName: string): express.RequestHandler => (req, res, next) => {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (contentType.includes('multipart/form-data')) {
      privateImageUpload.single(fieldName)(req, res, (err) => {
        if (err) {
          const msg = err instanceof Error ? err.message : 'File upload failed.';
          res.status(400).json({ error: msg.includes('File too large') ? 'Image must be under 4 MB.' : msg });
          return;
        }
        next();
      });
      return;
    }
    next();
  };

  // ==================== 1. SUPPORT TICKETS v2 (CUSTOMER, SELLER & ADMIN THREADS) ====================
  router.post(
    '/support/upload-attachment',
    orderLimiter,
    parseMultipartField('attachment'),
    asyncHandler(async (req, res) => {
      try {
        const saved = await extractAndSavePrivateScreenshot(req, res, 'ticket');
        res.status(201).json(saved);
      } catch (err) {
        if (err instanceof StorageNotConfiguredError || err instanceof UpgradeHttpError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        throw err;
      }
    })
  );

  router.get(
    '/support/tickets/:id/messages',
    requireAuth,
    asyncHandler(async (req, res) => {
      const ticketId = parsePositiveIntId(req.params.id);
      if (!ticketId) {
        res.status(400).json({ error: 'Invalid ticket ID.' });
        return;
      }
      const ticket = (await db.get('SELECT * FROM support_tickets WHERE id = ?', ticketId)) as
        | Record<string, unknown>
        | undefined;
      if (!ticket) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }
      const isAdmin = req.user!.role === 'admin' && hasAdminPermission(req.user, 'support');
      const isOwner =
        Number(ticket.user_id || 0) === req.user!.id ||
        (Boolean(ticket.customer_email) &&
          String(ticket.customer_email).toLowerCase() === req.user!.email.toLowerCase());
      if (!isAdmin && !isOwner) {
        res.status(403).json({ error: 'You do not have permission to view this ticket thread.' });
        return;
      }

      const threadRows = (await db.all(
        'SELECT * FROM support_ticket_messages WHERE ticket_id = ? ORDER BY id ASC',
        ticketId
      )) as Array<Record<string, unknown>>;

      const messages = [...threadRows];
      if (messages.length === 0) {
        messages.push({
          id: 0,
          ticket_id: ticketId,
          sender_user_id: ticket.user_id ?? null,
          sender_name: String(ticket.customer_name || 'User'),
          sender_role: String(ticket.account_type || 'customer') === 'seller' ? 'seller' : 'customer',
          message: String(ticket.message || ''),
          attachment_url: String(ticket.attachment_url || ''),
          created_at: String(ticket.created_at || ''),
        });
        if (String(ticket.admin_reply || '').trim()) {
          messages.push({
            id: -1,
            ticket_id: ticketId,
            sender_user_id: ticket.assigned_admin_id ?? null,
            sender_name: String(ticket.replied_by || 'NEXORA Support'),
            sender_role: 'admin',
            message: String(ticket.admin_reply),
            attachment_url: '',
            created_at: String(ticket.updated_at || ticket.created_at || ''),
          });
        }
      }

      res.json({ ticket, messages });
    })
  );

  router.post(
    '/support/tickets/:id/reply',
    requireAuth,
    orderLimiter,
    asyncHandler(async (req, res) => {
      const ticketId = parsePositiveIntId(req.params.id);
      if (!ticketId) {
        res.status(400).json({ error: 'Invalid ticket ID.' });
        return;
      }
      const { message, attachmentUrl, status, priority } = (req.body || {}) as {
        message?: string;
        attachmentUrl?: string;
        status?: string;
        priority?: string;
      };
      const cleanMessage = String(message || '').trim().slice(0, 4000);
      if (!cleanMessage && !status) {
        res.status(400).json({ error: 'Reply message or status update is required.' });
        return;
      }

      let cleanAttachment = '';
      try {
        cleanAttachment = sanitizePrivateAttachmentRef(attachmentUrl);
      } catch (err) {
        res.status(err instanceof UpgradeHttpError ? err.statusCode : 400).json({
          error: err instanceof Error ? err.message : 'Invalid attachment URL.',
        });
        return;
      }

      const ticket = (await db.get('SELECT * FROM support_tickets WHERE id = ?', ticketId)) as
        | Record<string, unknown>
        | undefined;
      if (!ticket) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }

      const isAdmin = req.user!.role === 'admin' && hasAdminPermission(req.user, 'support');
      const isOwner =
        Number(ticket.user_id || 0) === req.user!.id ||
        (Boolean(ticket.customer_email) &&
          String(ticket.customer_email).toLowerCase() === req.user!.email.toLowerCase());
      if (!isAdmin && !isOwner) {
        res.status(403).json({ error: 'You do not have permission to reply to this support ticket.' });
        return;
      }
      if (!isAdmin && String(ticket.status) === 'closed') {
        res.status(409).json({ error: 'This ticket is closed. Please open a new ticket if you need further assistance.' });
        return;
      }

      const allowedStatuses = ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'];
      if (status !== undefined && (!isAdmin || !allowedStatuses.includes(status))) {
        res.status(400).json({ error: 'Invalid ticket status update.' });
        return;
      }

      const senderRole = isAdmin ? 'admin' : req.user!.role === 'seller' ? 'seller' : 'customer';
      const ticketCode = String(ticket.ticket_code || '') || generateTicketCode(ticketId);

      // Ensure legacy ticket opening message exists in thread before inserting first reply
      const existingMsgCountRow = await db.get<{ c: number }>(
        'SELECT COUNT(*) as c FROM support_ticket_messages WHERE ticket_id = ?',
        ticketId
      );
      if (Number(existingMsgCountRow?.c || 0) === 0) {
        await db.run(
          `INSERT INTO support_ticket_messages (ticket_id, sender_user_id, sender_name, sender_role, message, attachment_url, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ticketId,
          ticket.user_id ?? null,
          String(ticket.customer_name || 'User'),
          String(ticket.account_type || 'customer') === 'seller' ? 'seller' : 'customer',
          String(ticket.message || ''),
          String(ticket.attachment_url || ''),
          String(ticket.created_at || new Date().toISOString())
        );
      }

      if (cleanMessage) {
        await db.run(
          `INSERT INTO support_ticket_messages (ticket_id, sender_user_id, sender_name, sender_role, message, attachment_url)
           VALUES (?, ?, ?, ?, ?, ?)`,
          ticketId,
          req.user!.id,
          req.user!.name,
          senderRole,
          cleanMessage,
          cleanAttachment
        );
      }

      if (isAdmin) {
        const nextStatus =
          status || (String(ticket.status) === 'open' ? 'waiting_customer' : String(ticket.status || 'in_progress'));
        const nextPriority = priority ? normalizeTicketPriority(priority) : String(ticket.priority || 'medium');
        await db.run(
          `UPDATE support_tickets
           SET ticket_code = COALESCE(NULLIF(ticket_code, ''), ?),
               status = ?,
               priority = ?,
               admin_reply = COALESCE(NULLIF(?, ''), admin_reply),
               replied_by = ?,
               assigned_admin_id = COALESCE(assigned_admin_id, ?),
               assigned_admin_name = COALESCE(NULLIF(assigned_admin_name, ''), ?),
               updated_at = datetime('now')
           WHERE id = ?`,
          ticketCode,
          nextStatus,
          nextPriority,
          cleanMessage,
          req.user!.name,
          req.user!.id,
          req.user!.name,
          ticketId
        );
        if (ticket.user_id) {
          const targetRole = String(ticket.account_type || 'customer') === 'seller' ? 'seller' : 'customer';
          await db.run(
            'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
            Number(ticket.user_id),
            targetRole,
            `Support Reply (${ticketCode})`,
            cleanMessage
              ? `${req.user!.name} replied on "${String(ticket.subject || '').slice(0, 60)}": ${cleanMessage.slice(0, 120)}`
              : `Your support ticket ${ticketCode} status was updated to ${nextStatus.replace(/_/g, ' ')}.`
          );
        }
        await logActivity(req.user!.id, req.user!.name, 'admin', 'TICKET_REPLIED', 'support_ticket', String(ticketId), nextStatus);
      } else {
        const reopenedStatus = ['waiting_customer', 'resolved'].includes(String(ticket.status || '')) ? 'open' : String(ticket.status || 'open');
        await db.run(
          `UPDATE support_tickets
           SET ticket_code = COALESCE(NULLIF(ticket_code, ''), ?),
               status = ?,
               updated_at = datetime('now')
           WHERE id = ?`,
          ticketCode,
          reopenedStatus,
          ticketId
        );
        await db.run(
          'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
          'admin',
          `Ticket Reply (${ticketCode})`,
          `${req.user!.name} (${senderRole}) replied: ${cleanMessage.slice(0, 120)}`
        );
      }

      const [updatedTicket, messages] = await Promise.all([
        db.get('SELECT * FROM support_tickets WHERE id = ?', ticketId),
        db.all('SELECT * FROM support_ticket_messages WHERE ticket_id = ? ORDER BY id ASC', ticketId),
      ]);
      res.status(201).json({ ticket: updatedTicket, messages });
    })
  );

  router.get(
    '/admin/support/tickets',
    requireAdminPermission('support'),
    asyncHandler(async (req, res) => {
      const status = String(req.query.status || 'all').trim().toLowerCase();
      const accountType = String(req.query.accountType || 'all').trim().toLowerCase();
      const category = String(req.query.category || 'all').trim();
      const priority = String(req.query.priority || 'all').trim().toLowerCase();
      const q = String(req.query.q || '').trim().toLowerCase();

      const rows = (await db.all(
        `SELECT st.*,
                (SELECT COUNT(*) FROM support_ticket_messages stm WHERE stm.ticket_id = st.id) as message_count
         FROM support_tickets st
         ORDER BY st.updated_at DESC, st.id DESC`
      )) as Array<Record<string, unknown>>;

      const filtered = rows.filter((t) => {
        if (status !== 'all' && String(t.status || '').toLowerCase() !== status) return false;
        if (accountType !== 'all' && String(t.account_type || 'customer').toLowerCase() !== accountType) return false;
        if (category !== 'all' && String(t.category || '').toLowerCase() !== category.toLowerCase()) return false;
        if (priority !== 'all' && normalizeTicketPriority(t.priority) !== priority) return false;
        if (q) {
          const hay = `${t.id} ${t.ticket_code || ''} ${t.customer_name || ''} ${t.customer_email || ''} ${t.customer_phone || ''} ${t.subject || ''} ${t.category || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const stats = {
        total: rows.length,
        open: rows.filter((r) => String(r.status) === 'open').length,
        inProgress: rows.filter((r) => String(r.status) === 'in_progress').length,
        waitingCustomer: rows.filter((r) => String(r.status) === 'waiting_customer').length,
        resolved: rows.filter((r) => ['resolved', 'closed'].includes(String(r.status))).length,
        sellerTickets: rows.filter((r) => String(r.account_type || 'customer') === 'seller').length,
        customerTickets: rows.filter((r) => String(r.account_type || 'customer') !== 'seller').length,
      };
      res.json({ tickets: filtered, stats });
    })
  );

  // ==================== 2. PREMIUM MEMBERSHIP PLANS & APPROVAL SYSTEM ====================
  router.get(
    '/premium/plans',
    asyncHandler(async (req, res) => {
      const roleFilter = String(req.query.role || '').trim().toLowerCase();
      const plans = (await db.all(
        roleFilter === 'customer' || roleFilter === 'seller'
          ? 'SELECT * FROM premium_plans WHERE is_active = 1 AND target_role = ? ORDER BY sort_order ASC, id ASC'
          : 'SELECT * FROM premium_plans WHERE is_active = 1 ORDER BY target_role ASC, sort_order ASC, id ASC',
        ...(roleFilter === 'customer' || roleFilter === 'seller' ? [roleFilter] : [])
      )) as Array<Record<string, unknown>>;

      const paymentMethods = await db.all(
        "SELECT code, display_name, merchant_account, account_type, instructions FROM payment_methods WHERE is_enabled = 1 AND code IN ('bkash', 'nagad', 'rocket') ORDER BY sort_order ASC"
      );

      res.json({
        plans: plans.map((p) => ({
          ...p,
          benefits: (() => {
            try {
              const parsed = JSON.parse(String(p.benefits_json || '[]'));
              return Array.isArray(parsed) ? parsed : [];
            } catch {
              return [];
            }
          })(),
        })),
        paymentMethods,
      });
    })
  );

  router.get(
    '/premium/my',
    requireAuth,
    asyncHandler(async (req, res) => {
      const targetRole = req.user!.role === 'seller' ? 'seller' : 'customer';
      const [userRow, plans, requests, paymentMethods] = await Promise.all([
        db.get<{
          premium_status: string;
          premium_plan_id: number | null;
          premium_plan_name: string;
          premium_expires_at: string;
        }>(
          'SELECT premium_status, premium_plan_id, premium_plan_name, premium_expires_at FROM users WHERE id = ?',
          req.user!.id
        ),
        db.all(
          'SELECT * FROM premium_plans WHERE is_active = 1 AND target_role = ? ORDER BY sort_order ASC, id ASC',
          targetRole
        ),
        db.all(
          'SELECT * FROM premium_payment_requests WHERE user_id = ? ORDER BY id DESC',
          req.user!.id
        ),
        db.all(
          "SELECT code, display_name, merchant_account, account_type, instructions FROM payment_methods WHERE is_enabled = 1 AND code IN ('bkash', 'nagad', 'rocket') ORDER BY sort_order ASC"
        ),
      ]);

      let effectiveStatus = String(userRow?.premium_status || 'none');
      const expiresAt = String(userRow?.premium_expires_at || '');
      if (effectiveStatus === 'active' && expiresAt && new Date(expiresAt).getTime() < Date.now()) {
        effectiveStatus = 'expired';
        await db.run("UPDATE users SET premium_status = 'expired' WHERE id = ?", req.user!.id);
      }

      res.json({
        membership: {
          status: effectiveStatus,
          planId: userRow?.premium_plan_id ?? null,
          planName: userRow?.premium_plan_name || '',
          expiresAt,
        },
        plans: (plans as Array<Record<string, unknown>>).map((p) => ({
          ...p,
          benefits: (() => {
            try {
              const parsed = JSON.parse(String(p.benefits_json || '[]'));
              return Array.isArray(parsed) ? parsed : [];
            } catch {
              return [];
            }
          })(),
        })),
        requests,
        paymentMethods,
      });
    })
  );

  router.post(
    '/premium/upload-screenshot',
    requireAuth,
    orderLimiter,
    parseMultipartField('screenshot'),
    asyncHandler(async (req, res) => {
      try {
        const saved = await extractAndSavePrivateScreenshot(req, res, 'premium');
        res.status(201).json(saved);
      } catch (err) {
        if (err instanceof StorageNotConfiguredError || err instanceof UpgradeHttpError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        throw err;
      }
    })
  );

  router.post(
    '/premium/requests',
    requireAuth,
    orderLimiter,
    asyncHandler(async (req, res) => {
      if (!['customer', 'seller'].includes(req.user!.role)) {
        res.status(403).json({ error: 'Only customer or seller accounts can subscribe to premium membership plans.' });
        return;
      }
      const { planId, paymentMethod, senderNumber, trxId, screenshotUrl = '', note = '' } = (req.body || {}) as {
        planId?: number;
        paymentMethod?: string;
        senderNumber?: string;
        trxId?: string;
        screenshotUrl?: string;
        note?: string;
      };
      const parsedPlanId = parsePositiveIntId(planId);
      const cleanMethod = String(paymentMethod || '').trim().toLowerCase();
      if (!parsedPlanId) {
        res.status(400).json({ error: 'Please select a valid premium membership plan.' });
        return;
      }
      if (!['bkash', 'nagad', 'rocket'].includes(cleanMethod)) {
        res.status(400).json({ error: 'Premium payments currently accept bKash, Nagad, or Rocket.' });
        return;
      }
      const cleanSender = normalizeBdPhone(String(senderNumber || ''));
      if (!/^01[3-9]\d{8}$/.test(cleanSender)) {
        res.status(400).json({ error: 'Please enter a valid 11-digit Bangladesh mobile payment number.' });
        return;
      }
      const cleanTrxId = String(trxId || '').trim().toUpperCase().replace(/\s+/g, '');
      if (cleanTrxId.length < 4 || cleanTrxId.length > 64 || !/^[A-Z0-9._-]+$/i.test(cleanTrxId)) {
        res.status(400).json({ error: 'Valid Transaction ID (4-64 alphanumeric characters) is required.' });
        return;
      }

      let cleanScreenshot = '';
      try {
        cleanScreenshot = sanitizePrivateAttachmentRef(screenshotUrl);
      } catch (err) {
        res.status(err instanceof UpgradeHttpError ? err.statusCode : 400).json({
          error: err instanceof Error ? err.message : 'Invalid screenshot URL.',
        });
        return;
      }

      const plan = await db.get<{
        id: number;
        target_role: string;
        name: string;
        price_bdt: number;
        duration_days: number;
        is_active: number;
      }>('SELECT * FROM premium_plans WHERE id = ? AND is_active = 1', parsedPlanId);
      if (!plan || plan.target_role !== req.user!.role) {
        res.status(404).json({ error: 'Selected premium plan is unavailable for your account role.' });
        return;
      }

      const existingPending = await db.get<{ id: number; request_code: string }>(
        "SELECT id, request_code FROM premium_payment_requests WHERE user_id = ? AND plan_id = ? AND status = 'pending' LIMIT 1",
        req.user!.id,
        parsedPlanId
      );
      if (existingPending) {
        res.status(409).json({
          error: `You already have a pending request (${existingPending.request_code}) for this plan awaiting admin approval.`,
        });
        return;
      }

      const dupTrx = await db.get<{ id: number }>(
        "SELECT id FROM premium_payment_requests WHERE payment_method = ? AND trx_id_norm = ? AND status IN ('pending', 'approved') LIMIT 1",
        cleanMethod,
        cleanTrxId
      );
      const dupOrderTrx = await db.get<{ id: number }>(
        "SELECT id FROM payment_submissions WHERE payment_method = ? AND trx_id_norm = ? AND status IN ('pending', 'under_review', 'verified', 'refund_pending') LIMIT 1",
        cleanMethod,
        cleanTrxId
      );
      if (dupTrx || dupOrderTrx) {
        res.status(409).json({ error: 'This Transaction ID has already been submitted. Please use a unique TrxID.' });
        return;
      }

      const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const requestCode = `NX-PRM-${datePart}-${crypto.randomInt(1000, 9999)}`;
      const cleanNote = String(note || '').trim().slice(0, 400);

      // Strictly create as PENDING — NEVER activate premium before admin approval
      const ins = await db.run(
        `INSERT INTO premium_payment_requests (
           request_code, user_id, user_role, plan_id, plan_name, amount_bdt,
           payment_method, sender_number, trx_id, trx_id_norm, screenshot_url, note, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
        requestCode,
        req.user!.id,
        req.user!.role,
        plan.id,
        plan.name,
        plan.price_bdt,
        cleanMethod,
        cleanSender,
        cleanTrxId,
        cleanTrxId,
        cleanScreenshot,
        cleanNote
      );

      await db.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
        'admin',
        `New Premium Request (${requestCode})`,
        `${req.user!.name} (${req.user!.role}) submitted ৳${plan.price_bdt.toLocaleString()} via ${cleanMethod.toUpperCase()} (TrxID: ${cleanTrxId}) for ${plan.name}.`
      );
      await logActivity(
        req.user!.id,
        req.user!.name,
        req.user!.role,
        'PREMIUM_REQUEST_SUBMITTED',
        'premium_payment_request',
        String(ins.lastInsertRowid),
        `${plan.name} · ${cleanMethod} · ${cleanTrxId}`
      );

      const created = await db.get('SELECT * FROM premium_payment_requests WHERE id = ?', Number(ins.lastInsertRowid));
      res.status(201).json({ request: created });
    })
  );

  router.get(
    '/admin/premium/requests',
    requireAdminPermission('payments'),
    asyncHandler(async (req, res) => {
      const status = String(req.query.status || 'all').trim().toLowerCase();
      const userRole = String(req.query.userRole || 'all').trim().toLowerCase();
      const method = String(req.query.method || 'all').trim().toLowerCase();
      const q = String(req.query.q || '').trim().toLowerCase();

      const rows = (await db.all(
        `SELECT ppr.*,
                u.name as user_name, u.email as user_email, u.phone as user_phone,
                u.premium_status as current_premium_status, u.premium_expires_at as current_premium_expires_at,
                pp.duration_days, pp.badge_label,
                s.name as store_name
         FROM premium_payment_requests ppr
         JOIN users u ON u.id = ppr.user_id
         JOIN premium_plans pp ON pp.id = ppr.plan_id
         LEFT JOIN stores s ON s.owner_user_id = u.id
         ORDER BY ppr.id DESC`
      )) as Array<Record<string, unknown>>;

      const filtered = rows.filter((r) => {
        if (status !== 'all' && String(r.status || '').toLowerCase() !== status) return false;
        if (userRole !== 'all' && String(r.user_role || '').toLowerCase() !== userRole) return false;
        if (method !== 'all' && String(r.payment_method || '').toLowerCase() !== method) return false;
        if (q) {
          const hay = `${r.request_code || ''} ${r.user_name || ''} ${r.user_email || ''} ${r.store_name || ''} ${r.sender_number || ''} ${r.trx_id || ''} ${r.plan_name || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const stats = {
        total: rows.length,
        pending: rows.filter((r) => r.status === 'pending').length,
        approved: rows.filter((r) => r.status === 'approved').length,
        rejected: rows.filter((r) => r.status === 'rejected').length,
        approvedRevenueBdt: rows
          .filter((r) => r.status === 'approved')
          .reduce((sum, r) => sum + Number(r.amount_bdt || 0), 0),
      };

      const plans = await db.all('SELECT * FROM premium_plans ORDER BY target_role ASC, sort_order ASC');
      res.json({ requests: filtered, stats, plans });
    })
  );

  router.post(
    '/admin/premium/requests/:id/approve',
    requireAdminPermission('payments'),
    asyncHandler(async (req, res) => {
      const requestId = parsePositiveIntId(req.params.id);
      if (!requestId) {
        res.status(400).json({ error: 'Invalid premium request ID.' });
        return;
      }

      let updatedRequest: Record<string, unknown> | undefined;
      try {
        await db.transaction(async (tx) => {
          const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
          const reqRow = (await tx.get(
            `SELECT * FROM premium_payment_requests WHERE id = ?${lockClause}`,
            requestId
          )) as
            | {
                id: number;
                request_code: string;
                user_id: number;
                user_role: string;
                plan_id: number;
                plan_name: string;
                amount_bdt: number;
                status: string;
              }
            | undefined;
          if (!reqRow) throw new UpgradeHttpError(404, 'Premium payment request not found.');
          if (reqRow.status !== 'pending') {
            throw new UpgradeHttpError(409, `Premium request has already been marked ${reqRow.status}.`);
          }

          const plan = (await tx.get('SELECT * FROM premium_plans WHERE id = ?', reqRow.plan_id)) as
            | { id: number; name: string; duration_days: number }
            | undefined;
          const durationDays = Math.max(1, Number(plan?.duration_days || 30));

          const userRow = (await tx.get('SELECT id, premium_status, premium_expires_at FROM users WHERE id = ?', reqRow.user_id)) as
            | { id: number; premium_status: string; premium_expires_at: string }
            | undefined;
          const nowMs = Date.now();
          const curExpMs = userRow?.premium_expires_at ? Date.parse(userRow.premium_expires_at) : 0;
          const baseMs =
            userRow?.premium_status === 'active' && Number.isFinite(curExpMs) && curExpMs > nowMs ? curExpMs : nowMs;
          const nextExpiresIso = new Date(baseMs + durationDays * 24 * 60 * 60 * 1000).toISOString();

          await tx.run(
            `UPDATE premium_payment_requests
             SET status = 'approved', rejection_reason = '', reviewed_by = ?, reviewed_at = datetime('now'),
                 expires_at = ?, updated_at = datetime('now')
             WHERE id = ?`,
            req.user!.name,
            nextExpiresIso,
            requestId
          );

          await tx.run(
            `UPDATE users
             SET premium_status = 'active', premium_plan_id = ?, premium_plan_name = ?, premium_expires_at = ?
             WHERE id = ?`,
            reqRow.plan_id,
            reqRow.plan_name,
            nextExpiresIso,
            reqRow.user_id
          );

          await tx.run(
            'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
            reqRow.user_id,
            reqRow.user_role === 'seller' ? 'seller' : 'customer',
            `Premium Activated: ${reqRow.plan_name}`,
            `Your payment (${reqRow.request_code}) has been verified! ${reqRow.plan_name} is now active until ${nextExpiresIso.slice(0, 10)}.`
          );

          updatedRequest = (await tx.get('SELECT * FROM premium_payment_requests WHERE id = ?', requestId)) as Record<
            string,
            unknown
          >;
        });
      } catch (err) {
        if (err instanceof UpgradeHttpError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        throw err;
      }

      await logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'PREMIUM_REQUEST_APPROVED',
        'premium_payment_request',
        String(requestId),
        String(updatedRequest?.request_code || '')
      );
      res.json({ ok: true, request: updatedRequest });
    })
  );

  router.post(
    '/admin/premium/requests/:id/reject',
    requireAdminPermission('payments'),
    asyncHandler(async (req, res) => {
      const requestId = parsePositiveIntId(req.params.id);
      if (!requestId) {
        res.status(400).json({ error: 'Invalid premium request ID.' });
        return;
      }
      const reason = String(req.body?.reason || '').trim().slice(0, 400);
      if (reason.length < 4) {
        res.status(400).json({ error: 'Rejection reason (minimum 4 characters) is required.' });
        return;
      }

      let updatedRequest: Record<string, unknown> | undefined;
      try {
        await db.transaction(async (tx) => {
          const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
          const reqRow = (await tx.get(
            `SELECT * FROM premium_payment_requests WHERE id = ?${lockClause}`,
            requestId
          )) as
            | {
                id: number;
                request_code: string;
                user_id: number;
                user_role: string;
                plan_name: string;
                status: string;
              }
            | undefined;
          if (!reqRow) throw new UpgradeHttpError(404, 'Premium payment request not found.');
          if (reqRow.status !== 'pending') {
            throw new UpgradeHttpError(409, `Premium request has already been marked ${reqRow.status}.`);
          }

          await tx.run(
            `UPDATE premium_payment_requests
             SET status = 'rejected', rejection_reason = ?, reviewed_by = ?, reviewed_at = datetime('now'),
                 updated_at = datetime('now')
             WHERE id = ?`,
            reason,
            req.user!.name,
            requestId
          );

          await tx.run(
            'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
            reqRow.user_id,
            reqRow.user_role === 'seller' ? 'seller' : 'customer',
            `Premium Payment Rejected (${reqRow.request_code})`,
            `Your ${reqRow.plan_name} payment verification was rejected: ${reason}. You may submit a corrected request anytime.`
          );

          updatedRequest = (await tx.get('SELECT * FROM premium_payment_requests WHERE id = ?', requestId)) as Record<
            string,
            unknown
          >;
        });
      } catch (err) {
        if (err instanceof UpgradeHttpError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        throw err;
      }

      await logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'PREMIUM_REQUEST_REJECTED',
        'premium_payment_request',
        String(requestId),
        reason
      );
      res.json({ ok: true, request: updatedRequest });
    })
  );

  // ==================== 3. DEDICATED SELLER AI SUPPORT SYSTEM ====================
  router.get(
    '/seller/ai/session',
    requireSeller,
    asyncHandler(async (req, res) => {
      const storeId = req.user!.storeId;
      if (!storeId) {
        res.status(404).json({ error: 'Seller store not found.' });
        return;
      }
      const requestedConvId = parsePositiveIntId(req.query.conversationId);
      const requestedLang = String(req.query.language || 'en').toLowerCase() === 'bn' ? 'bn' : 'en';

      let conv = requestedConvId
        ? await db.get<Record<string, unknown>>(
            "SELECT * FROM ai_conversations WHERE id = ? AND user_id = ? AND mode = 'seller'",
            requestedConvId,
            req.user!.id
          )
        : await db.get<Record<string, unknown>>(
            "SELECT * FROM ai_conversations WHERE user_id = ? AND mode = 'seller' ORDER BY id DESC LIMIT 1",
            req.user!.id
          );

      if (!conv) {
        const ins = await db.run(
          `INSERT INTO ai_conversations (user_id, guest_session_id, language, mode, title, language_selected, detected_lang_style, status)
           VALUES (?, '', ?, 'seller', 'Seller AI Support', 1, ?, 'active')`,
          req.user!.id,
          requestedLang,
          requestedLang
        );
        conv = await db.get<Record<string, unknown>>('SELECT * FROM ai_conversations WHERE id = ?', Number(ins.lastInsertRowid));
      }

      const messages = await db.all(
        'SELECT * FROM ai_messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 200',
        Number(conv!.id)
      );
      res.json({ conversation: conv, messages });
    })
  );

  router.get(
    '/seller/ai/conversations',
    requireSeller,
    asyncHandler(async (req, res) => {
      const conversations = await db.all(
        `SELECT ac.*,
                (SELECT COUNT(*) FROM ai_messages am WHERE am.conversation_id = ac.id) as message_count,
                (SELECT content FROM ai_messages am WHERE am.conversation_id = ac.id ORDER BY am.id DESC LIMIT 1) as last_message
         FROM ai_conversations ac
         WHERE ac.user_id = ? AND ac.mode = 'seller'
         ORDER BY ac.id DESC LIMIT 30`,
        req.user!.id
      );
      res.json({ conversations });
    })
  );

  router.get(
    '/seller/ai/conversations/:id/messages',
    requireSeller,
    asyncHandler(async (req, res) => {
      const convId = parsePositiveIntId(req.params.id);
      if (!convId) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const conv = await db.get(
        "SELECT * FROM ai_conversations WHERE id = ? AND user_id = ? AND mode = 'seller'",
        convId,
        req.user!.id
      );
      if (!conv) {
        res.status(404).json({ error: 'Seller AI conversation not found.' });
        return;
      }
      const messages = await db.all('SELECT * FROM ai_messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 200', convId);
      res.json({ conversation: conv, messages });
    })
  );

  router.post(
    '/seller/ai/chat',
    requireSeller,
    aiAssistantLimiter,
    asyncHandler(async (req, res) => {
      const storeId = req.user!.storeId;
      if (!storeId) {
        res.status(404).json({ error: 'Seller store not found.' });
        return;
      }
      const { conversationId, message, language, createNew } = (req.body || {}) as {
        conversationId?: number;
        message?: string;
        language?: 'en' | 'bn';
        createNew?: boolean;
      };
      const cleanMessage = String(message || '').trim().slice(0, 1200);
      if (!cleanMessage) {
        res.status(400).json({ error: 'Message is required.' });
        return;
      }

      const lang: 'en' | 'bn' = language === 'bn' ? 'bn' : 'en';
      let convId = parsePositiveIntId(conversationId);
      let conv =
        convId && !createNew
          ? await db.get<{ id: number; language: 'en' | 'bn'; ai_paused: number }>(
              "SELECT id, language, ai_paused FROM ai_conversations WHERE id = ? AND user_id = ? AND mode = 'seller'",
              convId,
              req.user!.id
            )
          : undefined;

      if (!conv) {
        const ins = await db.run(
          `INSERT INTO ai_conversations (user_id, guest_session_id, language, mode, title, language_selected, detected_lang_style, status)
           VALUES (?, '', ?, 'seller', ?, 1, ?, 'active')`,
          req.user!.id,
          lang,
          cleanMessage.slice(0, 80),
          lang
        );
        convId = Number(ins.lastInsertRowid);
        conv = { id: convId, language: lang, ai_paused: 0 };
      } else {
        convId = conv.id;
      }

      const history = (await db.all<{ sender_role: string; content: string }>(
        'SELECT sender_role, content FROM ai_messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 6',
        convId
      )).reverse();

      const sellerMsgRes = await db.run(
        `INSERT INTO ai_messages (conversation_id, sender_role, content, intent, input_mode)
         VALUES (?, 'seller', ?, 'seller_query', 'text')`,
        convId,
        cleanMessage
      );

      if (Number(conv.ai_paused || 0) === 1) {
        await db.run(
          "UPDATE ai_conversations SET updated_at = datetime('now'), status = 'waiting_agent' WHERE id = ?",
          convId
        );
        res.status(201).json({
          conversationId: convId,
          aiPaused: true,
          userMessageId: Number(sellerMsgRes.lastInsertRowid),
          reply:
            lang === 'bn'
              ? 'একজন অ্যাডমিন সাপোর্ট এজেন্ট আপনার কনভারসেশনে যুক্ত আছেন এবং শীঘ্রই উত্তর দেবেন।'
              : 'A human marketplace specialist has joined this thread and will respond shortly.',
          intent: 'human_handover',
          language: lang,
          modelUsed: 'human-handover',
          latencyMs: 0,
          tokensUsed: 0,
        });
        return;
      }

      const aiPayload = await processSellerAiMessage({
        sellerUserId: req.user!.id,
        storeId,
        message: cleanMessage,
        language: language || conv.language,
        history,
      });

      const aiMsgRes = await db.run(
        `INSERT INTO ai_messages (
           conversation_id, sender_role, content, intent, model_used, metadata_json, input_mode,
           latency_ms, tokens_used, prompt_injection_flagged, confidence
         ) VALUES (?, 'ai', ?, ?, ?, ?, 'text', ?, ?, ?, ?)`,
        convId,
        aiPayload.reply,
        aiPayload.intent,
        aiPayload.modelUsed,
        JSON.stringify({ quickReplies: aiPayload.quickReplies || [] }),
        aiPayload.latencyMs,
        aiPayload.tokensUsed,
        aiPayload.promptInjectionFlagged ? 1 : 0,
        aiPayload.confidence || 'high'
      );

      await db.run(
        `UPDATE ai_conversations
         SET language = ?, issue_category = ?, detected_lang_style = ?, updated_at = datetime('now')
         WHERE id = ?`,
        aiPayload.language,
        aiPayload.intent,
        aiPayload.langStyle || aiPayload.language,
        convId
      );

      res.status(201).json({
        conversationId: convId,
        userMessageId: Number(sellerMsgRes.lastInsertRowid),
        aiMessageId: Number(aiMsgRes.lastInsertRowid),
        ...aiPayload,
      });
    })
  );

  router.post(
    '/admin/ai/conversations/:id/escalate',
    requireAdminPermission('ai_pro'),
    asyncHandler(async (req, res) => {
      const convId = parsePositiveIntId(req.params.id);
      if (!convId) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const conv = await db.get<Record<string, unknown>>(
        `SELECT ac.*, u.name as user_name, u.email as user_email, u.phone as user_phone, u.role as user_role
         FROM ai_conversations ac
         LEFT JOIN users u ON u.id = ac.user_id
         WHERE ac.id = ?`,
        convId
      );
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      if (conv.escalated_ticket_id) {
        const existingTicket = await db.get('SELECT * FROM support_tickets WHERE id = ?', conv.escalated_ticket_id);
        res.json({ ok: true, ticket: existingTicket, alreadyEscalated: true });
        return;
      }

      const msgs = (await db.all<{ sender_role: string; content: string }>(
        'SELECT sender_role, content FROM ai_messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 6',
        convId
      )).reverse();
      const summary = msgs.map((m) => `[${m.sender_role}] ${m.content.slice(0, 140)}`).join('\n');
      const accountType = String(conv.mode) === 'seller' || String(conv.user_role) === 'seller' ? 'seller' : 'customer';
      const ticketCode = generateTicketCode();
      const reason = String(req.body?.reason || '').trim().slice(0, 300);

      const ins = await db.run(
        `INSERT INTO support_tickets (
           ticket_code, user_id, account_type, customer_name, customer_email, customer_phone,
           category, subject, message, status, priority, conversation_id, context_summary, source_channel
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 'high', ?, ?, 'ai_escalation')`,
        ticketCode,
        conv.user_id ?? null,
        accountType,
        String(conv.user_name || 'Guest User'),
        String(conv.user_email || ''),
        String(conv.user_phone || ''),
        accountType === 'seller' ? 'Seller' : 'Others',
        `Escalated AI Thread #${convId}: ${String(conv.title || conv.issue_category || 'Support Inquiry').slice(0, 120)}`,
        reason || String(msgs[msgs.length - 1]?.content || 'Escalated from AI Support monitoring.'),
        convId,
        summary
      );
      const ticketId = Number(ins.lastInsertRowid);
      await db.run(
        "UPDATE ai_conversations SET escalated_ticket_id = ?, ai_paused = 1, escalation_reason = ?, status = 'escalated', updated_at = datetime('now') WHERE id = ?",
        ticketId,
        reason || 'Escalated by Admin AI Monitor',
        convId
      );
      const ticket = await db.get('SELECT * FROM support_tickets WHERE id = ?', ticketId);
      res.status(201).json({ ok: true, ticket });
    })
  );

  // ==================== 4. ORDER RECEIPTS (CUSTOMER & SELLER-SCOPED) ====================
  router.get(
    '/orders/:id/receipt',
    asyncHandler(async (req, res) => {
      const orderId = parsePositiveIntId(req.params.id);
      if (!orderId) {
        res.status(400).json({ error: 'Invalid order ID.' });
        return;
      }
      const order = await db.get<{ id: number; customer_id: number | null; phone: string }>(
        'SELECT id, customer_id, phone FROM orders WHERE id = ?',
        orderId
      );
      if (!order) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }

      const isAdmin = req.user?.role === 'admin' && hasAdminPermission(req.user, 'orders');
      const isCustomerOwner = Boolean(req.user?.id && order.customer_id && Number(order.customer_id) === req.user.id);
      const queryPhone = normalizeBdPhone(String(req.query.phone || ''));
      const orderPhone = normalizeBdPhone(String(order.phone || ''));
      const isGuestPhoneVerified = Boolean(queryPhone && orderPhone && queryPhone === orderPhone);

      if (!isAdmin && !isCustomerOwner && !isGuestPhoneVerified) {
        if (!req.user) {
          res.status(401).json({ error: 'Authentication or order phone verification required to download receipt.' });
          return;
        }
        res.status(403).json({ error: 'You do not have permission to download this order receipt.' });
        return;
      }

      const receipt = await buildOrderReceiptData(orderId);
      if (!receipt) {
        res.status(404).json({ error: 'Order receipt not found.' });
        return;
      }
      res.json({ receipt });
    })
  );

  router.get(
    '/seller/orders/:orderId/receipt',
    requireSeller,
    asyncHandler(async (req, res) => {
      const orderId = parsePositiveIntId(req.params.orderId);
      const storeId = req.user!.storeId;
      if (!orderId || !storeId) {
        res.status(400).json({ error: 'Invalid order or store ID.' });
        return;
      }
      const receipt = await buildOrderReceiptData(orderId, { sellerStoreId: storeId });
      if (!receipt) {
        res.status(404).json({ error: 'No items from your store were found in this order.' });
        return;
      }
      res.json({ receipt });
    })
  );

  // ==================== 5. SELLER RANKING & MYSTERY BOX REWARDS ====================
  router.get(
    '/seller/ranking-rewards',
    requireSeller,
    asyncHandler(async (req, res) => {
      const storeId = req.user!.storeId;
      if (!storeId) {
        res.status(404).json({ error: 'Seller store not found.' });
        return;
      }
      const summary = await recalculateSellerRank(storeId);
      const [rankHistory, rewards, claims] = await Promise.all([
        db.all('SELECT * FROM seller_rank_history WHERE store_id = ? ORDER BY id DESC LIMIT 20', storeId),
        db.all('SELECT * FROM mystery_box_rewards WHERE is_active = 1 ORDER BY id ASC'),
        db.all(
          `SELECT smc.*, mbr.title as reward_title, mbr.description as reward_description,
                  mbr.image_url as reward_image_url, mbr.reward_type, mbr.trigger_type
           FROM seller_mystery_box_claims smc
           JOIN mystery_box_rewards mbr ON mbr.id = smc.reward_id
           WHERE smc.store_id = ?
           ORDER BY smc.id DESC`,
          storeId
        ),
      ]);

      const claimByRewardId = new Map<number, Record<string, unknown>>();
      for (const c of claims as Array<Record<string, unknown>>) {
        claimByRewardId.set(Number(c.reward_id), c);
      }

      const rewardsWithStatus = (rewards as Array<Record<string, unknown>>).map((r) => {
        const claim = claimByRewardId.get(Number(r.id));
        const meetsSales =
          Number(r.min_sales_bdt || 0) <= 0 || Number(summary?.completedSalesBdt || 0) >= Number(r.min_sales_bdt || 0);
        const meetsOrders =
          Number(r.min_orders_count || 0) <= 0 || Number(summary?.successfulOrders || 0) >= Number(r.min_orders_count || 0);
        const eligibleByMilestone =
          String(r.trigger_type) !== 'manual_gift' &&
          meetsSales &&
          meetsOrders &&
          (!r.required_rank ||
            SELLER_RANK_TIERS.findIndex((t) => t.rank === summary?.currentRank) >=
              SELLER_RANK_TIERS.findIndex((t) => t.rank === r.required_rank));

        return {
          ...r,
          claim_status: claim ? String(claim.status) : eligibleByMilestone ? 'eligible' : 'locked',
          claim_id: claim ? Number(claim.id) : null,
          claim_details: claim || null,
        };
      });

      res.json({
        summary,
        tiers: SELLER_RANK_TIERS,
        rankHistory,
        rewards: rewardsWithStatus,
        claims,
      });
    })
  );

  router.post(
    '/seller/mystery-box/:rewardId/claim',
    requireSeller,
    orderLimiter,
    asyncHandler(async (req, res) => {
      const rewardId = parsePositiveIntId(req.params.rewardId);
      const storeId = req.user!.storeId;
      if (!rewardId || !storeId) {
        res.status(400).json({ error: 'Invalid reward or store ID.' });
        return;
      }

      const summary = await recalculateSellerRank(storeId);
      const reward = await db.get<Record<string, unknown>>('SELECT * FROM mystery_box_rewards WHERE id = ?', rewardId);
      if (!reward || Number(reward.is_active) !== 1) {
        res.status(404).json({ error: 'Mystery box reward not found or inactive.' });
        return;
      }

      const existing = await db.get<{ id: number; status: string }>(
        'SELECT id, status FROM seller_mystery_box_claims WHERE reward_id = ? AND store_id = ?',
        rewardId,
        storeId
      );

      if (existing && ['claimed', 'approved', 'distributed'].includes(existing.status)) {
        res.status(409).json({ error: `This Mystery Box reward has already been ${existing.status}. Duplicate claims are not permitted.` });
        return;
      }

      const note = String(req.body?.note || '').trim().slice(0, 300);

      if (existing && existing.status === 'eligible') {
        await db.run(
          `UPDATE seller_mystery_box_claims
           SET status = 'claimed', delivery_details = ?, claimed_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ? AND status = 'eligible'`,
          note,
          existing.id
        );
      } else {
        // Verify milestone qualification if not pre-assigned by admin
        const meetsSales =
          Number(reward.min_sales_bdt || 0) <= 0 || Number(summary?.completedSalesBdt || 0) >= Number(reward.min_sales_bdt || 0);
        const meetsOrders =
          Number(reward.min_orders_count || 0) <= 0 || Number(summary?.successfulOrders || 0) >= Number(reward.min_orders_count || 0);
        const curIdx = SELLER_RANK_TIERS.findIndex((t) => t.rank === summary?.currentRank);
        const reqIdx = reward.required_rank ? SELLER_RANK_TIERS.findIndex((t) => t.rank === reward.required_rank) : 0;
        if (String(reward.trigger_type) === 'manual_gift' || !meetsSales || !meetsOrders || curIdx < reqIdx) {
          res.status(403).json({ error: 'Your store has not yet unlocked the verified sales/order milestone for this Mystery Box.' });
          return;
        }
        await db.run(
          `INSERT INTO seller_mystery_box_claims (reward_id, store_id, seller_id, assignment_source, status, delivery_details, claimed_at)
           VALUES (?, ?, ?, 'milestone', 'claimed', ?, datetime('now'))`,
          rewardId,
          storeId,
          req.user!.id,
          note
        );
      }

      await db.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (NULL, ?, ?, ?)',
        'admin',
        `Mystery Box Claimed: ${String(reward.title)}`,
        `${summary?.storeName || req.user!.name} (${summary?.currentRank || 'Seller'}) claimed "${String(reward.title)}".`
      );
      await logActivity(req.user!.id, req.user!.name, 'seller', 'MYSTERY_BOX_CLAIMED', 'mystery_box', String(rewardId), String(reward.title));

      const claim = await db.get(
        'SELECT * FROM seller_mystery_box_claims WHERE reward_id = ? AND store_id = ?',
        rewardId,
        storeId
      );
      res.status(201).json({ ok: true, claim });
    })
  );

  router.get(
    '/admin/mystery-box',
    requireAdminPermission('sellers'),
    asyncHandler(async (_req, res) => {
      const stores = (await db.all<{ id: number }>("SELECT id FROM stores WHERE status != 'suspended' ORDER BY id ASC")) || [];
      const rankings = [];
      for (const s of stores.slice(0, 60)) {
        const snap = await recalculateSellerRank(Number(s.id));
        if (snap) rankings.push(snap);
      }
      rankings.sort((a, b) => b.completedSalesBdt - a.completedSalesBdt);

      const [rewards, claims, rankHistory] = await Promise.all([
        db.all('SELECT * FROM mystery_box_rewards ORDER BY id DESC'),
        db.all(
          `SELECT smc.*, mbr.title as reward_title, mbr.reward_type, mbr.image_url as reward_image_url,
                  s.name as store_name, s.seller_rank, u.name as seller_name, u.email as seller_email
           FROM seller_mystery_box_claims smc
           JOIN mystery_box_rewards mbr ON mbr.id = smc.reward_id
           JOIN stores s ON s.id = smc.store_id
           JOIN users u ON u.id = smc.seller_id
           ORDER BY smc.id DESC`
        ),
        db.all(
          `SELECT srh.*, s.name as store_name
           FROM seller_rank_history srh
           JOIN stores s ON s.id = srh.store_id
           ORDER BY srh.id DESC LIMIT 50`
        ),
      ]);

      res.json({ rewards, claims, rankings, rankHistory, tiers: SELLER_RANK_TIERS });
    })
  );

  router.post(
    '/admin/mystery-box/upload-image',
    requireAdminPermission('sellers'),
    parseMultipartField('image'),
    asyncHandler(async (req, res) => {
      let buffer: Buffer | null = null;
      if (req.file?.buffer) {
        buffer = req.file.buffer;
      } else if (typeof req.body?.dataUrl === 'string') {
        const match = req.body.dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|avif);base64,([A-Za-z0-9+/=]+)$/);
        if (match) buffer = Buffer.from(match[2], 'base64');
      }
      if (!buffer || buffer.byteLength === 0) {
        res.status(400).json({ error: 'Reward image file is required.' });
        return;
      }
      const detected = validateImageMagicBytes(buffer, { allowIco: false });
      if (!detected || detected.ext === 'ico') {
        res.status(400).json({ error: 'Invalid image file format.' });
        return;
      }
      const dimCheck = validateImageDimensionsLimit(buffer, detected.ext);
      if (!dimCheck.ok) {
        res.status(400).json({ error: dimCheck.error || 'Image dimensions exceed limits.' });
        return;
      }
      const fileName = `mystery-box-${Date.now()}-${crypto.randomBytes(5).toString('hex')}.${detected.ext}`;
      const url = await saveUploadedFile({
        folder: 'assets',
        fileName,
        buffer,
        mimeType: detected.mime,
      });
      res.status(201).json({ url, fileName });
    })
  );

  router.post(
    '/admin/mystery-box/rewards',
    requireAdminPermission('sellers'),
    asyncHandler(async (req, res) => {
      const {
        title,
        description = '',
        imageUrl = '',
        rewardType = 'mystery_box',
        triggerType = 'sales_milestone',
        minSalesBdt = 0,
        minOrdersCount = 0,
        requiredRank = '',
        isActive = true,
      } = (req.body || {}) as Record<string, unknown>;

      const cleanTitle = String(title || '').trim().slice(0, 160);
      if (!cleanTitle) {
        res.status(400).json({ error: 'Mystery box gift title is required.' });
        return;
      }
      const cleanImage = String(imageUrl || '').trim();
      if (cleanImage && !isSafeAssetOrHttpUrl(cleanImage)) {
        res.status(400).json({ error: 'Invalid reward image URL.' });
        return;
      }
      const cleanTrigger = ['sales_milestone', 'orders_milestone', 'rank_tier', 'manual_gift'].includes(String(triggerType))
        ? String(triggerType)
        : 'sales_milestone';

      const ins = await db.run(
        `INSERT INTO mystery_box_rewards (
           title, description, image_url, reward_type, trigger_type, min_sales_bdt, min_orders_count, required_rank, is_active, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        cleanTitle,
        String(description || '').trim().slice(0, 1000),
        cleanImage,
        String(rewardType || 'mystery_box').trim().slice(0, 60),
        cleanTrigger,
        Math.max(0, Math.round(Number(minSalesBdt) || 0)),
        Math.max(0, Math.round(Number(minOrdersCount) || 0)),
        String(requiredRank || '').trim(),
        isActive ? 1 : 0,
        req.user!.name
      );
      const created = await db.get('SELECT * FROM mystery_box_rewards WHERE id = ?', Number(ins.lastInsertRowid));
      await logActivity(req.user!.id, req.user!.name, 'admin', 'MYSTERY_BOX_CREATED', 'mystery_box', String(ins.lastInsertRowid), cleanTitle);
      res.status(201).json({ reward: created });
    })
  );

  router.put(
    '/admin/mystery-box/rewards/:id',
    requireAdminPermission('sellers'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid reward ID.' });
        return;
      }
      const { title, description, imageUrl, triggerType, minSalesBdt, minOrdersCount, requiredRank, isActive } =
        (req.body || {}) as Record<string, unknown>;
      if (imageUrl !== undefined && String(imageUrl || '').trim() && !isSafeAssetOrHttpUrl(String(imageUrl))) {
        res.status(400).json({ error: 'Invalid reward image URL.' });
        return;
      }
      await db.run(
        `UPDATE mystery_box_rewards
         SET title = COALESCE(?, title),
             description = COALESCE(?, description),
             image_url = COALESCE(?, image_url),
             trigger_type = COALESCE(?, trigger_type),
             min_sales_bdt = COALESCE(?, min_sales_bdt),
             min_orders_count = COALESCE(?, min_orders_count),
             required_rank = COALESCE(?, required_rank),
             is_active = COALESCE(?, is_active),
             updated_at = datetime('now')
         WHERE id = ?`,
        title ? String(title).trim().slice(0, 160) : null,
        description !== undefined ? String(description).trim().slice(0, 1000) : null,
        imageUrl !== undefined ? String(imageUrl).trim() : null,
        triggerType ? String(triggerType).trim() : null,
        minSalesBdt !== undefined ? Math.max(0, Math.round(Number(minSalesBdt) || 0)) : null,
        minOrdersCount !== undefined ? Math.max(0, Math.round(Number(minOrdersCount) || 0)) : null,
        requiredRank !== undefined ? String(requiredRank).trim() : null,
        isActive !== undefined ? (isActive ? 1 : 0) : null,
        id
      );
      const reward = await db.get('SELECT * FROM mystery_box_rewards WHERE id = ?', id);
      res.json({ reward });
    })
  );

  router.delete(
    '/admin/mystery-box/rewards/:id',
    requireAdminPermission('sellers'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid reward ID.' });
        return;
      }
      await db.run('DELETE FROM mystery_box_rewards WHERE id = ?', id);
      res.json({ ok: true });
    })
  );

  router.post(
    '/admin/mystery-box/assign',
    requireAdminPermission('sellers'),
    asyncHandler(async (req, res) => {
      const rewardId = parsePositiveIntId(req.body?.rewardId);
      const storeId = parsePositiveIntId(req.body?.storeId);
      const adminNote = String(req.body?.adminNote || '').trim().slice(0, 400);
      if (!rewardId || !storeId) {
        res.status(400).json({ error: 'Both rewardId and storeId are required.' });
        return;
      }
      const [reward, store] = await Promise.all([
        db.get<{ id: number; title: string }>('SELECT id, title FROM mystery_box_rewards WHERE id = ?', rewardId),
        db.get<{ id: number; owner_user_id: number; name: string }>('SELECT id, owner_user_id, name FROM stores WHERE id = ?', storeId),
      ]);
      if (!reward || !store) {
        res.status(404).json({ error: 'Mystery box reward or seller store not found.' });
        return;
      }
      const dup = await db.get<{ id: number; status: string }>(
        'SELECT id, status FROM seller_mystery_box_claims WHERE reward_id = ? AND store_id = ?',
        rewardId,
        storeId
      );
      if (dup) {
        res.status(409).json({ error: `${store.name} already has this reward (${dup.status}).` });
        return;
      }

      const ins = await db.run(
        `INSERT INTO seller_mystery_box_claims (reward_id, store_id, seller_id, assignment_source, status, admin_note)
         VALUES (?, ?, ?, 'admin_direct', 'eligible', ?)`,
        rewardId,
        storeId,
        store.owner_user_id,
        adminNote
      );

      await db.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
        store.owner_user_id,
        'seller',
        `Admin Mystery Box Gift: ${reward.title}`,
        `NEXORA Admin assigned you a special Mystery Box gift ("${reward.title}")! Open Rank & Rewards in your Seller Dashboard to claim it.`
      );
      await logActivity(req.user!.id, req.user!.name, 'admin', 'MYSTERY_BOX_ASSIGNED', 'mystery_box', String(rewardId), store.name);

      const claim = await db.get('SELECT * FROM seller_mystery_box_claims WHERE id = ?', Number(ins.lastInsertRowid));
      res.status(201).json({ ok: true, claim });
    })
  );

  router.patch(
    '/admin/mystery-box/claims/:id',
    requireAdminPermission('sellers'),
    asyncHandler(async (req, res) => {
      const claimId = parsePositiveIntId(req.params.id);
      const status = String(req.body?.status || '').trim().toLowerCase();
      const adminNote = String(req.body?.adminNote || '').trim().slice(0, 400);
      if (!claimId || !['approved', 'distributed', 'rejected'].includes(status)) {
        res.status(400).json({ error: 'Valid claim ID and status (approved, distributed, or rejected) are required.' });
        return;
      }
      const existing = await db.get<{ id: number; reward_id: number; store_id: number; seller_id: number; status: string }>(
        'SELECT * FROM seller_mystery_box_claims WHERE id = ?',
        claimId
      );
      if (!existing) {
        res.status(404).json({ error: 'Mystery box claim not found.' });
        return;
      }
      const reward = await db.get<{ title: string }>('SELECT title FROM mystery_box_rewards WHERE id = ?', existing.reward_id);

      await db.run(
        `UPDATE seller_mystery_box_claims
         SET status = ?,
             admin_note = COALESCE(NULLIF(?, ''), admin_note),
             approved_at = CASE WHEN ? IN ('approved', 'distributed') AND approved_at = '' THEN datetime('now') ELSE approved_at END,
             distributed_at = CASE WHEN ? = 'distributed' THEN datetime('now') ELSE distributed_at END,
             updated_at = datetime('now')
         WHERE id = ?`,
        status,
        adminNote,
        status,
        status,
        claimId
      );

      await db.run(
        'INSERT INTO notifications (user_id, role_target, title, message) VALUES (?, ?, ?, ?)',
        existing.seller_id,
        'seller',
        `Mystery Box ${status.charAt(0).toUpperCase() + status.slice(1)}: ${reward?.title || 'Reward'}`,
        `Your Mystery Box claim for "${reward?.title || 'Reward'}" is now ${status}.${adminNote ? ` Note: ${adminNote}` : ''}`
      );
      await logActivity(req.user!.id, req.user!.name, 'admin', 'MYSTERY_BOX_CLAIM_UPDATED', 'mystery_box_claim', String(claimId), status);
      const claim = await db.get('SELECT * FROM seller_mystery_box_claims WHERE id = ?', claimId);
      res.json({ ok: true, claim });
    })
  );
}
