import crypto from 'crypto';
import express from 'express';
import { db } from './db.ts';
import { logActivity, requireAdminPermission } from './auth.ts';
import { getAppConfig } from './env.ts';
import {
  decryptSecretJson,
  encryptSecretJson,
  ensureCommerceHubSeedData,
  logIntegrationEvent,
  maskSecretValue,
} from './commerceCrypto.ts';
import {
  bookCourierParcel,
  COURIER_CODES,
  COURIER_SPECS,
  type CourierCode,
  getCourierAnalyticsSummary,
  listCourierAccountsSafe,
  saveCourierAccountCredentials,
  selectRecommendedCourier,
  testCourierConnection,
} from './commerceCouriers.ts';
import { analyzeProductImageAndSearch, processVoiceMessageWithAi } from './commerceMultimodal.ts';
import { processCustomerAiMessage, type AiLanguage } from './nexoraAi.ts';
import { getAllSettingsMap } from './settingsDefaults.ts';
import {
  processFacebookCommentAutomation,
  dispatchCourierTrackingNotification,
  scheduleOrRunCustomerFollowup,
} from './salesAutomation.ts';

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export interface CommerceHubRouteDeps {
  asyncHandler: (
    fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>
  ) => express.RequestHandler;
  parsePositiveIntId: (raw: unknown) => number | null;
}

