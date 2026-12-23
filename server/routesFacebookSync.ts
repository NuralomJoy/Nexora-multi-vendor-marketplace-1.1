import express from 'express';
import { db } from './db.ts';
import { requireAdminPermission } from './auth.ts';
import {
  approveAndPublishFacebookSyncItem,
  connectFacebookPage,
  disconnectFacebookPage,
  FacebookGraphError,
  getFacebookSyncOverview,
  processFacebookWebhookPayload,
  rejectFacebookSyncItem,
  retryFailedFacebookSyncItem,
  syncFacebookFeedNow,
  updateFacebookConnectionSettings,
  updateFacebookSyncItemDraft,
  verifyFacebookWebhookChallenge,
  verifyFacebookWebhookSignature,
} from './facebookSync.ts';

export interface FacebookSyncRouteDeps {
  asyncHandler: (
    fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>
  ) => express.RequestHandler;
  parsePositiveIntId: (raw: unknown) => number | null;
  invalidatePublicCache: () => void;
}

export function registerFacebookSyncRoutes(router: express.Router, deps: FacebookSyncRouteDeps): void {
  const { asyncHandler, parsePositiveIntId, invalidatePublicCache } = deps;

  // ==================== PUBLIC META PAGE WEBHOOKS (HMAC-SIGNED) ====================
  router.get('/webhooks/facebook', (req, res) => {
    const verification = verifyFacebookWebhookChallenge(req.query as Record<string, unknown>);
    if (!verification.ok) {
      res.status(403).json({ error: verification.error || 'Forbidden' });
      return;
    }
    res.status(200).type('text/plain').send(verification.challenge || '');
  });

  router.post(
    '/webhooks/facebook',
    asyncHandler(async (req, res) => {
      const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
      const sigCheck = verifyFacebookWebhookSignature(rawBody, req.header('x-hub-signature-256'));
      if (!sigCheck.ok) {
        res.status(sigCheck.statusCode).json({ error: sigCheck.error || 'Unauthorized webhook request.' });
        return;
      }

      const payload =
        req.body && typeof req.body === 'object' && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : {};
      const result = await processFacebookWebhookPayload(payload);
      res.status(200).json({ ok: true, ...result });
    })
  );

  // ==================== ADMIN FACEBOOK PRODUCT SYNC ENDPOINTS ====================
  router.get(
    '/admin/facebook/overview',
    requireAdminPermission('products'),
    asyncHandler(async (_req, res) => {
      const overview = await getFacebookSyncOverview();
      res.json(overview);
    })
  );

  router.post(
    '/admin/facebook/connect',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const pageAccessToken = typeof body.pageAccessToken === 'string' ? body.pageAccessToken.trim() : '';
      const pageId = typeof body.pageId === 'string' ? body.pageId.trim() : undefined;
      const defaultStoreId = body.defaultStoreId ? parsePositiveIntId(body.defaultStoreId) : null;
      const autoSyncEnabled = body.autoSyncEnabled !== undefined ? Boolean(body.autoSyncEnabled) : true;

      const connection = await connectFacebookPage({
        pageId,
        pageAccessToken,
        defaultStoreId,
        autoSyncEnabled,
        actorId: req.user!.id,
        actorName: req.user!.name,
      });

      res.json({ ok: true, connection });
    })
  );

  router.post(
    '/admin/facebook/disconnect',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      await disconnectFacebookPage(req.user!.id, req.user!.name);
      res.json({ ok: true });
    })
  );

  router.patch(
    '/admin/facebook/settings',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const autoSyncEnabled = body.autoSyncEnabled !== undefined ? Boolean(body.autoSyncEnabled) : undefined;
      let defaultStoreId: number | null | undefined = undefined;
      if (body.defaultStoreId !== undefined) {
        defaultStoreId =
          body.defaultStoreId === null || body.defaultStoreId === ''
            ? null
            : parsePositiveIntId(body.defaultStoreId);
        if (body.defaultStoreId !== null && body.defaultStoreId !== '' && !defaultStoreId) {
          res.status(400).json({ error: 'Invalid default store ID.' });
          return;
        }
      }

      const connection = await updateFacebookConnectionSettings({
        autoSyncEnabled,
        defaultStoreId,
        actorId: req.user!.id,
        actorName: req.user!.name,
      });
      res.json({ ok: true, connection });
    })
  );

  router.post(
    '/admin/facebook/sync-now',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const limit = body.limit !== undefined ? Number(body.limit) : 10;
      try {
        const result = await syncFacebookFeedNow({
          triggerSource: 'manual',
          limit: Number.isFinite(limit) ? limit : 10,
        });
        res.json({ ok: true, ...result });
      } catch (err) {
        if (err instanceof FacebookGraphError) {
          res.status(err.statusCode).json({
            error: err.message,
            tokenExpired: err.isTokenExpired,
            tokenRevoked: err.isTokenRevoked,
          });
          return;
        }
        throw err;
      }
    })
  );

  router.put(
    '/admin/facebook/items/:id',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const itemId = parsePositiveIntId(req.params.id);
      if (!itemId) {
        res.status(400).json({ error: 'Invalid sync item ID.' });
        return;
      }
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const item = await updateFacebookSyncItemDraft(itemId, body);
      res.json({ ok: true, item });
    })
  );

  router.post(
    '/admin/facebook/items/:id/approve',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const itemId = parsePositiveIntId(req.params.id);
      if (!itemId) {
        res.status(400).json({ error: 'Invalid sync item ID.' });
        return;
      }
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const storeId = body.storeId ? parsePositiveIntId(body.storeId) : null;
      const overrides =
        body.overrides && typeof body.overrides === 'object'
          ? (body.overrides as Record<string, unknown>)
          : undefined;

      const result = await approveAndPublishFacebookSyncItem({
        itemId,
        storeId,
        overrides,
        actorId: req.user!.id,
        actorName: req.user!.name,
      });

      invalidatePublicCache();
      res.status(201).json({ ok: true, ...result });
    })
  );

  router.post(
    '/admin/facebook/items/:id/reject',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const itemId = parsePositiveIntId(req.params.id);
      if (!itemId) {
        res.status(400).json({ error: 'Invalid sync item ID.' });
        return;
      }
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const item = await rejectFacebookSyncItem({
        itemId,
        reason: typeof body.reason === 'string' ? body.reason : undefined,
        actorId: req.user!.id,
        actorName: req.user!.name,
      });
      res.json({ ok: true, item });
    })
  );

  router.post(
    '/admin/facebook/items/:id/retry',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const itemId = parsePositiveIntId(req.params.id);
      if (!itemId) {
        res.status(400).json({ error: 'Invalid sync item ID.' });
        return;
      }
      const result = await retryFailedFacebookSyncItem({
        itemId,
        actorId: req.user!.id,
        actorName: req.user!.name,
      });
      res.json({ ok: true, ...result });
    })
  );

  router.post(
    '/admin/facebook/retry-failed',
    requireAdminPermission('products'),
    asyncHandler(async (req, res) => {
      const failedRows = (await db.all(
        "SELECT id FROM facebook_sync_items WHERE status = 'failed' ORDER BY id ASC LIMIT 25"
      )) as Array<{ id: number }>;

      let recovered = 0;
      let stillFailed = 0;
      for (const row of failedRows) {
        const result = await retryFailedFacebookSyncItem({
          itemId: Number(row.id),
          actorId: req.user!.id,
          actorName: req.user!.name,
        });
        if (result.recovered) recovered++;
        else stillFailed++;
      }

      res.json({
        ok: true,
        attempted: failedRows.length,
        recovered,
        stillFailed,
      });
    })
  );
}