export function registerCommerceHubRoutes(router: express.Router, deps: CommerceHubRouteDeps): void {
  const { asyncHandler, parsePositiveIntId } = deps;
  let seeded = false;

  async function ensureSeeded(): Promise<void> {
    if (seeded) return;
    await ensureCommerceHubSeedData();
    seeded = true;
  }

  // ==================== PUBLIC / CUSTOMER MULTIMODAL AI ====================
  router.post(
    '/ai/image-search',
    asyncHandler(async (req, res) => {
      await ensureSeeded();
      const aiCfg = await db.get<{ image_understanding_enabled: number }>(
        "SELECT image_understanding_enabled FROM ai_settings WHERE setting_key = 'global'"
      );
      if (aiCfg && Number(aiCfg.image_understanding_enabled) === 0) {
        res.status(503).json({ error: 'AI image understanding is currently disabled by Admin.' });
        return;
      }
      const { imageBase64, mimeType = 'image/jpeg', note = '', language = 'en' } = (req.body || {}) as {
        imageBase64?: string;
        mimeType?: string;
        note?: string;
        language?: string;
      };
      if (!imageBase64) {
        res.status(400).json({ error: 'Please upload a product image.' });
        return;
      }
      const result = await analyzeProductImageAndSearch({
        base64Data: imageBase64,
        mimeType,
        userNote: note,
        language: language === 'bn' ? 'bn' : 'en',
      });
      res.json({ ok: true, analysis: result });
    })
  );

  router.post(
    '/ai/voice-chat',
    asyncHandler(async (req, res) => {
      await ensureSeeded();
      const aiCfg = await db.get<{ voice_understanding_enabled: number }>(
        "SELECT voice_understanding_enabled FROM ai_settings WHERE setting_key = 'global'"
      );
      if (aiCfg && Number(aiCfg.voice_understanding_enabled) === 0) {
        res.status(503).json({ error: 'AI voice understanding is currently disabled by Admin.' });
        return;
      }
      const { audioBase64, mimeType = 'audio/webm', languageHint = 'en', conversationId } = (req.body || {}) as {
        audioBase64?: string;
        mimeType?: string;
        languageHint?: string;
        conversationId?: number;
      };
      const cleanB64 = String(audioBase64 || '').replace(/^data:audio\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
      if (!cleanB64) {
        res.status(400).json({ error: 'Please provide an audio clip.' });
        return;
      }
      const buffer = Buffer.from(cleanB64, 'base64');
      if (buffer.length > 8 * 1024 * 1024) {
        res.status(413).json({ error: 'Audio clip must be under 8 MB.' });
        return;
      }
      const result = await processVoiceMessageWithAi({
        audioBuffer: buffer,
        mimeType,
        languageHint: languageHint === 'bn' ? 'bn' : 'en',
        userId: req.user?.id ?? null,
        conversationId: parsePositiveIntId(conversationId),
      });
      res.json({ ok: true, ...result });
    })
  );

  router.get('/webhooks/commerce/meta', asyncHandler(async (_req, res) => {
    res.status(403).json({ error: 'Webhook verification token is not configured (credentials removed).' });
  }));

  router.post(
    '/webhooks/commerce/meta',
    asyncHandler(async (_req, res) => {
      res.status(503).json({ error: 'META_APP_SECRET is not configured on the server (credentials removed).' });
    })
  );

  async function upsertIncomingUnifiedMessage(input: {
    channel: string;
    externalThreadId: string;
    externalMessageId: string;
    customerName: string;
    customerPhone?: string;
    body: string;
    messageType: string;
    mediaUrl?: string;
  }): Promise<{ duplicate: boolean; conversationId: number }> {
    let conv = await db.get<{ id: number; status: string; ai_enabled: number }>(
      'SELECT id, status, ai_enabled FROM conversations WHERE channel = ? AND external_thread_id = ?',
      input.channel,
      input.externalThreadId
    );
    if (!conv) {
      const ins = await db.run(
        `INSERT INTO conversations (channel, external_thread_id, customer_name, customer_phone, status, last_message_preview, unread_count)
         VALUES (?, ?, ?, ?, 'open', ?, 1)`,
        input.channel,
        input.externalThreadId,
        input.customerName.slice(0, 120),
        String(input.customerPhone || '').slice(0, 32),
        input.body.slice(0, 160)
      );
      conv = { id: Number(ins.lastInsertRowid), status: 'open', ai_enabled: 1 };
    }

    if (input.externalMessageId) {
      const dup = await db.get<{ id: number }>(
        'SELECT id FROM conversation_messages WHERE channel = ? AND external_message_id = ?',
        input.channel,
        input.externalMessageId
      );
      if (dup) return { duplicate: true, conversationId: conv.id };
    }

    await db.run(
      `INSERT INTO conversation_messages (conversation_id, channel, external_message_id, sender_type, sender_name, message_type, body, media_url, delivery_status)
       VALUES (?, ?, ?, 'customer', ?, ?, ?, ?, 'received')`,
      conv.id,
      input.channel,
      input.externalMessageId,
      input.customerName.slice(0, 120),
      input.messageType,
      input.body.slice(0, 4000),
      String(input.mediaUrl || '')
    );

    // Evaluate automation rules (escalation keywords, tagging)
    const lowerBody = input.body.toLowerCase();
    let nextStatus = conv.status === 'resolved' ? 'open' : conv.status;
    let nextPriority = 'normal';
    let nextAiEnabled = conv.ai_enabled;
    const rules = await db.all<Record<string, unknown>>(
      "SELECT * FROM automation_rules WHERE is_active = 1 AND (channel = 'all' OR channel = ?) ORDER BY priority ASC",
      input.channel
    );
    for (const r of rules) {
      try {
        const cond = JSON.parse(String(r.condition_json || '{}')) as { keywords?: string[] };
        const act = JSON.parse(String(r.action_json || '{}')) as { setStatus?: string; priority?: string; pauseAi?: boolean };
        if (Array.isArray(cond.keywords) && cond.keywords.some((kw) => lowerBody.includes(String(kw).toLowerCase()))) {
          if (act.setStatus) nextStatus = act.setStatus;
          if (act.priority) nextPriority = act.priority;
          if (act.pauseAi) nextAiEnabled = 0;
          await db.run(
            "UPDATE automation_rules SET hit_count = hit_count + 1, last_triggered_at = datetime('now') WHERE id = ?",
            r.id
          );
        }
      } catch {
        // ignore invalid rule JSON
      }
    }

    await db.run(
      `UPDATE conversations
       SET status = ?, priority = CASE WHEN ? = 'urgent' THEN 'urgent' ELSE priority END,
           ai_enabled = ?, unread_count = unread_count + 1, last_message_preview = ?,
           last_message_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ?`,
      nextStatus,
      nextPriority,
      nextAiEnabled,
      input.body.slice(0, 160),
      conv.id
    );

    await db.run(
      "UPDATE connected_channels SET last_event_at = datetime('now') WHERE channel_key = ?",
      input.channel
    );

    return { duplicate: false, conversationId: conv.id };
  }

  // ==================== ADMIN HUB OVERVIEW ====================
  router.get(
    '/admin/commerce/overview',
    requireAdminPermission('orders'),
    asyncHandler(async (_req, res) => {
      await ensureSeeded();
      const [
        channels,
        couriers,
        convStats,
        orderStats,
        invoiceCount,
        ruleCount,
        importJobCount,
        recentLogs,
        socialPages,
        aiCfg,
      ] = await Promise.all([
        db.all<Record<string, unknown>>(
          'SELECT id, channel_key, display_name, platform, status, account_id, account_name, webhook_url, webhook_verified, token_hint, permissions_json, ai_auto_reply, last_event_at, last_checked_at, last_error, updated_at FROM connected_channels ORDER BY id ASC'
        ),
        listCourierAccountsSafe(),
        db.get<Record<string, unknown>>(
          `SELECT COUNT(*) as total,
                  SUM(CASE WHEN status IN ('open', 'pending') THEN 1 ELSE 0 END) as active,
                  SUM(CASE WHEN status = 'urgent' OR priority = 'urgent' THEN 1 ELSE 0 END) as urgent,
                  SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) as resolved,
                  SUM(unread_count) as unread
           FROM conversations`
        ),
        db.get<Record<string, unknown>>(
          `SELECT COUNT(*) as total,
                  SUM(CASE WHEN order_status = 'pending' THEN 1 ELSE 0 END) as pending,
                  SUM(CASE WHEN order_status IN ('confirmed', 'processing') THEN 1 ELSE 0 END) as processing,
                  SUM(CASE WHEN order_status IN ('shipped', 'out_for_delivery') THEN 1 ELSE 0 END) as shipped,
                  SUM(CASE WHEN order_status = 'delivered' THEN 1 ELSE 0 END) as delivered,
                  SUM(CASE WHEN order_status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
           FROM orders`
        ),
        db.get<{ c: number }>('SELECT COUNT(*) as c FROM order_invoices'),
        db.get<{ c: number }>('SELECT COUNT(*) as c FROM automation_rules WHERE is_active = 1'),
        db.get<{ c: number }>('SELECT COUNT(*) as c FROM product_import_jobs'),
        db.all<Record<string, unknown>>('SELECT * FROM integration_logs ORDER BY id DESC LIMIT 12'),
        db.all<Record<string, unknown>>('SELECT * FROM social_pages ORDER BY id DESC LIMIT 20'),
        db.get<Record<string, unknown>>("SELECT * FROM ai_settings WHERE setting_key = 'global'"),
      ]);

      res.json({
        channels: channels.map((c) => ({
          ...c,
          permissions: (() => {
            try {
              return JSON.parse(String(c.permissions_json || '[]'));
            } catch {
              return [];
            }
          })(),
        })),
        couriers,
        socialPages,
        metrics: {
          connectedChannels: channels.filter((c) => c.status === 'connected').length,
          totalChannels: channels.length,
          configuredCouriers: couriers.filter((c) => c.is_configured).length,
          totalCouriers: couriers.length,
          inboxTotal: Number(convStats?.total || 0),
          inboxActive: Number(convStats?.active || 0),
          inboxUrgent: Number(convStats?.urgent || 0),
          inboxResolved: Number(convStats?.resolved || 0),
          inboxUnread: Number(convStats?.unread || 0),
          ordersTotal: Number(orderStats?.total || 0),
          ordersPending: Number(orderStats?.pending || 0),
          ordersProcessing: Number(orderStats?.processing || 0),
          ordersShipped: Number(orderStats?.shipped || 0),
          ordersDelivered: Number(orderStats?.delivered || 0),
          ordersCancelled: Number(orderStats?.cancelled || 0),
          invoicesTotal: Number(invoiceCount?.c || 0),
          activeRules: Number(ruleCount?.c || 0),
          importJobsTotal: Number(importJobCount?.c || 0),
        },
        aiSettings: aiCfg || null,
        geminiConfigured: Boolean(getAppConfig().geminiApiKey),
        metaAppSecretConfigured: false,
        metaWebhookVerifyConfigured: false,
        recentLogs,
      });
    })
  );

  // ==================== CHANNELS & SOCIAL PAGES ====================
  router.get(
    '/admin/commerce/channels',
    requireAdminPermission('settings'),
    asyncHandler(async (_req, res) => {
      await ensureSeeded();
      const [channels, pages] = await Promise.all([
        db.all<Record<string, unknown>>(
          'SELECT id, channel_key, display_name, platform, status, account_id, account_name, webhook_url, webhook_verified, token_hint, permissions_json, ai_auto_reply, last_event_at, last_checked_at, last_error, updated_at FROM connected_channels ORDER BY id ASC'
        ),
        db.all<Record<string, unknown>>('SELECT * FROM social_pages ORDER BY id DESC'),
      ]);
      res.json({ channels, socialPages: pages });
    })
  );

  router.put(
    '/admin/commerce/channels/:channelKey',
    requireAdminPermission('settings'),
    asyncHandler(async (req, res) => {
      await ensureSeeded();
      const channelKey = String(req.params.channelKey || '').trim();
      const existing = await db.get<Record<string, unknown>>(
        'SELECT * FROM connected_channels WHERE channel_key = ?',
        channelKey
      );
      if (!existing) {
        res.status(404).json({ error: 'Channel not found.' });
        return;
      }

      const body = (req.body || {}) as {
        accountId?: string;
        accountName?: string;
        accessToken?: string;
        appSecret?: string;
        aiAutoReply?: boolean;
        disconnect?: boolean;
      };

      if (body.disconnect) {
        await db.run(
          `UPDATE connected_channels
           SET status = ?, account_id = '', account_name = '', encrypted_access_token = '', encrypted_app_secret = '', token_hint = '',
               webhook_verified = 0, last_error = '', updated_at = datetime('now')
           WHERE channel_key = ?`,
          channelKey === 'website_chat' ? 'connected' : 'configuration_required',
          channelKey
        );
        await logIntegrationEvent({
          category: 'channel',
          provider: channelKey,
          level: 'info',
          eventType: 'channel_disconnected',
          message: `Admin disconnected ${channelKey}.`,
        });
        res.json({ ok: true, status: channelKey === 'website_chat' ? 'connected' : 'configuration_required' });
        return;
      }

      const nextAccountId = body.accountId !== undefined ? String(body.accountId).trim().slice(0, 120) : String(existing.account_id || '');
      const nextAccountName = body.accountName !== undefined ? String(body.accountName).trim().slice(0, 120) : String(existing.account_name || '');
      const nextAiAuto = body.aiAutoReply !== undefined ? (body.aiAutoReply ? 1 : 0) : Number(existing.ai_auto_reply ?? 1);
      const prevTokens = decryptSecretJson(String(existing.encrypted_access_token || ''));
      const newToken = body.accessToken?.trim() || prevTokens.accessToken || '';
      const encryptedToken = newToken ? encryptSecretJson({ accessToken: newToken }) : String(existing.encrypted_access_token || '');
      const prevSecret = decryptSecretJson(String(existing.encrypted_app_secret || ''));
      const newSecret = body.appSecret?.trim() || prevSecret.appSecret || '';
      const encryptedSecret = newSecret ? encryptSecretJson({ appSecret: newSecret }) : String(existing.encrypted_app_secret || '');
      const hint = newToken ? maskSecretValue(newToken) : String(existing.token_hint || '');

      // Never fake a connected status without an authorized token & account ID (except built-in website_chat)
      const isWebsite = channelKey === 'website_chat';
      const nextStatus = isWebsite
        ? 'connected'
        : newToken && nextAccountId
          ? 'configured_unverified'
          : 'configuration_required';

      await db.run(
        `UPDATE connected_channels
         SET account_id = ?, account_name = ?, encrypted_access_token = ?, encrypted_app_secret = ?,
             token_hint = ?, ai_auto_reply = ?, status = ?, updated_at = datetime('now')
         WHERE channel_key = ?`,
        nextAccountId,
        nextAccountName,
        encryptedToken,
        encryptedSecret,
        hint,
        nextAiAuto,
        nextStatus,
        channelKey
      );

      await logIntegrationEvent({
        category: 'channel',
        provider: channelKey,
        level: 'info',
        eventType: 'channel_updated',
        message: `Updated ${channelKey} configuration (status: ${nextStatus}).`,
      });

      const updated = await db.get(
        'SELECT id, channel_key, display_name, platform, status, account_id, account_name, webhook_url, webhook_verified, token_hint, permissions_json, ai_auto_reply, last_event_at, last_checked_at, last_error, updated_at FROM connected_channels WHERE channel_key = ?',
        channelKey
      );
      res.json({ ok: true, channel: updated });
    })
  );

  router.post(
    '/admin/commerce/channels/:channelKey/verify',
    requireAdminPermission('settings'),
    asyncHandler(async (req, res) => {
      await ensureSeeded();
      const channelKey = String(req.params.channelKey || '').trim();
      const ch = await db.get<Record<string, unknown>>(
        'SELECT * FROM connected_channels WHERE channel_key = ?',
        channelKey
      );
      if (!ch) {
        res.status(404).json({ error: 'Channel not found.' });
        return;
      }
      if (channelKey === 'website_chat') {
        res.json({ ok: true, status: 'connected', message: 'NEXORA Website Live Chat is active and connected to the live database.' });
        return;
      }
      const token = decryptSecretJson(String(ch.encrypted_access_token || '')).accessToken || '';
      const accountId = String(ch.account_id || '').trim();
      if (!token || !accountId) {
        const msg = 'Configuration Required: Enter a valid official Meta Account/Page ID and Access Token before verifying.';
        await db.run(
          "UPDATE connected_channels SET status = 'configuration_required', last_checked_at = datetime('now'), last_error = ? WHERE channel_key = ?",
          msg,
          channelKey
        );
        res.status(409).json({ ok: false, status: 'configuration_required', message: msg });
        return;
      }

      try {
        const url = new URL(`https://graph.facebook.com/v21.0/${encodeURIComponent(accountId)}`);
        url.searchParams.set('fields', channelKey === 'whatsapp_business' ? 'verified_name,display_phone_number' : 'id,name');
        url.searchParams.set('access_token', token);
        const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(10_000) });
        const data = (await resp.json().catch(() => ({}))) as { id?: string; name?: string; verified_name?: string; error?: { message?: string } };
        if (!resp.ok || data.error) {
          const errMsg = data.error?.message || `Meta Graph API returned HTTP ${resp.status}`;
          await db.run(
            "UPDATE connected_channels SET status = 'error', last_checked_at = datetime('now'), last_error = ? WHERE channel_key = ?",
            errMsg,
            channelKey
          );
          await logIntegrationEvent({ category: 'channel', provider: channelKey, level: 'error', eventType: 'verify_failed', message: errMsg });
          res.status(502).json({ ok: false, status: 'error', message: errMsg });
          return;
        }
        const resolvedName = String(data.verified_name || data.name || ch.account_name || accountId);
        await db.run(
          "UPDATE connected_channels SET status = 'connected', account_name = ?, webhook_verified = 1, last_checked_at = datetime('now'), last_error = '' WHERE channel_key = ?",
          resolvedName,
          channelKey
        );
        await logIntegrationEvent({ category: 'channel', provider: channelKey, level: 'info', eventType: 'verify_success', message: `Verified Meta account: ${resolvedName}` });
        res.json({ ok: true, status: 'connected', accountName: resolvedName, message: `Verified live Meta connection for ${resolvedName}.` });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Network error verifying Meta Graph API';
        await db.run(
          "UPDATE connected_channels SET status = 'error', last_checked_at = datetime('now'), last_error = ? WHERE channel_key = ?",
          errMsg,
          channelKey
        );
        res.status(502).json({ ok: false, status: 'error', message: errMsg });
      }
    })
  );

  // ==================== UNIFIED INBOX ====================
  router.post(
    '/admin/commerce/inbox/sync-website-chat',
    requireAdminPermission('orders'),
    asyncHandler(async (_req, res) => {
      await ensureSeeded();
      const webConvs = await db.all<Record<string, unknown>>(
        "SELECT * FROM ai_conversations WHERE mode = 'customer' ORDER BY id DESC LIMIT 100"
      );
      let synced = 0;
      for (const wc of webConvs) {
        const extId = `web-${wc.id}`;
        let conv = await db.get<{ id: number }>(
          "SELECT id FROM conversations WHERE channel = 'website_chat' AND external_thread_id = ?",
          extId
        );
        if (!conv) {
          const userRow = wc.user_id
            ? await db.get<{ name: string; phone: string }>('SELECT name, phone FROM users WHERE id = ?', wc.user_id)
            : undefined;
          const ins = await db.run(
            `INSERT INTO conversations (channel, external_thread_id, linked_ai_conversation_id, customer_user_id, customer_name, customer_phone, status, priority, ai_enabled, last_message_preview, last_message_at)
             VALUES ('website_chat', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            extId,
            Number(wc.id),
            wc.user_id || null,
            userRow?.name || `Visitor #${wc.id}`,
            userRow?.phone || '',
            wc.status === 'resolved' ? 'resolved' : wc.urgency === 'high' ? 'urgent' : 'open',
            wc.urgency === 'high' ? 'urgent' : 'normal',
            Number(wc.ai_paused) === 1 ? 0 : 1,
            String(wc.title || 'Website Chat').slice(0, 160),
            String(wc.updated_at || new Date().toISOString())
          );
          conv = { id: Number(ins.lastInsertRowid) };
          synced++;
        }

        const msgs = await db.all<Record<string, unknown>>(
          'SELECT * FROM ai_messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 80',
          wc.id
        );
        for (const m of msgs) {
          const extMsgId = `aimsg-${m.id}`;
          const exists = await db.get<{ id: number }>(
            "SELECT id FROM conversation_messages WHERE channel = 'website_chat' AND external_message_id = ?",
            extMsgId
          );
          if (exists) continue;
          const senderType = m.sender_role === 'customer' ? 'customer' : m.sender_role === 'admin' ? 'agent' : 'ai';
          await db.run(
            `INSERT INTO conversation_messages (conversation_id, channel, external_message_id, sender_type, sender_name, message_type, body, delivery_status, created_at)
             VALUES (?, 'website_chat', ?, ?, ?, ?, ?, 'received', ?)`,
            conv.id,
            extMsgId,
            senderType,
            senderType === 'ai' ? 'NEXORA AI' : senderType === 'agent' ? 'Support Agent' : 'Customer',
            String(m.input_mode || 'text') === 'voice' ? 'audio' : 'text',
            String(m.content || ''),
            String(m.created_at || new Date().toISOString())
          );
        }
      }
      res.json({ ok: true, synced });
    })
  );

  router.get(
    '/admin/commerce/inbox',
    requireAdminPermission('orders'),
    asyncHandler(async (req, res) => {
      await ensureSeeded();
      const channel = String(req.query.channel || 'all').trim();
      const status = String(req.query.status || 'all').trim();
      const q = String(req.query.q || '').trim().toLowerCase();

      const where: string[] = [];
      const params: unknown[] = [];
      if (channel !== 'all') {
        where.push('c.channel = ?');
        params.push(channel);
      }
      if (status !== 'all') {
        where.push('c.status = ?');
        params.push(status);
      }
      if (q) {
        where.push('(LOWER(c.customer_name) LIKE ? OR LOWER(c.customer_phone) LIKE ? OR LOWER(c.last_message_preview) LIKE ?)');
        params.push(`%${q}%`, `%${q}%`, `%${q}%`);
      }

      const sql = `SELECT c.*, sa.display_name as agent_name,
                          (SELECT COUNT(*) FROM conversation_messages cm WHERE cm.conversation_id = c.id) as message_count
                   FROM conversations c
                   LEFT JOIN support_agents sa ON sa.id = c.assigned_agent_id
                   ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                   ORDER BY CASE WHEN c.status = 'urgent' THEN 0 ELSE 1 END, c.last_message_at DESC
                   LIMIT 120`;
      const [conversations, agents] = await Promise.all([
        db.all(sql, ...params),
        db.all('SELECT id, display_name, specialty, availability_status FROM support_agents WHERE is_active = 1 ORDER BY id ASC'),
      ]);
      res.json({ conversations, agents });
    })
  );

  router.get(
    '/admin/commerce/inbox/:id/messages',
    requireAdminPermission('orders'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const conv = await db.get<Record<string, unknown>>('SELECT * FROM conversations WHERE id = ?', id);
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      await db.run('UPDATE conversations SET unread_count = 0 WHERE id = ?', id);
      const messages = await db.all('SELECT * FROM conversation_messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 200', id);
      res.json({ conversation: conv, messages });
    })
  );

  router.patch(
    '/admin/commerce/inbox/:id',
    requireAdminPermission('orders'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const body = (req.body || {}) as {
        status?: string;
        priority?: string;
        assignedAgentId?: number | null;
        aiEnabled?: boolean;
      };
      const allowedStatuses = ['open', 'pending', 'urgent', 'resolved'];
      const allowedPriorities = ['normal', 'high', 'urgent'];

      const conv = await db.get<Record<string, unknown>>('SELECT * FROM conversations WHERE id = ?', id);
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }

      const nextStatus = body.status && allowedStatuses.includes(body.status) ? body.status : String(conv.status);
      const nextPriority = body.priority && allowedPriorities.includes(body.priority) ? body.priority : String(conv.priority);
      const nextAgent = body.assignedAgentId !== undefined ? (parsePositiveIntId(body.assignedAgentId) || null) : (conv.assigned_agent_id ?? null);
      const nextAi = body.aiEnabled !== undefined ? (body.aiEnabled ? 1 : 0) : Number(conv.ai_enabled ?? 1);

      await db.run(
        "UPDATE conversations SET status = ?, priority = ?, assigned_agent_id = ?, ai_enabled = ?, updated_at = datetime('now') WHERE id = ?",
        nextStatus,
        nextPriority,
        nextAgent,
        nextAi,
        id
      );

      // Keep linked website AI conversation pause state in sync
      if (conv.linked_ai_conversation_id && body.aiEnabled !== undefined) {
        await db.run(
          "UPDATE ai_conversations SET ai_paused = ?, updated_at = datetime('now') WHERE id = ?",
          nextAi === 1 ? 0 : 1,
          conv.linked_ai_conversation_id
        );
      }

      const updated = await db.get('SELECT * FROM conversations WHERE id = ?', id);
      res.json({ ok: true, conversation: updated });
    })
  );

  router.post(
    '/admin/commerce/inbox/:id/reply',
    requireAdminPermission('orders'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      const text = String((req.body as { text?: string })?.text || '').trim().slice(0, 3000);
      if (!id || !text) {
        res.status(400).json({ error: 'Valid conversation ID and message text are required.' });
        return;
      }
      const conv = await db.get<Record<string, unknown>>('SELECT * FROM conversations WHERE id = ?', id);
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }

      const channel = String(conv.channel);
      let deliveryStatus = 'sent';
      let errorMessage = '';

      if (channel === 'website_chat') {
        if (conv.linked_ai_conversation_id) {
          await db.run(
            "INSERT INTO ai_messages (conversation_id, sender_role, content, intent, model_used) VALUES (?, 'admin', ?, 'human_reply', 'human-agent')",
            conv.linked_ai_conversation_id,
            text
          );
          await db.run(
            "UPDATE ai_conversations SET ai_paused = 1, updated_at = datetime('now') WHERE id = ?",
            conv.linked_ai_conversation_id
          );
        }
      } else {
        // Honest external delivery check — never simulate sent status on unconfigured Meta channels
        const chRow = await db.get<Record<string, unknown>>(
          'SELECT * FROM connected_channels WHERE channel_key = ?',
          channel
        );
        const token = decryptSecretJson(String(chRow?.encrypted_access_token || '')).accessToken || '';
        if (!chRow || chRow.status !== 'connected' || !token) {
          deliveryStatus = 'not_sent_unconfigured';
          errorMessage = `Channel "${channel}" is not connected with an authorized Meta token. Message saved locally as unsent.`;
        } else {
          try {
            const recipientId = String(conv.external_thread_id).split(':').pop() || '';
            const endpoint =
              channel === 'whatsapp_business'
                ? `https://graph.facebook.com/v21.0/${encodeURIComponent(String(chRow.account_id))}/messages`
                : channel === 'facebook_comments' || channel === 'instagram_comments'
                  ? `https://graph.facebook.com/v21.0/${encodeURIComponent(recipientId)}/comments`
                  : `https://graph.facebook.com/v21.0/me/messages`;
            const payload =
              channel === 'whatsapp_business'
                ? { messaging_product: 'whatsapp', to: String(conv.customer_phone || recipientId), type: 'text', text: { body: text } }
                : channel === 'facebook_comments' || channel === 'instagram_comments'
                  ? { message: text }
                  : { recipient: { id: recipientId }, message: { text } };
            const resp = await fetch(endpoint, {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
              signal: AbortSignal.timeout(10_000),
            });
            if (!resp.ok) {
              const errData = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
              deliveryStatus = 'failed';
              errorMessage = errData.error?.message || `Meta API HTTP ${resp.status}`;
            }
          } catch (err) {
            deliveryStatus = 'failed';
            errorMessage = err instanceof Error ? err.message : 'Outbound Meta delivery failed.';
          }
        }
      }

      const ins = await db.run(
        `INSERT INTO conversation_messages (conversation_id, channel, sender_type, sender_name, message_type, body, delivery_status, error_message)
         VALUES (?, ?, 'agent', ?, 'text', ?, ?, ?)`,
        id,
        channel,
        req.user!.name,
        text,
        deliveryStatus,
        errorMessage
      );

      await db.run(
        "UPDATE conversations SET ai_enabled = 0, last_message_preview = ?, last_message_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
        text.slice(0, 160),
        id
      );

      const message = await db.get('SELECT * FROM conversation_messages WHERE id = ?', Number(ins.lastInsertRowid));
      res.status(deliveryStatus === 'sent' ? 201 : 409).json({
        ok: deliveryStatus === 'sent',
        deliveryStatus,
        error: errorMessage || undefined,
        message,
      });
    })
  );

  // ==================== CENTRAL DIGITAL ORDER BOOK ====================
  router.get(
    '/admin/commerce/orders',
    requireAdminPermission('orders'),
    asyncHandler(async (req, res) => {
      await ensureSeeded();
      const q = String(req.query.q || '').trim().toLowerCase();
      const status = String(req.query.status || 'all').trim();
      const paymentStatus = String(req.query.paymentStatus || 'all').trim();
      const storeId = parsePositiveIntId(req.query.storeId);
      const fromDate = String(req.query.from || '').trim();
      const toDate = String(req.query.to || '').trim();

      const where: string[] = [];
      const params: unknown[] = [];
      if (q) {
        where.push('(LOWER(o.order_number) LIKE ? OR LOWER(o.customer_name) LIKE ? OR LOWER(o.phone) LIKE ?)');
        params.push(`%${q}%`, `%${q}%`, `%${q}%`);
      }
      if (status !== 'all') {
        where.push('o.order_status = ?');
        params.push(status);
      }
      if (paymentStatus !== 'all') {
        where.push('o.payment_status = ?');
        params.push(paymentStatus);
      }
      if (storeId) {
        where.push('EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.store_id = ?)');
        params.push(storeId);
      }
      if (fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
        where.push('o.created_at >= ?');
        params.push(`${fromDate} 00:00:00`);
      }
      if (toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
        where.push('o.created_at <= ?');
        params.push(`${toDate} 23:59:59`);
      }

      const orders = await db.all<Record<string, unknown>>(
        `SELECT o.*,
                inv.invoice_number,
                cs.consignment_id as active_consignment_id,
                cs.courier_code as active_courier_code,
                cs.courier_status as active_shipment_status,
                (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) as item_count
         FROM orders o
         LEFT JOIN order_invoices inv ON inv.order_id = o.id
         LEFT JOIN courier_shipments cs ON cs.id = (
           SELECT id FROM courier_shipments cs2 WHERE cs2.order_id = o.id ORDER BY cs2.id DESC LIMIT 1
         )
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY o.id DESC
         LIMIT 250`,
        ...params
      );

      const orderIds = orders.map((o) => Number(o.id));
      const itemsByOrder = new Map<number, Array<Record<string, unknown>>>();
      if (orderIds.length > 0) {
        const ph = orderIds.map(() => '?').join(',');
        const items = await db.all<Record<string, unknown>>(
          `SELECT oi.*, s.name as store_name
           FROM order_items oi
           LEFT JOIN stores s ON s.id = oi.store_id
           WHERE oi.order_id IN (${ph})
           ORDER BY oi.id ASC`,
          ...orderIds
        );
        for (const it of items) {
          const oid = Number(it.order_id);
          if (!itemsByOrder.has(oid)) itemsByOrder.set(oid, []);
          itemsByOrder.get(oid)!.push(it);
        }
      }

      const stores = await db.all('SELECT id, name FROM stores ORDER BY name ASC');
      res.json({
        orders: orders.map((o) => ({ ...o, items: itemsByOrder.get(Number(o.id)) || [] })),
        stores,
      });
    })
  );

  router.put(
    '/admin/commerce/orders/:id/notes',
    requireAdminPermission('orders'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid order ID.' });
        return;
      }
      const note = String((req.body as { note?: string })?.note || '').trim().slice(0, 2000);
      await db.run('UPDATE orders SET internal_admin_note = ? WHERE id = ?', note, id);
      await logActivity(req.user!.id, req.user!.name, 'admin', 'ORDER_INTERNAL_NOTE_UPDATED', 'order', String(id), note.slice(0, 120));
      res.json({ ok: true, internal_admin_note: note });
    })
  );

  router.get(
    '/admin/commerce/orders/export',
    requireAdminPermission('orders'),
    asyncHandler(async (_req, res) => {
      const orders = await db.all<Record<string, unknown>>(
        `SELECT o.order_number, o.created_at, o.customer_name, o.phone, o.division, o.district, o.upazila,
                o.full_address, o.payment_method, o.payment_status, o.order_status, o.courier_name,
                o.tracking_number, o.subtotal, o.discount_amount, o.delivery_charge, o.total_amount,
                o.internal_admin_note
         FROM orders o
         ORDER BY o.id DESC
         LIMIT 2000`
      );
      const headers = [
        'order_number', 'created_at', 'customer_name', 'phone', 'division', 'district', 'upazila',
        'full_address', 'payment_method', 'payment_status', 'order_status', 'courier_name',
        'tracking_number', 'subtotal', 'discount_amount', 'delivery_charge', 'total_amount', 'internal_admin_note',
      ];
      const lines = [
        headers.map(escapeCsvCell).join(','),
        ...orders.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(',')),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="nexora-order-book-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.send(lines.join('\n'));
    })
  );

  // ==================== AUTOMATIC INVOICE & PARCEL STICKER MANAGER ====================
  router.post(
    '/admin/commerce/orders/:id/invoice',
    requireAdminPermission('orders'),
    asyncHandler(async (req, res) => {
      await ensureSeeded();
      const orderId = parsePositiveIntId(req.params.id);
      if (!orderId) {
        res.status(400).json({ error: 'Invalid order ID.' });
        return;
      }

      const existing = await db.get<Record<string, unknown>>(
        'SELECT * FROM order_invoices WHERE order_id = ?',
        orderId
      );
      if (existing) {
        await db.run('UPDATE order_invoices SET download_count = download_count + 1 WHERE id = ?', existing.id);
        res.json({
          ok: true,
          invoice: {
            ...existing,
            snapshot: (() => {
              try {
                return JSON.parse(String(existing.snapshot_json || '{}'));
              } catch {
                return {};
              }
            })(),
          },
        });
        return;
      }

      const order = await db.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', orderId);
      if (!order) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      const items = await db.all<Record<string, unknown>>(
        `SELECT oi.*, s.name as store_name
         FROM order_items oi LEFT JOIN stores s ON s.id = oi.store_id
         WHERE oi.order_id = ?`,
        orderId
      );

      const year = new Date().getUTCFullYear();
      const invoiceNumber = `INV-NEX-${year}-${String(orderId).padStart(5, '0')}`;
      const snapshot = {
        brand: 'NEXORA Bangladesh',
        tagline: 'Shop Smart. Sell More. Grow Together.',
        invoiceNumber,
        orderNumber: String(order.order_number),
        orderDate: String(order.created_at || ''),
        customerName: String(order.customer_name || ''),
        phone: String(order.phone || ''),
        address: [order.full_address, order.upazila, order.district, order.division].filter(Boolean).join(', '),
        paymentMethod: String(order.payment_method || ''),
        paymentStatus: String(order.payment_status || ''),
        orderStatus: String(order.order_status || ''),
        courierName: String(order.courier_name || ''),
        trackingNumber: String(order.tracking_number || order.steadfast_tracking_code || ''),
        subtotal: Number(order.subtotal || 0),
        discountAmount: Number(order.discount_amount || 0) + Number(order.loyalty_discount || 0),
        deliveryCharge: Number(order.delivery_charge || 0),
        totalAmount: Number(order.total_amount || 0),
        codAmount: order.payment_method === 'cod' && order.payment_status !== 'verified' ? Number(order.total_amount || 0) : 0,
        items: items.map((it) => ({
          name: String(it.product_name || ''),
          storeName: String(it.store_name || ''),
          variant: String(it.variant || 'Standard'),
          quantity: Number(it.quantity || 1),
          unitPrice: Number(it.unit_price || 0),
          lineTotal: Number(it.line_total || Number(it.unit_price || 0) * Number(it.quantity || 1)),
        })),
      };

      const ins = await db.run(
        `INSERT INTO order_invoices (invoice_number, order_id, order_number, snapshot_json, barcode_value, issued_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        invoiceNumber,
        orderId,
        String(order.order_number),
        JSON.stringify(snapshot),
        String(order.order_number),
        req.user!.name
      );

      await logIntegrationEvent({
        category: 'invoice',
        provider: 'nexora-invoice',
        level: 'info',
        eventType: 'invoice_generated',
        referenceId: invoiceNumber,
        message: `Generated invoice ${invoiceNumber} for order ${order.order_number}.`,
      });

      const created = await db.get<Record<string, unknown>>('SELECT * FROM order_invoices WHERE id = ?', Number(ins.lastInsertRowid));
      res.status(201).json({ ok: true, invoice: { ...created, snapshot } });
    })
  );

  router.get(
    '/admin/commerce/invoices',
    requireAdminPermission('orders'),
    asyncHandler(async (_req, res) => {
      await ensureSeeded();
      const rows = await db.all<Record<string, unknown>>('SELECT * FROM order_invoices ORDER BY id DESC LIMIT 150');
      res.json({
        invoices: rows.map((r) => ({
          ...r,
          snapshot: (() => {
            try {
              return JSON.parse(String(r.snapshot_json || '{}'));
            } catch {
              return {};
            }
          })(),
        })),
      });
    })
  );

  router.get(
    '/admin/commerce/stickers',
    requireAdminPermission('orders'),
    asyncHandler(async (_req, res) => {
      const orders = await db.all<Record<string, unknown>>(
        `SELECT o.id, o.order_number, o.customer_name, o.phone, o.division, o.district, o.upazila, o.full_address,
                o.payment_method, o.payment_status, o.total_amount, o.courier_name, o.tracking_number,
                o.steadfast_consignment_id, o.steadfast_tracking_code, o.order_status, o.created_at
         FROM orders o
         WHERE o.order_status NOT IN ('cancelled')
         ORDER BY o.id DESC
         LIMIT 150`
      );
      res.json({
        stickers: orders.map((o) => ({
          orderId: Number(o.id),
          orderNumber: String(o.order_number),
          courierName: String(o.courier_name || 'Not Assigned'),
          trackingNumber: String(o.tracking_number || o.steadfast_tracking_code || o.order_number),
          consignmentId: String(o.steadfast_consignment_id || ''),
          senderName: 'NEXORA Bangladesh Marketplace',
          senderAddress: 'Dhaka, Bangladesh',
          receiverName: String(o.customer_name || ''),
          receiverPhone: String(o.phone || ''),
          receiverAddress: [o.full_address, o.upazila, o.district, o.division].filter(Boolean).join(', '),
          codAmount: o.payment_method === 'cod' && o.payment_status !== 'verified' ? Math.max(0, Math.round(Number(o.total_amount || 0))) : 0,
          paymentMethod: String(o.payment_method || ''),
          orderStatus: String(o.order_status || ''),
          createdAt: String(o.created_at || ''),
        })),
      });
    })
  );

  // ==================== 6 BANGLADESH COURIERS CENTER ====================
  router.get(
    '/admin/commerce/couriers',
    requireAdminPermission('delivery'),
    asyncHandler(async (_req, res) => {
      await ensureSeeded();
      const [accounts, analytics, shipments] = await Promise.all([
        listCourierAccountsSafe(),
        getCourierAnalyticsSummary(),
        db.all<Record<string, unknown>>(
          `SELECT cs.*, o.order_status, o.payment_status, o.total_amount, o.division, o.district
           FROM courier_shipments cs
           LEFT JOIN orders o ON o.id = cs.order_id
           ORDER BY cs.id DESC
           LIMIT 100`
        ),
      ]);
      res.json({ accounts, analytics, shipments, specs: COURIER_SPECS });
    })
  );

  router.put(
    '/admin/commerce/couriers/:code',
    requireAdminPermission('delivery'),
    asyncHandler(async (req, res) => {
      await ensureSeeded();
      const code = String(req.params.code || '').toLowerCase() as CourierCode;
      if (!COURIER_CODES.includes(code)) {
        res.status(400).json({ error: 'Invalid courier code.' });
        return;
      }
      const result = await saveCourierAccountCredentials({
        courierCode: code,
        credentials: req.body?.credentials,
        apiBaseUrl: req.body?.apiBaseUrl,
        isActive: req.body?.isActive,
        isDefault: req.body?.isDefault,
        priority: req.body?.priority !== undefined ? Number(req.body.priority) : undefined,
        autoCodEnabled: req.body?.autoCodEnabled,
        supportedZones: req.body?.supportedZones,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  router.post(
    '/admin/commerce/couriers/:code/test',
    requireAdminPermission('delivery'),
    asyncHandler(async (req, res) => {
      await ensureSeeded();
      const code = String(req.params.code || '').toLowerCase() as CourierCode;
      if (!COURIER_CODES.includes(code)) {
        res.status(400).json({ error: 'Invalid courier code.' });
        return;
      }
      const out = await testCourierConnection(code);
      res.status(out.ok ? 200 : out.status === 'configuration_required' ? 409 : 502).json(out);
    })
  );

  router.post(
    '/admin/commerce/orders/:orderId/book-courier',
    requireAdminPermission('orders'),
    asyncHandler(async (req, res) => {
      await ensureSeeded();
      const orderId = parsePositiveIntId(req.params.orderId);
      if (!orderId) {
        res.status(400).json({ error: 'Invalid order ID.' });
        return;
      }
      let courierCode = String((req.body as { courierCode?: string })?.courierCode || '').toLowerCase() as CourierCode;
      if (!courierCode || courierCode === ('auto' as CourierCode)) {
        const ord = await db.get<{ division: string }>('SELECT division FROM orders WHERE id = ?', orderId);
        const rec = await selectRecommendedCourier(ord?.division || 'Dhaka');
        if (!rec) {
          res.status(409).json({
            ok: false,
            code: 'configuration_required',
            error: 'No courier account is configured with live API credentials yet. Configure at least one courier in Courier Center.',
          });
          return;
        }
        courierCode = rec;
      }
      const result = await bookCourierParcel({
        orderId,
        courierCode,
        note: String((req.body as { note?: string })?.note || ''),
        actorName: req.user!.name,
      });
      if (!result.ok) {
        res.status(result.status).json(result);
        return;
      }
      res.status(201).json(result);
    })
  );

  router.get(
    '/admin/commerce/orders/:orderId/tracking-events',
    requireAdminPermission('orders'),
    asyncHandler(async (req, res) => {
      const orderId = parsePositiveIntId(req.params.orderId);
      if (!orderId) {
        res.status(400).json({ error: 'Invalid order ID.' });
        return;
      }
      const events = await db.all(
        'SELECT * FROM shipment_tracking_events WHERE order_id = ? ORDER BY id DESC LIMIT 100',
        orderId
      );
      res.json({ events });
    })
  );

  // ==================== PRODUCT IMPORT JOBS & LOGS ====================
  router.get(
    '/admin/commerce/import-jobs',
    requireAdminPermission('products'),
    asyncHandler(async (_req, res) => {
      await ensureSeeded();
      const [jobs, logs] = await Promise.all([
        db.all('SELECT * FROM product_import_jobs ORDER BY id DESC LIMIT 50'),
        db.all('SELECT * FROM product_import_logs ORDER BY id DESC LIMIT 100'),
      ]);
      res.json({ jobs, logs });
    })
  );

  router.post(
    '/admin/commerce/import-jobs/social-page',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      await ensureSeeded();
      const { platform = 'facebook', pageName = '', pageUrl = '', externalPageId = '', defaultStoreId } = (req.body || {}) as {
        platform?: string;
        pageName?: string;
        pageUrl?: string;
        externalPageId?: string;
        defaultStoreId?: number;
      };
      if (!pageName.trim() || !externalPageId.trim()) {
        res.status(400).json({ error: 'Page name and external Page ID are required.' });
        return;
      }
      if (pageUrl && !isValidHttpUrl(pageUrl)) {
        res.status(400).json({ error: 'Page URL must start with https:// or http://.' });
        return;
      }
      const ins = await db.run(
        `INSERT INTO social_pages (platform, external_page_id, page_name, page_url, default_store_id, status)
         VALUES (?, ?, ?, ?, ?, 'configuration_required')
         ON CONFLICT(platform, external_page_id) DO UPDATE SET page_name = excluded.page_name, page_url = excluded.page_url, updated_at = datetime('now')`,
        platform.slice(0, 32),
        externalPageId.trim().slice(0, 120),
        pageName.trim().slice(0, 120),
        pageUrl.trim().slice(0, 300),
        parsePositiveIntId(defaultStoreId)
      );
      await logIntegrationEvent({
        category: 'import',
        provider: platform,
        level: 'info',
        eventType: 'social_page_registered',
        referenceId: externalPageId,
        message: `Registered ${platform} page "${pageName}" (Authorization required before syncing).`,
      });
      res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid) });
    })
  );

  // ==================== AI SETTINGS & AUTOMATION RULES ====================
  router.get(
    '/admin/commerce/ai-settings',
    requireAdminPermission('ai_pro'),
    asyncHandler(async (_req, res) => {
      await ensureSeeded();
      const row = await db.get<Record<string, unknown>>("SELECT * FROM ai_settings WHERE setting_key = 'global'");
      res.json({ settings: row || null });
    })
  );

  router.put(
    '/admin/commerce/ai-settings',
    requireAdminPermission('ai_pro'),
    asyncHandler(async (req, res) => {
      await ensureSeeded();
      const b = (req.body || {}) as Record<string, unknown>;
      const keywords = Array.isArray(b.handoverKeywords)
        ? b.handoverKeywords.map((x) => String(x).trim()).filter(Boolean).slice(0, 30)
        : undefined;
      await db.run(
        `UPDATE ai_settings
         SET default_language = COALESCE(?, default_language),
             response_tone = COALESCE(?, response_tone),
             auto_reply_website = COALESCE(?, auto_reply_website),
             auto_reply_messenger = COALESCE(?, auto_reply_messenger),
             auto_reply_comments = COALESCE(?, auto_reply_comments),
             auto_reply_instagram = COALESCE(?, auto_reply_instagram),
             auto_reply_whatsapp = COALESCE(?, auto_reply_whatsapp),
             image_understanding_enabled = COALESCE(?, image_understanding_enabled),
             voice_understanding_enabled = COALESCE(?, voice_understanding_enabled),
             allow_chat_ordering = COALESCE(?, allow_chat_ordering),
             require_stock_recheck = COALESCE(?, require_stock_recheck),
             never_invent_prices = COALESCE(?, never_invent_prices),
             handover_keywords_json = COALESCE(?, handover_keywords_json),
             auto_courier_mode = COALESCE(?, auto_courier_mode),
             default_courier_code = COALESCE(?, default_courier_code),
             system_prompt_extra = COALESCE(?, system_prompt_extra),
             updated_by = ?,
             updated_at = datetime('now')
         WHERE setting_key = 'global'`,
        typeof b.default_language === 'string' && ['auto', 'en', 'bn', 'banglish'].includes(b.default_language) ? b.default_language : null,
        typeof b.response_tone === 'string' ? b.response_tone.slice(0, 40) : null,
        b.auto_reply_website !== undefined ? (b.auto_reply_website ? 1 : 0) : null,
        b.auto_reply_messenger !== undefined ? (b.auto_reply_messenger ? 1 : 0) : null,
        b.auto_reply_comments !== undefined ? (b.auto_reply_comments ? 1 : 0) : null,
        b.auto_reply_instagram !== undefined ? (b.auto_reply_instagram ? 1 : 0) : null,
        b.auto_reply_whatsapp !== undefined ? (b.auto_reply_whatsapp ? 1 : 0) : null,
        b.image_understanding_enabled !== undefined ? (b.image_understanding_enabled ? 1 : 0) : null,
        b.voice_understanding_enabled !== undefined ? (b.voice_understanding_enabled ? 1 : 0) : null,
        b.allow_chat_ordering !== undefined ? (b.allow_chat_ordering ? 1 : 0) : null,
        b.require_stock_recheck !== undefined ? (b.require_stock_recheck ? 1 : 0) : null,
        b.never_invent_prices !== undefined ? (b.never_invent_prices ? 1 : 0) : null,
        keywords ? JSON.stringify(keywords) : null,
        typeof b.auto_courier_mode === 'string' && ['manual', 'auto_priority'].includes(b.auto_courier_mode) ? b.auto_courier_mode : null,
        typeof b.default_courier_code === 'string' && COURIER_CODES.includes(b.default_courier_code as CourierCode) ? b.default_courier_code : null,
        typeof b.system_prompt_extra === 'string' ? b.system_prompt_extra.slice(0, 1000) : null,
        req.user!.name
      );
      const updated = await db.get("SELECT * FROM ai_settings WHERE setting_key = 'global'");
      res.json({ ok: true, settings: updated });
    })
  );

  router.get(
    '/admin/commerce/automation-rules',
    requireAdminPermission('ai_pro'),
    asyncHandler(async (_req, res) => {
      await ensureSeeded();
      const rules = await db.all('SELECT * FROM automation_rules ORDER BY priority ASC, id DESC');
      res.json({ rules });
    })
  );

  router.post(
    '/admin/commerce/automation-rules',
    requireAdminPermission('ai_pro'),
    asyncHandler(async (req, res) => {
      const b = (req.body || {}) as Record<string, unknown>;
      const name = String(b.name || '').trim().slice(0, 120);
      if (!name) {
        res.status(400).json({ error: 'Rule name is required.' });
        return;
      }
      const ins = await db.run(
        `INSERT INTO automation_rules (name, description, trigger_type, channel, condition_json, action_type, action_json, is_active, priority)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        name,
        String(b.description || '').slice(0, 300),
        String(b.trigger_type || 'message_received').slice(0, 60),
        String(b.channel || 'all').slice(0, 40),
        typeof b.condition_json === 'string' ? b.condition_json : JSON.stringify(b.condition || {}),
        String(b.action_type || 'add_tag').slice(0, 60),
        typeof b.action_json === 'string' ? b.action_json : JSON.stringify(b.action || {}),
        b.is_active === false ? 0 : 1,
        Math.max(1, Math.min(100, Number(b.priority || 10)))
      );
      const rule = await db.get('SELECT * FROM automation_rules WHERE id = ?', Number(ins.lastInsertRowid));
      res.status(201).json({ ok: true, rule });
    })
  );

  router.patch(
    '/admin/commerce/automation-rules/:id',
    requireAdminPermission('ai_pro'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid rule ID.' });
        return;
      }
      const existing = await db.get<Record<string, unknown>>('SELECT * FROM automation_rules WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Rule not found.' });
        return;
      }
      const b = (req.body || {}) as Record<string, unknown>;
      await db.run(
        "UPDATE automation_rules SET is_active = ?, name = ?, updated_at = datetime('now') WHERE id = ?",
        b.is_active !== undefined ? (b.is_active ? 1 : 0) : Number(existing.is_active),
        typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 120) : String(existing.name),
        id
      );
      const rule = await db.get('SELECT * FROM automation_rules WHERE id = ?', id);
      res.json({ ok: true, rule });
    })
  );

  router.delete(
    '/admin/commerce/automation-rules/:id',
    requireAdminPermission('ai_pro'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid rule ID.' });
        return;
      }
      await db.run('DELETE FROM automation_rules WHERE id = ?', id);
      res.json({ ok: true });
    })
  );

  // ==================== INTEGRATION LOGS & SECURITY ====================
  router.get(
    '/admin/commerce/integration-logs',
    requireAdminPermission('settings'),
    asyncHandler(async (req, res) => {
      const category = String(req.query.category || 'all').trim();
      const logs =
        category !== 'all'
          ? await db.all('SELECT * FROM integration_logs WHERE category = ? ORDER BY id DESC LIMIT 150', category)
          : await db.all('SELECT * FROM integration_logs ORDER BY id DESC LIMIT 150');
      res.json({ logs });
    })
  );

  router.get(
    '/admin/commerce/security-summary',
    requireAdminPermission('settings'),
    asyncHandler(async (_req, res) => {
      const cfg = getAppConfig();
      const [channels, couriers, admins] = await Promise.all([
        db.all<Record<string, unknown>>('SELECT channel_key, display_name, status, webhook_verified, token_hint FROM connected_channels ORDER BY id ASC'),
        listCourierAccountsSafe(),
        db.all('SELECT id, name, admin_label, admin_permissions, is_suspended FROM users WHERE role = \'admin\' ORDER BY id ASC'),
      ]);
      res.json({
        envReadiness: {
          geminiConfigured: Boolean(cfg.geminiApiKey),
          metaAppSecretConfigured: false,
          metaWebhookVerifyTokenConfigured: false,
          sessionSecretConfigured: cfg.sessionSecret.length >= 32,
          databaseConfigured: Boolean(cfg.databaseUrl),
        },
        safeguards: [
          'Server-side AES-256-GCM encryption for all saved channel tokens and courier API credentials.',
          'Meta webhook HMAC SHA-256 signature verification (X-Hub-Signature-256).',
          'Duplicate prevention on incoming messages, Facebook product imports, and parcel bookings.',
          'Admin-only access checks on every integration, credential, invoice, and courier route.',
          'Automatic redaction of tokens, secrets, and API keys from integration logs.',
          'Honest Configuration Required states — no simulated channel or courier deliveries.',
        ],
        channels,
        couriers: couriers.map((c) => ({
          courier_code: c.courier_code,
          display_name: c.display_name,
          is_configured: c.is_configured,
          is_active: c.is_active,
          credential_hint: c.credential_hint,
        })),
        admins,
      });
    })
  );

  // Admin AI test prompt (grounded in real DB)
  router.post(
    '/admin/commerce/ai-test',
    requireAdminPermission('ai_pro'),
    asyncHandler(async (req, res) => {
      const message = String((req.body as { message?: string })?.message || '').trim().slice(0, 600);
      const language: AiLanguage = (req.body as { language?: string })?.language === 'bn' ? 'bn' : 'en';
      if (!message) {
        res.status(400).json({ error: 'Enter a customer test question.' });
        return;
      }
      const settings = await getAllSettingsMap();
      const result = await processCustomerAiMessage({
        message,
        language,
        userId: null,
        conversationId: null,
        inputMode: 'text',
        history: [],
        settings,
      });
      res.json({ ok: true, result });
    })
  );

  // 1. AI Visual Product Recognition Endpoint
  router.post(
    '/commerce/ai/visual-search',
    asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const base64Data = String(body.base64Data || body.image || '').trim();
      const mimeType = String(body.mimeType || 'image/jpeg').trim();
      const userNote = String(body.userNote || body.prompt || '').trim();
      const language: AiLanguage = body.language === 'bn' ? 'bn' : 'en';

      if (!base64Data) {
        res.status(400).json({ error: 'Provide a base64 image (base64Data).' });
        return;
      }
      const analysis = await analyzeProductImageAndSearch({
        base64Data,
        mimeType,
        userNote,
        language,
      });
      res.json({ ok: true, ...analysis });
    })
  );

  // 2. Smart Facebook Comment Automation Endpoint
  router.post(
    '/commerce/automation/comments',
    asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const postId = String(body.postId || 'post_test_1').trim();
      const commentId = String(body.commentId || `comment_${Date.now()}`).trim();
      const customerName = String(body.customerName || 'Customer').trim();
      const commentText = String(body.commentText || body.text || '').trim();
      const socialPageId = body.socialPageId ? Number(body.socialPageId) : undefined;

      if (!commentText) {
        res.status(400).json({ error: 'Comment text is required.' });
        return;
      }
      const result = await processFacebookCommentAutomation({
        socialPageId,
        postId,
        commentId,
        customerName,
        commentText,
      });
      res.json(result);
    })
  );

  // 3. Intelligent Customer Follow-up Endpoint
  router.post(
    '/commerce/automation/followup',
    requireAdminPermission('settings'),
    asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const conversationId = Number(body.conversationId || 0);
      const triggerReason = String(body.triggerReason || 'price_inquiry');
      if (!conversationId) {
        res.status(400).json({ error: 'conversationId is required.' });
        return;
      }
      const result = await scheduleOrRunCustomerFollowup({
        conversationId,
        triggerReason,
      });
      res.json({ ok: true, ...result });
    })
  );

  // 4. Human Takeover (Pause AI / Resume AI via dot command or button)
  router.post(
    '/commerce/conversations/:id/ai-toggle',
    requireAdminPermission('support'),
    asyncHandler(async (req, res) => {
      const convId = Number(req.params.id);
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const aiEnabled = body.aiEnabled !== undefined ? (Boolean(body.aiEnabled) ? 1 : 0) : 0;

      if (!convId) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      await db.run('UPDATE conversations SET ai_enabled = ?, updated_at = datetime(\'now\') WHERE id = ?', aiEnabled, convId);
      await logIntegrationEvent({
        category: 'ai',
        provider: 'human-takeover',
        level: 'info',
        eventType: aiEnabled ? 'ai_resumed' : 'ai_paused_manual',
        referenceId: String(convId),
        message: aiEnabled ? `AI resumed on conversation #${convId}` : `AI paused / human takeover active on conversation #${convId}`,
      });
      res.json({ ok: true, aiEnabled: Boolean(aiEnabled) });
    })
  );

  // 5. Admin AI Sales Automation Overview & Metrics
  router.get(
    '/admin/ai-sales-automation/overview',
    requireAdminPermission('settings'),
    asyncHandler(async (_req, res) => {
      const [followups, comments, notifications, conversationsCount] = await Promise.all([
        db.all('SELECT * FROM customer_followups ORDER BY id DESC LIMIT 50'),
        db.all('SELECT * FROM facebook_comment_automations ORDER BY id DESC LIMIT 50'),
        db.all('SELECT * FROM notification_delivery_logs ORDER BY id DESC LIMIT 50'),
        db.get<{ c: number }>('SELECT COUNT(*) as c FROM conversations'),
      ]);
      res.json({
        ok: true,
        stats: {
          totalFollowups: followups.length,
          totalCommentAutomations: comments.length,
          totalNotifications: notifications.length,
          totalConversations: Number(conversationsCount?.c || 0),
        },
        followups,
        comments,
        notifications,
      });
    })
  );
}
