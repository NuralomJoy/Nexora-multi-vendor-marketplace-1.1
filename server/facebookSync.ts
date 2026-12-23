import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import { db } from './db.ts';
import { getAppConfig } from './env.ts';
import { getSessionSecret, isSafeAssetOrHttpUrl, logActivity } from './auth.ts';
import { broadcastProductEvent } from './realtime.ts';
import {
  saveUploadedFile,
  StorageNotConfiguredError,
  validateImageDimensionsLimit,
  validateImageMagicBytes,
} from './storage.ts';

const META_GRAPH_VERSION = 'v21.0';
const META_GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
const EXTRACTION_MODEL = 'gemini-3.5-flash-lite';
const MAX_DOWNLOAD_IMAGE_BYTES = 5 * 1024 * 1024;
const META_CDN_HOST_RE = /^(?:[a-z0-9-]+\.)*(?:fbcdn\.net|fbsbx\.com|facebook\.com)$/i;

export type FacebookConnectionStatus = 'connected' | 'token_expired' | 'revoked' | 'disconnected';
export type FacebookSyncItemStatus = 'pending' | 'approved' | 'rejected' | 'failed';
export type FacebookConfidence = 'high' | 'medium' | 'low';

export interface FacebookConnectionSummary {
  id: number;
  page_id: string;
  page_name: string;
  page_category: string;
  page_picture_url: string;
  page_link: string;
  status: FacebookConnectionStatus;
  auto_sync_enabled: boolean;
  webhook_subscribed: boolean;
  token_configured: boolean;
  default_store_id: number | null;
  last_checked_at: string;
  last_synced_at: string;
  last_error: string;
  updated_at: string;
}

export interface FacebookPostPayload {
  fb_post_id: string;
  fb_page_id: string;
  fb_post_url: string;
  message: string;
  images: string[];
  created_time: string;
}

export interface ExtractedProductInfo {
  name: string;
  description: string;
  price_bdt: number | null;
  category_id: number | null;
  category_name: string;
  brand: string;
  stock_qty: number | null;
  confidence: FacebookConfidence;
  model_used: string;
  missing_fields: string[];
  raw_json: string;
}

export interface FacebookSyncItemRecord {
  id: number;
  connection_id: number | null;
  fb_page_id: string;
  fb_post_id: string;
  fb_post_url: string;
  post_message: string;
  post_images: string[];
  post_created_time: string;
  extracted_name: string;
  extracted_description: string;
  extracted_price_bdt: number | null;
  extracted_category_id: number | null;
  extracted_category_name: string;
  extracted_brand: string;
  extracted_stock_qty: number | null;
  ai_confidence: FacebookConfidence;
  ai_model_used: string;
  missing_fields: string[];
  status: FacebookSyncItemStatus;
  rejection_reason: string;
  last_error: string;
  retry_count: number;
  published_product_id: number | null;
  published_product_slug?: string;
  reviewed_by: string;
  reviewed_at: string;
  created_at: string;
  updated_at: string;
}

export interface FacebookSyncLogRecord {
  id: number;
  connection_id: number | null;
  trigger_source: string;
  fb_post_id: string;
  status: 'success' | 'partial' | 'failed' | 'skipped';
  items_detected: number;
  items_created: number;
  items_skipped: number;
  items_failed: number;
  error_message: string;
  raw_summary: string;
  created_at: string;
}

export interface FacebookTransport {
  fetchGraphJson: (pathWithQuery: string, options?: { method?: 'GET' | 'POST'; accessToken?: string }) => Promise<Record<string, unknown>>;
  downloadImageBuffer?: (imageUrl: string) => Promise<{ buffer: Buffer; mimeType?: string }>;
}

export class FacebookGraphError extends Error {
  public readonly statusCode: number;
  public readonly graphCode?: number;
  public readonly graphSubcode?: number;
  public readonly isTokenExpired: boolean;
  public readonly isTokenRevoked: boolean;

  constructor(
    message: string,
    options?: {
      statusCode?: number;
      graphCode?: number;
      graphSubcode?: number;
      isTokenExpired?: boolean;
      isTokenRevoked?: boolean;
    }
  ) {
    super(message);
    this.name = 'FacebookGraphError';
    this.statusCode = options?.statusCode ?? 502;
    this.graphCode = options?.graphCode;
    this.graphSubcode = options?.graphSubcode;
    this.isTokenExpired = Boolean(options?.isTokenExpired);
    this.isTokenRevoked = Boolean(options?.isTokenRevoked);
  }
}

function nowUtcString(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function slugifyProduct(input: string): string {
  const base = String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return base || 'nexora-fb-product';
}

function redactSecretLeak(raw: string): string {
  return String(raw || '')
    .replace(/access_token=[^&\s]+/gi, 'access_token=[REDACTED]')
    .replace(/appsecret_proof=[^&\s]+/gi, 'appsecret_proof=[REDACTED]')
    .replace(/\bEAA[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_FB_TOKEN]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_KEY]');
}

export function isAllowedMetaCdnUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) {
      return false;
    }
    return META_CDN_HOST_RE.test(host);
  } catch {
    return false;
  }
}

async function deriveTokenKey(): Promise<Buffer> {
  const secret = await getSessionSecret();
  return crypto.createHash('sha256').update(`nexora-fb-token-aes256gcm-v1:${secret}`).digest();
}

export async function encryptFacebookToken(plaintextToken: string): Promise<string> {
  const clean = String(plaintextToken || '').trim();
  if (!clean) return '';
  const key = await deriveTokenKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export async function decryptFacebookToken(encodedCipher: string): Promise<string | null> {
  const raw = String(encodedCipher || '').trim();
  if (!raw) return null;
  const parts = raw.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const key = await deriveTokenKey();
    const iv = Buffer.from(parts[1], 'hex');
    const tag = Buffer.from(parts[2], 'hex');
    const data = Buffer.from(parts[3], 'hex');
    if (iv.length !== 12 || tag.length !== 16 || data.length === 0) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function buildAppSecretProof(accessToken: string, appSecret: string): string {
  return crypto.createHmac('sha256', appSecret).update(accessToken).digest('hex');
}

function classifyMetaErrorPayload(
  httpStatus: number,
  errPayload?: { message?: string; type?: string; code?: number; error_subcode?: number }
): FacebookGraphError {
  const msg = redactSecretLeak(errPayload?.message || `Meta Graph API request failed (HTTP ${httpStatus}).`);
  const code = typeof errPayload?.code === 'number' ? errPayload.code : undefined;
  const subcode = typeof errPayload?.error_subcode === 'number' ? errPayload.error_subcode : undefined;
  const isExpired =
    code === 190 && (subcode === 463 || subcode === 467 || /expired/i.test(msg)) ||
    /session has expired|token expired/i.test(msg);
  const isRevoked =
    (code === 190 && !isExpired) ||
    code === 102 ||
    code === 458 ||
    code === 460 ||
    httpStatus === 401 ||
    /revoked|not authorized|error validating access token|invalid oauth/i.test(msg);
  return new FacebookGraphError(msg, {
    statusCode: httpStatus === 401 || httpStatus === 403 ? 401 : 502,
    graphCode: code,
    graphSubcode: subcode,
    isTokenExpired: isExpired,
    isTokenRevoked: isRevoked && !isExpired,
  });
}

async function defaultFetchGraphJson(
  pathWithQuery: string,
  options?: { method?: 'GET' | 'POST'; accessToken?: string }
): Promise<Record<string, unknown>> {
  const cleanRel = String(pathWithQuery || '').replace(/^\/+/, '');
  const targetUrl = new URL(`${META_GRAPH_BASE}/${cleanRel}`);
  if (targetUrl.origin !== 'https://graph.facebook.com') {
    throw new FacebookGraphError('Invalid Meta Graph API host.', { statusCode: 400 });
  }
  const token = String(options?.accessToken || '').trim();
  if (token) {
    targetUrl.searchParams.set('access_token', token);
  }

  let lastErr: Error | null = null;
  const method = options?.method || 'GET';

  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(targetUrl.toString(), {
        method,
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || json.error) {
        const errObj = (json.error && typeof json.error === 'object' ? json.error : {}) as {
          message?: string;
          type?: string;
          code?: number;
          error_subcode?: number;
        };
        const graphErr = classifyMetaErrorPayload(res.status, errObj);
        // Never retry expired/revoked tokens or 4xx client errors (except rate limit 429)
        if (graphErr.isTokenExpired || graphErr.isTokenRevoked || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
          throw graphErr;
        }
        lastErr = graphErr;
      } else {
        return json;
      }
    } catch (err) {
      if (err instanceof FacebookGraphError && (err.isTokenExpired || err.isTokenRevoked || err.statusCode === 400)) {
        throw err;
      }
      lastErr = err instanceof Error ? err : new Error(String(err));
    } finally {
      clearTimeout(timeout);
    }

    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
  }

  throw lastErr || new FacebookGraphError('Meta Graph API request timed out or failed.');
}

async function defaultDownloadMetaCdnImage(imageUrl: string): Promise<{ buffer: Buffer; mimeType?: string }> {
  if (!isAllowedMetaCdnUrl(imageUrl)) {
    throw new Error('Blocked non-Meta or unsafe image CDN URL.');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(imageUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Image download failed (HTTP ${res.status}).`);
    }
    const contentLen = Number(res.headers.get('content-length') || 0);
    if (contentLen > MAX_DOWNLOAD_IMAGE_BYTES) {
      throw new Error('Facebook post image exceeds 5 MB limit.');
    }
    const arr = await res.arrayBuffer();
    if (arr.byteLength > MAX_DOWNLOAD_IMAGE_BYTES) {
      throw new Error('Facebook post image exceeds 5 MB limit.');
    }
    return {
      buffer: Buffer.from(arr),
      mimeType: res.headers.get('content-type')?.split(';')[0]?.trim(),
    };
  } finally {
    clearTimeout(timeout);
  }
}

let activeTransport: FacebookTransport = {
  fetchGraphJson: defaultFetchGraphJson,
  downloadImageBuffer: defaultDownloadMetaCdnImage,
};

export function setFacebookTransportForTest(transport: FacebookTransport | null): void {
  activeTransport = transport || {
    fetchGraphJson: defaultFetchGraphJson,
    downloadImageBuffer: defaultDownloadMetaCdnImage,
  };
}

function getTransport(): FacebookTransport {
  return activeTransport;
}

function formatConnectionSummary(row: Record<string, unknown> | undefined): FacebookConnectionSummary | null {
  if (!row) return null;
  return {
    id: Number(row.id),
    page_id: String(row.page_id || ''),
    page_name: String(row.page_name || ''),
    page_category: String(row.page_category || ''),
    page_picture_url: String(row.page_picture_url || ''),
    page_link: String(row.page_link || ''),
    status: (String(row.status || 'disconnected') as FacebookConnectionStatus),
    auto_sync_enabled: Number(row.auto_sync_enabled || 0) === 1,
    webhook_subscribed: Number(row.webhook_subscribed || 0) === 1,
    token_configured: Boolean(String(row.encrypted_access_token || '').trim()),
    default_store_id: row.default_store_id ? Number(row.default_store_id) : null,
    last_checked_at: String(row.last_checked_at || ''),
    last_synced_at: String(row.last_synced_at || ''),
    last_error: String(row.last_error || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function parseJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x || '').trim()).filter(Boolean);
  }
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    if (Array.isArray(parsed)) {
      return parsed.map((x) => String(x || '').trim()).filter(Boolean);
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

function formatSyncItemRow(row: Record<string, unknown>): FacebookSyncItemRecord {
  const rawPrice = row.extracted_price_bdt;
  const rawStock = row.extracted_stock_qty;
  return {
    id: Number(row.id),
    connection_id: row.connection_id !== null && row.connection_id !== undefined ? Number(row.connection_id) : null,
    fb_page_id: String(row.fb_page_id || ''),
    fb_post_id: String(row.fb_post_id || ''),
    fb_post_url: String(row.fb_post_url || ''),
    post_message: String(row.post_message || ''),
    post_images: parseJsonStringArray(row.post_images_json),
    post_created_time: String(row.post_created_time || ''),
    extracted_name: String(row.extracted_name || ''),
    extracted_description: String(row.extracted_description || ''),
    extracted_price_bdt: rawPrice !== null && rawPrice !== undefined && rawPrice !== '' ? Number(rawPrice) : null,
    extracted_category_id:
      row.extracted_category_id !== null && row.extracted_category_id !== undefined && row.extracted_category_id !== ''
        ? Number(row.extracted_category_id)
        : null,
    extracted_category_name: String(row.extracted_category_name || ''),
    extracted_brand: String(row.extracted_brand || ''),
    extracted_stock_qty: rawStock !== null && rawStock !== undefined && rawStock !== '' ? Number(rawStock) : null,
    ai_confidence: (String(row.ai_confidence || 'medium') as FacebookConfidence),
    ai_model_used: String(row.ai_model_used || ''),
    missing_fields: parseJsonStringArray(row.missing_fields_json),
    status: (String(row.status || 'pending') as FacebookSyncItemStatus),
    rejection_reason: String(row.rejection_reason || ''),
    last_error: String(row.last_error || ''),
    retry_count: Number(row.retry_count || 0),
    published_product_id:
      row.published_product_id !== null && row.published_product_id !== undefined ? Number(row.published_product_id) : null,
    published_product_slug: row.published_product_slug ? String(row.published_product_slug) : undefined,
    reviewed_by: String(row.reviewed_by || ''),
    reviewed_at: String(row.reviewed_at || ''),
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

export async function recordFacebookSyncLog(input: {
  connectionId?: number | null;
  triggerSource: string;
  fbPostId?: string;
  status: 'success' | 'partial' | 'failed' | 'skipped';
  itemsDetected?: number;
  itemsCreated?: number;
  itemsSkipped?: number;
  itemsFailed?: number;
  errorMessage?: string;
  rawSummary?: string;
}): Promise<void> {
  try {
    await db.run(
      `INSERT INTO facebook_sync_logs (
        connection_id, trigger_source, fb_post_id, status,
        items_detected, items_created, items_skipped, items_failed,
        error_message, raw_summary
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      input.connectionId ?? null,
      input.triggerSource,
      String(input.fbPostId || '').slice(0, 140),
      input.status,
      Math.max(0, Number(input.itemsDetected || 0)),
      Math.max(0, Number(input.itemsCreated || 0)),
      Math.max(0, Number(input.itemsSkipped || 0)),
      Math.max(0, Number(input.itemsFailed || 0)),
      redactSecretLeak(String(input.errorMessage || '')).slice(0, 500),
      redactSecretLeak(String(input.rawSummary || '')).slice(0, 800)
    );
  } catch (err) {
    console.warn('[NEXORA FB SYNC] Failed to write sync log:', err instanceof Error ? err.message : err);
  }
}

export async function getActiveFacebookConnectionRow(): Promise<Record<string, unknown> | undefined> {
  return db.get(
    `SELECT * FROM facebook_connections
     ORDER BY CASE WHEN status = 'connected' THEN 0 WHEN status IN ('token_expired', 'revoked') THEN 1 ELSE 2 END, id DESC
     LIMIT 1`
  );
}

export async function getFacebookSyncOverview(): Promise<{
  connection: FacebookConnectionSummary | null;
  counts: {
    pending: number;
    approved: number;
    rejected: number;
    failed: number;
    total: number;
  };
  webhookConfig: {
    callbackPath: string;
    verifyTokenConfigured: boolean;
    appSecretConfigured: boolean;
    geminiConfigured: boolean;
  };
  items: FacebookSyncItemRecord[];
  logs: FacebookSyncLogRecord[];
}> {
  const [connRow, itemRows, logRows] = await Promise.all([
    getActiveFacebookConnectionRow(),
    db.all(
      `SELECT fsi.*, p.slug as published_product_slug
       FROM facebook_sync_items fsi
       LEFT JOIN products p ON p.id = fsi.published_product_id
       ORDER BY fsi.id DESC
       LIMIT 200`
    ),
    db.all('SELECT * FROM facebook_sync_logs ORDER BY id DESC LIMIT 100'),
  ]);

  const items = itemRows.map((r) => formatSyncItemRow(r));
  const counts = {
    pending: items.filter((i) => i.status === 'pending').length,
    approved: items.filter((i) => i.status === 'approved').length,
    rejected: items.filter((i) => i.status === 'rejected').length,
    failed: items.filter((i) => i.status === 'failed').length,
    total: items.length,
  };
  const cfg = getAppConfig();

  return {
    connection: formatConnectionSummary(connRow),
    counts,
    webhookConfig: {
      callbackPath: '/api/webhooks/facebook',
      verifyTokenConfigured: false,
      appSecretConfigured: false,
      geminiConfigured: Boolean(cfg.geminiApiKey),
    },
    items,
    logs: logRows.map((l) => ({
      id: Number(l.id),
      connection_id: l.connection_id !== null && l.connection_id !== undefined ? Number(l.connection_id) : null,
      trigger_source: String(l.trigger_source || 'manual'),
      fb_post_id: String(l.fb_post_id || ''),
      status: (String(l.status || 'success') as FacebookSyncLogRecord['status']),
      items_detected: Number(l.items_detected || 0),
      items_created: Number(l.items_created || 0),
      items_skipped: Number(l.items_skipped || 0),
      items_failed: Number(l.items_failed || 0),
      error_message: String(l.error_message || ''),
      raw_summary: String(l.raw_summary || ''),
      created_at: String(l.created_at || ''),
    })),
  };
}

export async function connectFacebookPage(input: {
  pageId?: string;
  pageAccessToken: string;
  defaultStoreId?: number | null;
  autoSyncEnabled?: boolean;
  actorId: number;
  actorName: string;
}): Promise<FacebookConnectionSummary> {
  const token = String(input.pageAccessToken || '').trim();
  const explicitPageId = String(input.pageId || '').trim();
  if (!token || token.length < 16) {
    throw new FacebookGraphError('A valid Meta Page Access Token is required.', { statusCode: 400 });
  }
  if (explicitPageId && !/^[a-zA-Z0-9._-]{3,80}$/.test(explicitPageId)) {
    throw new FacebookGraphError('Facebook Page ID format is invalid.', { statusCode: 400 });
  }

  const transport = getTransport();
  const targetNode = explicitPageId || 'me';
  let pageInfo: Record<string, unknown>;
  try {
    pageInfo = await transport.fetchGraphJson(
      `${targetNode}?fields=id,name,category,link,picture{url}`,
      { method: 'GET', accessToken: token }
    );
  } catch (err) {
    const safeMsg = err instanceof Error ? redactSecretLeak(err.message) : 'Unable to verify Facebook Page token.';
    await recordFacebookSyncLog({
      triggerSource: 'connect',
      status: 'failed',
      errorMessage: safeMsg,
      rawSummary: explicitPageId ? `Page ID: ${explicitPageId}` : 'Page /me lookup',
    });
    throw err instanceof FacebookGraphError ? err : new FacebookGraphError(safeMsg, { statusCode: 401 });
  }

  const verifiedPageId = String(pageInfo.id || explicitPageId || '').trim();
  if (!verifiedPageId) {
    throw new FacebookGraphError('Meta Graph API did not return a Facebook Page ID for this token.', { statusCode: 400 });
  }

  // Attempt best-effort Page Webhook subscription (requires pages_manage_metadata / pages_read_engagement)
  let webhookSubscribed = 0;
  try {
    const subRes = await transport.fetchGraphJson(
      `${verifiedPageId}/subscribed_apps?subscribed_fields=feed`,
      { method: 'POST', accessToken: token }
    );
    if (subRes.success === true) {
      webhookSubscribed = 1;
    }
  } catch {
    webhookSubscribed = 0;
  }

  const pictureUrlRaw =
    pageInfo.picture &&
    typeof pageInfo.picture === 'object' &&
    (pageInfo.picture as { data?: { url?: string } }).data?.url
      ? String((pageInfo.picture as { data?: { url?: string } }).data?.url)
      : '';
  const safePicture = pictureUrlRaw && isSafeAssetOrHttpUrl(pictureUrlRaw) ? pictureUrlRaw : '';
  const safeLink =
    typeof pageInfo.link === 'string' && isSafeAssetOrHttpUrl(pageInfo.link)
      ? pageInfo.link
      : `https://www.facebook.com/${encodeURIComponent(verifiedPageId)}`;

  const encryptedToken = await encryptFacebookToken(token);
  const now = nowUtcString();

  await db.run(
    `INSERT INTO facebook_connections (
      page_id, page_name, page_category, page_picture_url, page_link,
      encrypted_access_token, status, auto_sync_enabled, webhook_subscribed,
      default_store_id, last_checked_at, last_error, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'connected', ?, ?, ?, ?, '', ?)
    ON CONFLICT(page_id) DO UPDATE SET
      page_name = excluded.page_name,
      page_category = excluded.page_category,
      page_picture_url = excluded.page_picture_url,
      page_link = excluded.page_link,
      encrypted_access_token = excluded.encrypted_access_token,
      status = 'connected',
      auto_sync_enabled = excluded.auto_sync_enabled,
      webhook_subscribed = excluded.webhook_subscribed,
      default_store_id = excluded.default_store_id,
      last_checked_at = excluded.last_checked_at,
      last_error = '',
      updated_at = excluded.updated_at`,
    verifiedPageId,
    String(pageInfo.name || `Page ${verifiedPageId}`).slice(0, 140),
    String(pageInfo.category || 'Marketplace Seller').slice(0, 100),
    safePicture,
    safeLink,
    encryptedToken,
    input.autoSyncEnabled === false ? 0 : 1,
    webhookSubscribed,
    input.defaultStoreId ?? null,
    now,
    now
  );

  // Mark older different pages disconnected so one active Page connection drives auto-sync cleanly
  await db.run(
    "UPDATE facebook_connections SET status = 'disconnected', updated_at = ? WHERE page_id != ? AND status != 'disconnected'",
    now,
    verifiedPageId
  );

  const saved = await db.get('SELECT * FROM facebook_connections WHERE page_id = ?', verifiedPageId);
  await recordFacebookSyncLog({
    connectionId: saved ? Number(saved.id) : null,
    triggerSource: 'connect',
    status: 'success',
    rawSummary: `Connected Page "${String(pageInfo.name || verifiedPageId)}" (${verifiedPageId}). Webhook subscribed: ${webhookSubscribed === 1 ? 'yes' : 'pending manual subscription'}.`,
  });
  await logActivity(
    input.actorId,
    input.actorName,
    'admin',
    'FACEBOOK_PAGE_CONNECTED',
    'facebook_connection',
    verifiedPageId,
    `Connected Facebook Page ${String(pageInfo.name || verifiedPageId)}`
  );

  return formatConnectionSummary(saved)!;
}

export async function disconnectFacebookPage(actorId: number, actorName: string): Promise<void> {
  const conn = await getActiveFacebookConnectionRow();
  if (!conn) return;
  const now = nowUtcString();
  await db.run(
    "UPDATE facebook_connections SET encrypted_access_token = '', status = 'disconnected', webhook_subscribed = 0, auto_sync_enabled = 0, updated_at = ? WHERE id = ?",
    now,
    Number(conn.id)
  );
  await logActivity(actorId, actorName, 'admin', 'FACEBOOK_PAGE_DISCONNECTED', 'facebook_connection', String(conn.page_id), 'Disconnected Facebook Page and cleared access token');
}

export async function updateFacebookConnectionSettings(input: {
  autoSyncEnabled?: boolean;
  defaultStoreId?: number | null;
  actorId: number;
  actorName: string;
}): Promise<FacebookConnectionSummary> {
  const conn = await getActiveFacebookConnectionRow();
  if (!conn) {
    throw new FacebookGraphError('No Facebook Page connected yet.', { statusCode: 404 });
  }
  const now = nowUtcString();
  const nextAuto = input.autoSyncEnabled !== undefined ? (input.autoSyncEnabled ? 1 : 0) : Number(conn.auto_sync_enabled || 0);
  const nextStoreId =
    input.defaultStoreId !== undefined
      ? input.defaultStoreId
      : conn.default_store_id
        ? Number(conn.default_store_id)
        : null;
  await db.run(
    'UPDATE facebook_connections SET auto_sync_enabled = ?, default_store_id = ?, updated_at = ? WHERE id = ?',
    nextAuto,
    nextStoreId,
    now,
    Number(conn.id)
  );
  await logActivity(
    input.actorId,
    input.actorName,
    'admin',
    'FACEBOOK_SYNC_SETTINGS_UPDATED',
    'facebook_connection',
    String(conn.page_id),
    `Auto Sync=${nextAuto === 1 ? 'ON' : 'OFF'}`
  );
  const updated = await db.get('SELECT * FROM facebook_connections WHERE id = ?', Number(conn.id));
  return formatConnectionSummary(updated)!;
}

async function handleConnectionTokenFailure(connectionId: number, err: FacebookGraphError): Promise<void> {
  const nextStatus: FacebookConnectionStatus = err.isTokenExpired
    ? 'token_expired'
    : err.isTokenRevoked
      ? 'revoked'
      : 'connected';
  const now = nowUtcString();
  if (nextStatus !== 'connected') {
    await db.run(
      'UPDATE facebook_connections SET status = ?, last_checked_at = ?, last_error = ?, updated_at = ? WHERE id = ?',
      nextStatus,
      now,
      redactSecretLeak(err.message).slice(0, 400),
      now,
      connectionId
    );
  } else {
    await db.run(
      'UPDATE facebook_connections SET last_error = ?, updated_at = ? WHERE id = ?',
      redactSecretLeak(err.message).slice(0, 400),
      now,
      connectionId
    );
  }
}

export function extractImagesFromGraphPost(post: Record<string, unknown>): string[] {
  const urls: string[] = [];
  const pushUrl = (raw: unknown) => {
    const clean = String(raw || '').trim();
    if (!clean || !isSafeAssetOrHttpUrl(clean)) return;
    if (!urls.includes(clean)) urls.push(clean);
  };

  const attachments = post.attachments as { data?: Array<Record<string, unknown>> } | undefined;
  if (attachments && Array.isArray(attachments.data)) {
    for (const att of attachments.data) {
      const sub = att.subattachments as { data?: Array<Record<string, unknown>> } | undefined;
      if (sub && Array.isArray(sub.data) && sub.data.length > 0) {
        for (const item of sub.data) {
          const media = item.media as { image?: { src?: string } } | undefined;
          pushUrl(media?.image?.src);
        }
      }
      const media = att.media as { image?: { src?: string } } | undefined;
      pushUrl(media?.image?.src);
    }
  }
  pushUrl(post.full_picture);
  return urls.slice(0, 10);
}

async function persistFacebookPostImages(rawUrls: string[], fbPostId: string): Promise<string[]> {
  const cleanUrls: string[] = [];
  for (const url of rawUrls.slice(0, 8)) {
    const trimmed = String(url || '').trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('/uploads/products/')) {
      if (!cleanUrls.includes(trimmed)) cleanUrls.push(trimmed);
      continue;
    }
    if (!isSafeAssetOrHttpUrl(trimmed)) continue;

    const transport = getTransport();
    const canDownload = isAllowedMetaCdnUrl(trimmed) || Boolean(transport.downloadImageBuffer && transport.downloadImageBuffer !== defaultDownloadMetaCdnImage);
    if (!canDownload || !transport.downloadImageBuffer) {
      if (!cleanUrls.includes(trimmed)) cleanUrls.push(trimmed);
      continue;
    }

    try {
      const downloaded = await transport.downloadImageBuffer(trimmed);
      const detected = validateImageMagicBytes(downloaded.buffer);
      if (!detected || detected.ext === 'ico') continue;
      const dimCheck = validateImageDimensionsLimit(downloaded.buffer, detected.ext);
      if (!dimCheck.ok) continue;
      const postHash = crypto.createHash('sha1').update(`${fbPostId}:${trimmed}`).digest('hex').slice(0, 12);
      const fileName = `fb-${postHash}.${detected.ext}`;
      const savedUrl = await saveUploadedFile({
        folder: 'products',
        fileName,
        buffer: downloaded.buffer,
        mimeType: detected.mime,
      });
      if (!cleanUrls.includes(savedUrl)) cleanUrls.push(savedUrl);
    } catch (err) {
      if (err instanceof StorageNotConfiguredError) {
        if (!cleanUrls.includes(trimmed)) cleanUrls.push(trimmed);
      } else {
        console.warn('[NEXORA FB IMAGE]', err instanceof Error ? err.message : err);
        if (!cleanUrls.includes(trimmed) && isAllowedMetaCdnUrl(trimmed)) {
          cleanUrls.push(trimmed);
        }
      }
    }
  }
  return cleanUrls;
}

function normalizeBengaliDigits(raw: string): string {
  return String(raw || '').replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
}

function deterministicParseFacebookPost(
  message: string,
  categories: Array<{ id: number; name: string; slug: string }>
): Omit<ExtractedProductInfo, 'model_used' | 'raw_json'> {
  const normalizedMsg = normalizeBengaliDigits(message).trim();
  const lines = normalizedMsg
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Price extraction ONLY when explicitly mentioned with currency / price labels (never invent price!)
  let priceBdt: number | null = null;
  const explicitPricePatterns = [
    /(?:price|dam|দাম|মূল্য|offer\s*price|only)\s*[:=\-]?\s*(?:bdt|tk|taka|৳|টাকা)?\s*([\d,]{2,7})/i,
    /৳\s*([\d,]{2,7})/,
    /([\d,]{2,7})\s*(?:bdt|tk\.?|taka|টাকা)\b/i,
  ];
  for (const re of explicitPricePatterns) {
    const m = normalizedMsg.match(re);
    if (m && m[1]) {
      const val = Number(m[1].replace(/,/g, ''));
      if (Number.isInteger(val) && val >= 10 && val <= 10_000_000) {
        priceBdt = val;
        break;
      }
    }
  }

  // Stock extraction ONLY when explicitly provided (never invent stock!)
  let stockQty: number | null = null;
  const stockMatch =
    normalizedMsg.match(/(?:stock|qty|quantity|available|in\s*stock|স্টক)\s*[:=\-]?\s*(\d{1,5})\s*(?:pcs|pieces|units|টি|পিস)?\b/i) ||
    normalizedMsg.match(/\b(\d{1,4})\s*(?:pcs\s*(?:available|in\s*stock)|টি\s*আছে)\b/i);
  if (stockMatch && stockMatch[1]) {
    const val = Number(stockMatch[1]);
    if (Number.isInteger(val) && val >= 0 && val <= 100_000) {
      stockQty = val;
    }
  }

  // Brand extraction when explicitly tagged
  let brand = '';
  const brandMatch = normalizedMsg.match(/(?:brand|ব্র্যান্ড)\s*[:=\-]\s*([^\n,|]{2,40})/i);
  if (brandMatch && brandMatch[1]) {
    brand = brandMatch[1].trim();
  }

  // Title: first non-hashtag, non-label line
  const firstHeadline =
    lines.find((l) => !/^#|^(?:price|stock|brand|category|dm|order|inbox|call|whatsapp)\s*[:=]/i.test(l)) ||
    lines[0] ||
    '';
  const cleanName = firstHeadline
    .replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\s🔥✨⭐⚡💥✅📌🛒]+/gu, '')
    .replace(/(?:৳\s*[\d,]+|[\d,]+\s*(?:tk|bdt|taka|টাকা))/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 140);

  // Match against existing NEXORA categories by keyword / name
  const lower = normalizedMsg.toLowerCase();
  let matchedCategory: { id: number; name: string } | null = null;
  for (const cat of categories) {
    const cName = cat.name.toLowerCase();
    const tokens = cName.split(/[\s&,/]+/).filter((t) => t.length >= 3);
    if (lower.includes(cName) || tokens.some((t) => lower.includes(t))) {
      matchedCategory = { id: cat.id, name: cat.name };
      break;
    }
  }
  if (!matchedCategory && categories.length > 0) {
    const electronicsHints = /(watch|earbuds|headphone|charger|power\s*bank|speaker|phone|laptop|camera|gadget|usb|bluetooth)/i;
    const fashionHints = /(shirt|panjabi|sharee|saree|dress|shoes|sneaker|jacket|hoodie|bag|kurti|abaya)/i;
    const beautyHints = /(serum|cream|perfume|skincare|lotion|lipstick|facewash)/i;
    const homeHints = /(blender|kettle|lamp|cooker|bedsheet|pillow|kitchen|chair)/i;
    const findBySlugOrName = (kw: string) =>
      categories.find((c) => c.slug.toLowerCase().includes(kw) || c.name.toLowerCase().includes(kw));
    if (electronicsHints.test(lower)) matchedCategory = findBySlugOrName('electr') || findBySlugOrName('gadget') || null;
    else if (fashionHints.test(lower)) matchedCategory = findBySlugOrName('fashion') || findBySlugOrName('cloth') || null;
    else if (beautyHints.test(lower)) matchedCategory = findBySlugOrName('beauty') || findBySlugOrName('health') || null;
    else if (homeHints.test(lower)) matchedCategory = findBySlugOrName('home') || findBySlugOrName('living') || null;
  }

  const missing: string[] = [];
  if (!cleanName) missing.push('name');
  if (priceBdt === null) missing.push('price_bdt');
  if (stockQty === null) missing.push('stock_qty');
  if (!brand) missing.push('brand');
  if (!matchedCategory) missing.push('category');

  const confidence: FacebookConfidence =
    cleanName && priceBdt !== null && matchedCategory
      ? 'high'
      : cleanName && (priceBdt !== null || matchedCategory)
        ? 'medium'
        : 'low';

  return {
    name: cleanName,
    description: message.trim().slice(0, 2500),
    price_bdt: priceBdt,
    category_id: matchedCategory ? matchedCategory.id : null,
    category_name: matchedCategory ? matchedCategory.name : '',
    brand,
    stock_qty: stockQty,
    confidence,
    missing_fields: missing,
  };
}

export async function extractProductFromFacebookPost(input: {
  message: string;
  images: string[];
  postUrl: string;
}): Promise<ExtractedProductInfo> {
  const categories = (await db.all(
    'SELECT id, name, slug FROM categories WHERE is_visible = 1 ORDER BY sort_order ASC, id ASC'
  )) as Array<{ id: number; name: string; slug: string }>;

  const fallback = deterministicParseFacebookPost(input.message, categories);
  const { geminiApiKey } = getAppConfig();
  if (!geminiApiKey || !input.message.trim()) {
    return {
      ...fallback,
      model_used: geminiApiKey ? 'deterministic-empty-caption' : 'deterministic-bd-parser',
      raw_json: JSON.stringify({ fallback }),
    };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const categoryListText = categories.map((c) => `${c.id}: ${c.name}`).join('\n');
    const systemInstruction = [
      'You are a strict e-commerce structured product extractor for NEXORA Bangladesh Marketplace.',
      'Extract product attributes strictly from the given Facebook Page post text.',
      'CRITICAL NON-INVENTION RULES:',
      '1. NEVER invent or guess price_bdt. If no price in BDT/Tk/Taka/৳ is stated in the post, set price_bdt to null.',
      '2. NEVER invent or guess stock_qty. If no stock quantity or piece count is explicitly stated, set stock_qty to null.',
      '3. NEVER invent brand, specifications, or product claims not present in the post.',
      '4. Match category_id ONLY to one of the provided NEXORA category IDs, or null if unclear.',
      '5. Keep description clean and faithful to the original post details.',
    ].join('\n');

    const prompt = [
      `Available NEXORA Categories:\n${categoryListText}`,
      `\nFacebook Post URL: ${input.postUrl}`,
      `\nPost Text:\n${input.message.trim().slice(0, 4000)}`,
    ].join('\n');

    const interaction = await Promise.race([
      ai.interactions.create({
        model: EXTRACTION_MODEL,
        input: prompt,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              name: { type: ['string', 'null'] },
              description: { type: ['string', 'null'] },
              price_bdt: { type: ['integer', 'null'] },
              category_id: { type: ['integer', 'null'] },
              brand: { type: ['string', 'null'] },
              stock_qty: { type: ['integer', 'null'] },
              confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            },
            required: ['name', 'description', 'price_bdt', 'category_id', 'brand', 'stock_qty', 'confidence'],
          },
        },
      } as Parameters<typeof ai.interactions.create>[0]),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Gemini extraction timeout')), 20_000)),
    ]);

    const rawText = (interaction as { output_text?: string }).output_text?.trim() || '';
    if (!rawText) throw new Error('Empty Gemini output');
    const parsed = JSON.parse(rawText) as {
      name?: string | null;
      description?: string | null;
      price_bdt?: number | null;
      category_id?: number | null;
      brand?: string | null;
      stock_qty?: number | null;
      confidence?: FacebookConfidence;
    };

    const matchedCat = parsed.category_id
      ? categories.find((c) => c.id === Number(parsed.category_id)) || null
      : null;

    // Cross-verify numeric fields: Gemini cannot invent numbers if regex confirms absent, and must be finite integers
    const parsedPrice =
      typeof parsed.price_bdt === 'number' && Number.isFinite(parsed.price_bdt) && parsed.price_bdt >= 10
        ? Math.round(parsed.price_bdt)
        : fallback.price_bdt;
    const parsedStock =
      typeof parsed.stock_qty === 'number' && Number.isFinite(parsed.stock_qty) && parsed.stock_qty >= 0
        ? Math.floor(parsed.stock_qty)
        : fallback.stock_qty;

    const cleanName = String(parsed.name || fallback.name || '').trim().slice(0, 140);
    const cleanDesc = String(parsed.description || fallback.description || input.message).trim().slice(0, 2500);
    const cleanBrand = String(parsed.brand || fallback.brand || '').trim().slice(0, 80);
    const finalCatId = matchedCat ? matchedCat.id : fallback.category_id;
    const finalCatName = matchedCat ? matchedCat.name : fallback.category_name;

    const missing: string[] = [];
    if (!cleanName) missing.push('name');
    if (parsedPrice === null) missing.push('price_bdt');
    if (parsedStock === null) missing.push('stock_qty');
    if (!cleanBrand) missing.push('brand');
    if (!finalCatId) missing.push('category');

    return {
      name: cleanName,
      description: cleanDesc,
      price_bdt: parsedPrice,
      category_id: finalCatId,
      category_name: finalCatName,
      brand: cleanBrand,
      stock_qty: parsedStock,
      confidence: parsed.confidence || fallback.confidence,
      model_used: EXTRACTION_MODEL,
      missing_fields: missing,
      raw_json: rawText.slice(0, 6000),
    };
  } catch (err) {
    return {
      ...fallback,
      model_used: 'deterministic-fallback',
      raw_json: JSON.stringify({
        fallback,
        geminiError: err instanceof Error ? err.message : 'Extraction fallback used',
      }),
    };
  }
}

export async function ingestFacebookPost(input: {
  connectionId?: number | null;
  post: FacebookPostPayload;
  triggerSource: string;
}): Promise<{ outcome: 'created' | 'skipped_duplicate' | 'failed'; item?: FacebookSyncItemRecord; error?: string }> {
  const cleanPostId = String(input.post.fb_post_id || '').trim();
  if (!cleanPostId) {
    return { outcome: 'failed', error: 'Missing Facebook post ID.' };
  }

  // Duplicate check across both queued sync items AND published catalog products
  const [existingSync, existingProd] = await Promise.all([
    db.get<Record<string, unknown>>('SELECT * FROM facebook_sync_items WHERE fb_post_id = ? LIMIT 1', cleanPostId),
    db.get<{ id: number }>('SELECT id FROM products WHERE fb_post_id = ? LIMIT 1', cleanPostId),
  ]);

  if (existingSync) {
    if (String(existingSync.status) !== 'failed') {
      return { outcome: 'skipped_duplicate', item: formatSyncItemRow(existingSync) };
    }
    // Existing failed item will be updated on retry rather than inserting duplicate
  }
  if (existingProd) {
    return { outcome: 'skipped_duplicate' };
  }

  const now = nowUtcString();
  const message = String(input.post.message || '').trim();
  const postUrl =
    input.post.fb_post_url && isSafeAssetOrHttpUrl(input.post.fb_post_url)
      ? input.post.fb_post_url
      : `https://www.facebook.com/${encodeURIComponent(cleanPostId)}`;

  if (!message && input.post.images.length === 0) {
    const errMsg = 'Post contains no text caption or images to extract a product.';
    if (existingSync) {
      await db.run(
        "UPDATE facebook_sync_items SET status = 'failed', last_error = ?, retry_count = retry_count + 1, updated_at = ? WHERE id = ?",
        errMsg,
        now,
        Number(existingSync.id)
      );
      const updated = await db.get('SELECT * FROM facebook_sync_items WHERE id = ?', Number(existingSync.id));
      return { outcome: 'failed', item: updated ? formatSyncItemRow(updated) : undefined, error: errMsg };
    }
    const ins = await db.run(
      `INSERT INTO facebook_sync_items (
        connection_id, fb_page_id, fb_post_id, fb_post_url, post_message, post_images_json,
        post_created_time, status, last_error, retry_count, updated_at
      ) VALUES (?, ?, ?, ?, '', '[]', ?, 'failed', ?, 0, ?)`,
      input.connectionId ?? null,
      String(input.post.fb_page_id || ''),
      cleanPostId,
      postUrl,
      String(input.post.created_time || ''),
      errMsg,
      now
    );
    const created = await db.get('SELECT * FROM facebook_sync_items WHERE id = ?', Number(ins.lastInsertRowid));
    return { outcome: 'failed', item: created ? formatSyncItemRow(created) : undefined, error: errMsg };
  }

  try {
    const persistedImages = await persistFacebookPostImages(input.post.images, cleanPostId);
    const extracted = await extractProductFromFacebookPost({
      message,
      images: persistedImages,
      postUrl,
    });

    if (persistedImages.length === 0 && input.post.images.length === 0 && !extracted.name) {
      throw new Error('Could not extract a product name or valid product images from this post.');
    }

    if (existingSync) {
      await db.run(
        `UPDATE facebook_sync_items
         SET fb_post_url = ?, post_message = ?, post_images_json = ?, post_created_time = ?,
             extracted_name = ?, extracted_description = ?, extracted_price_bdt = ?,
             extracted_category_id = ?, extracted_category_name = ?, extracted_brand = ?,
             extracted_stock_qty = ?, ai_confidence = ?, ai_model_used = ?,
             missing_fields_json = ?, extraction_raw_json = ?,
             status = 'pending', last_error = '', updated_at = ?
         WHERE id = ?`,
        postUrl,
        message,
        JSON.stringify(persistedImages),
        String(input.post.created_time || ''),
        extracted.name,
        extracted.description,
        extracted.price_bdt,
        extracted.category_id,
        extracted.category_name,
        extracted.brand,
        extracted.stock_qty,
        extracted.confidence,
        extracted.model_used,
        JSON.stringify(extracted.missing_fields),
        extracted.raw_json,
        now,
        Number(existingSync.id)
      );
      const updated = await db.get('SELECT * FROM facebook_sync_items WHERE id = ?', Number(existingSync.id));
      return { outcome: 'created', item: updated ? formatSyncItemRow(updated) : undefined };
    }

    const ins = await db.run(
      `INSERT INTO facebook_sync_items (
        connection_id, fb_page_id, fb_post_id, fb_post_url, post_message, post_images_json,
        post_created_time, extracted_name, extracted_description, extracted_price_bdt,
        extracted_category_id, extracted_category_name, extracted_brand, extracted_stock_qty,
        ai_confidence, ai_model_used, missing_fields_json, extraction_raw_json,
        status, last_error, retry_count, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', 0, ?)`,
      input.connectionId ?? null,
      String(input.post.fb_page_id || ''),
      cleanPostId,
      postUrl,
      message,
      JSON.stringify(persistedImages),
      String(input.post.created_time || ''),
      extracted.name,
      extracted.description,
      extracted.price_bdt,
      extracted.category_id,
      extracted.category_name,
      extracted.brand,
      extracted.stock_qty,
      extracted.confidence,
      extracted.model_used,
      JSON.stringify(extracted.missing_fields),
      extracted.raw_json,
      now
    );

    const created = await db.get('SELECT * FROM facebook_sync_items WHERE id = ?', Number(ins.lastInsertRowid));
    return { outcome: 'created', item: created ? formatSyncItemRow(created) : undefined };
  } catch (err) {
    const errMsg = redactSecretLeak(err instanceof Error ? err.message : String(err)).slice(0, 450);
    if (existingSync) {
      await db.run(
        "UPDATE facebook_sync_items SET status = 'failed', last_error = ?, retry_count = retry_count + 1, updated_at = ? WHERE id = ?",
        errMsg,
        now,
        Number(existingSync.id)
      );
      const updated = await db.get('SELECT * FROM facebook_sync_items WHERE id = ?', Number(existingSync.id));
      return { outcome: 'failed', item: updated ? formatSyncItemRow(updated) : undefined, error: errMsg };
    }
    const ins = await db.run(
      `INSERT INTO facebook_sync_items (
        connection_id, fb_page_id, fb_post_id, fb_post_url, post_message, post_images_json,
        post_created_time, status, last_error, retry_count, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'failed', ?, 0, ?)`,
      input.connectionId ?? null,
      String(input.post.fb_page_id || ''),
      cleanPostId,
      postUrl,
      message,
      JSON.stringify(input.post.images || []),
      String(input.post.created_time || ''),
      errMsg,
      now
    );
    const created = await db.get('SELECT * FROM facebook_sync_items WHERE id = ?', Number(ins.lastInsertRowid));
    return { outcome: 'failed', item: created ? formatSyncItemRow(created) : undefined, error: errMsg };
  }
}

export async function syncFacebookFeedNow(input: {
  triggerSource?: 'manual' | 'auto_poll' | 'webhook';
  limit?: number;
}): Promise<{
  detected: number;
  created: number;
  skipped: number;
  failed: number;
  items: FacebookSyncItemRecord[];
}> {
  const conn = await getActiveFacebookConnectionRow();
  if (!conn || String(conn.status) === 'disconnected') {
    throw new FacebookGraphError('No Facebook Page is currently connected.', { statusCode: 400 });
  }
  const connId = Number(conn.id);
  const pageId = String(conn.page_id || '');
  const token = await decryptFacebookToken(String(conn.encrypted_access_token || ''));
  if (!token) {
    await db.run(
      "UPDATE facebook_connections SET status = 'token_expired', last_error = 'Missing or unreadable Page Access Token. Reconnect Facebook Page.', updated_at = ? WHERE id = ?",
      nowUtcString(),
      connId
    );
    throw new FacebookGraphError('Facebook Page Access Token is missing or invalid. Please reconnect the Page.', {
      statusCode: 401,
      isTokenExpired: true,
    });
  }

  const limit = Math.min(25, Math.max(1, Number(input.limit || 10)));
  const transport = getTransport();
  let feedRes: Record<string, unknown>;
  try {
    feedRes = await transport.fetchGraphJson(
      `${encodeURIComponent(pageId)}/feed?fields=id,message,created_time,permalink_url,full_picture,attachments{media,subattachments,type,url}&limit=${limit}`,
      { method: 'GET', accessToken: token }
    );
  } catch (err) {
    if (err instanceof FacebookGraphError) {
      await handleConnectionTokenFailure(connId, err);
    }
    const errMsg = err instanceof Error ? redactSecretLeak(err.message) : 'Failed to fetch Facebook Page feed.';
    await recordFacebookSyncLog({
      connectionId: connId,
      triggerSource: input.triggerSource || 'manual',
      status: 'failed',
      errorMessage: errMsg,
      rawSummary: `Page ${pageId} feed sync failed`,
    });
    throw err;
  }

  const rawPosts = Array.isArray(feedRes.data) ? (feedRes.data as Array<Record<string, unknown>>) : [];
  let created = 0;
  let skipped = 0;
  let failed = 0;
  const createdItems: FacebookSyncItemRecord[] = [];

  for (const raw of rawPosts) {
    const postId = String(raw.id || '').trim();
    if (!postId) continue;
    const postPayload: FacebookPostPayload = {
      fb_post_id: postId,
      fb_page_id: pageId,
      fb_post_url: String(raw.permalink_url || `https://www.facebook.com/${encodeURIComponent(postId)}`),
      message: String(raw.message || '').trim(),
      images: extractImagesFromGraphPost(raw),
      created_time: String(raw.created_time || ''),
    };
    const res = await ingestFacebookPost({
      connectionId: connId,
      post: postPayload,
      triggerSource: input.triggerSource || 'manual',
    });
    if (res.outcome === 'created') {
      created++;
      if (res.item) createdItems.push(res.item);
    } else if (res.outcome === 'skipped_duplicate') {
      skipped++;
    } else {
      failed++;
    }
  }

  const now = nowUtcString();
  await db.run(
    "UPDATE facebook_connections SET status = 'connected', last_checked_at = ?, last_synced_at = ?, last_error = '', updated_at = ? WHERE id = ?",
    now,
    now,
    now,
    connId
  );

  await recordFacebookSyncLog({
    connectionId: connId,
    triggerSource: input.triggerSource || 'manual',
    status: failed > 0 && created === 0 ? 'failed' : failed > 0 ? 'partial' : 'success',
    itemsDetected: rawPosts.length,
    itemsCreated: created,
    itemsSkipped: skipped,
    itemsFailed: failed,
    rawSummary: `Synced Page ${pageId}: detected=${rawPosts.length}, created=${created}, skipped=${skipped}, failed=${failed}`,
  });

  return {
    detected: rawPosts.length,
    created,
    skipped,
    failed,
    items: createdItems,
  };
}

export function verifyFacebookWebhookChallenge(_query: Record<string, unknown>): {
  ok: boolean;
  challenge?: string;
  error?: string;
} {
  return { ok: false, error: 'Webhook verification token is not configured (credentials removed).' };
}

export function verifyFacebookWebhookSignature(
  _rawBody: Buffer | undefined,
  _signatureHeader: string | undefined
): { ok: boolean; statusCode: number; error?: string } {
  return {
    ok: false,
    statusCode: 503,
    error: 'META_APP_SECRET is not configured on the server (credentials removed).',
  };
}

export async function processFacebookWebhookPayload(payload: Record<string, unknown>): Promise<{
  processed: number;
  created: number;
  skipped: number;
  failed: number;
}> {
  if (String(payload.object || '') !== 'page' || !Array.isArray(payload.entry)) {
    return { processed: 0, created: 0, skipped: 0, failed: 0 };
  }

  let processed = 0;
  let created = 0;
  let skipped = 0;
  let failed = 0;

  for (const entry of payload.entry as Array<Record<string, unknown>>) {
    const pageId = String(entry.id || '').trim();
    if (!pageId || !Array.isArray(entry.changes)) continue;

    const conn = await db.get<Record<string, unknown>>(
      'SELECT * FROM facebook_connections WHERE page_id = ? LIMIT 1',
      pageId
    );
    if (!conn || String(conn.status) === 'disconnected' || Number(conn.auto_sync_enabled || 0) !== 1) {
      await recordFacebookSyncLog({
        connectionId: conn ? Number(conn.id) : null,
        triggerSource: 'webhook',
        status: 'skipped',
        rawSummary: `Ignored webhook for page ${pageId} (${!conn ? 'unconnected' : Number(conn.auto_sync_enabled || 0) !== 1 ? 'auto-sync paused' : 'disconnected'})`,
      });
      continue;
    }

    const connId = Number(conn.id);
    const decryptedToken = await decryptFacebookToken(String(conn.encrypted_access_token || ''));

    for (const change of entry.changes as Array<Record<string, unknown>>) {
      if (String(change.field || '') !== 'feed') continue;
      const val = (change.value && typeof change.value === 'object' ? change.value : {}) as Record<string, unknown>;
      const verb = String(val.verb || 'add').toLowerCase();
      const itemType = String(val.item || 'post').toLowerCase();

      // Only handle new or edited Page feed posts/photos (skip comments/likes/removals)
      if (!['add', 'edited'].includes(verb) || ['comment', 'reaction', 'like'].includes(itemType)) {
        continue;
      }

      const postId = String(val.post_id || '').trim();
      if (!postId) continue;
      processed++;

      let postMessage = String(val.message || '').trim();
      let postImages: string[] = [];
      if (Array.isArray(val.photos)) {
        for (const p of val.photos) {
          if (typeof p === 'string' && isSafeAssetOrHttpUrl(p)) postImages.push(p);
        }
      }
      if (typeof val.photo_url === 'string' && isSafeAssetOrHttpUrl(val.photo_url)) {
        postImages.push(val.photo_url);
      }
      if (typeof val.link === 'string' && /\.(?:jpg|jpeg|png|webp)(?:\?|$)/i.test(val.link) && isSafeAssetOrHttpUrl(val.link)) {
        postImages.push(val.link);
      }
      let postUrl =
        typeof val.permalink_url === 'string' && isSafeAssetOrHttpUrl(val.permalink_url)
          ? val.permalink_url
          : `https://www.facebook.com/${encodeURIComponent(postId)}`;
      let createdTime = val.created_time ? new Date(Number(val.created_time) * 1000).toISOString() : '';

      // Enrich full attachments/text from Meta Graph API if Page token is active
      if (decryptedToken && String(conn.status) === 'connected') {
        try {
          const graphPost = await getTransport().fetchGraphJson(
            `${encodeURIComponent(postId)}?fields=id,message,created_time,permalink_url,full_picture,attachments{media,subattachments,type,url}`,
            { method: 'GET', accessToken: decryptedToken }
          );
          if (typeof graphPost.message === 'string' && graphPost.message.trim()) {
            postMessage = graphPost.message.trim();
          }
          if (typeof graphPost.permalink_url === 'string' && isSafeAssetOrHttpUrl(graphPost.permalink_url)) {
            postUrl = graphPost.permalink_url;
          }
          if (typeof graphPost.created_time === 'string' && graphPost.created_time) {
            createdTime = graphPost.created_time;
          }
          const graphImages = extractImagesFromGraphPost(graphPost);
          if (graphImages.length > 0) {
            postImages = graphImages;
          }
        } catch (err) {
          if (err instanceof FacebookGraphError && (err.isTokenExpired || err.isTokenRevoked)) {
            await handleConnectionTokenFailure(connId, err);
            await recordFacebookSyncLog({
              connectionId: connId,
              triggerSource: 'webhook',
              fbPostId: postId,
              status: 'failed',
              itemsDetected: 1,
              itemsFailed: 1,
              errorMessage: err.message,
            });
          }
        }
      }

      const res = await ingestFacebookPost({
        connectionId: connId,
        post: {
          fb_post_id: postId,
          fb_page_id: pageId,
          fb_post_url: postUrl,
          message: postMessage,
          images: Array.from(new Set(postImages)),
          created_time: createdTime,
        },
        triggerSource: 'webhook',
      });

      if (res.outcome === 'created') created++;
      else if (res.outcome === 'skipped_duplicate') skipped++;
      else failed++;

      await recordFacebookSyncLog({
        connectionId: connId,
        triggerSource: 'webhook',
        fbPostId: postId,
        status: res.outcome === 'failed' ? 'failed' : res.outcome === 'skipped_duplicate' ? 'skipped' : 'success',
        itemsDetected: 1,
        itemsCreated: res.outcome === 'created' ? 1 : 0,
        itemsSkipped: res.outcome === 'skipped_duplicate' ? 1 : 0,
        itemsFailed: res.outcome === 'failed' ? 1 : 0,
        errorMessage: res.error || '',
        rawSummary: `Webhook feed ${verb} for ${postId}`,
      });
    }
  }

  return { processed, created, skipped, failed };
}

export async function updateFacebookSyncItemDraft(
  itemId: number,
  body: Record<string, unknown>
): Promise<FacebookSyncItemRecord> {
  const existing = await db.get<Record<string, unknown>>('SELECT * FROM facebook_sync_items WHERE id = ?', itemId);
  if (!existing) {
    throw new FacebookGraphError('Facebook sync item not found.', { statusCode: 404 });
  }
  if (String(existing.status) === 'approved') {
    throw new FacebookGraphError('Approved items are already published; edit the product directly in Catalog.', {
      statusCode: 409,
    });
  }

  const nextName =
    body.extracted_name !== undefined
      ? String(body.extracted_name || '').trim().slice(0, 140)
      : String(existing.extracted_name || '');
  const nextDesc =
    body.extracted_description !== undefined
      ? String(body.extracted_description || '').trim().slice(0, 4000)
      : String(existing.extracted_description || '');
  const nextBrand =
    body.extracted_brand !== undefined
      ? String(body.extracted_brand || '').trim().slice(0, 80)
      : String(existing.extracted_brand || '');

  let nextPrice: number | null =
    existing.extracted_price_bdt !== null && existing.extracted_price_bdt !== undefined
      ? Number(existing.extracted_price_bdt)
      : null;
  if (body.extracted_price_bdt !== undefined) {
    if (body.extracted_price_bdt === null || body.extracted_price_bdt === '') {
      nextPrice = null;
    } else {
      const parsed = Math.round(Number(body.extracted_price_bdt));
      if (!Number.isFinite(parsed) || parsed < 1) {
        throw new FacebookGraphError('Price in BDT must be a valid positive number.', { statusCode: 400 });
      }
      nextPrice = parsed;
    }
  }

  let nextStock: number | null =
    existing.extracted_stock_qty !== null && existing.extracted_stock_qty !== undefined
      ? Number(existing.extracted_stock_qty)
      : null;
  if (body.extracted_stock_qty !== undefined) {
    if (body.extracted_stock_qty === null || body.extracted_stock_qty === '') {
      nextStock = null;
    } else {
      const parsed = Math.floor(Number(body.extracted_stock_qty));
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new FacebookGraphError('Stock quantity cannot be negative.', { statusCode: 400 });
      }
      nextStock = parsed;
    }
  }

  let nextCategoryId = existing.extracted_category_id ? Number(existing.extracted_category_id) : null;
  let nextCategoryName = String(existing.extracted_category_name || '');
  if (body.extracted_category_id !== undefined) {
    if (!body.extracted_category_id) {
      nextCategoryId = null;
      nextCategoryName = '';
    } else {
      const cat = await db.get<{ id: number; name: string }>(
        'SELECT id, name FROM categories WHERE id = ?',
        Number(body.extracted_category_id)
      );
      if (!cat) {
        throw new FacebookGraphError('Selected category does not exist.', { statusCode: 400 });
      }
      nextCategoryId = cat.id;
      nextCategoryName = cat.name;
    }
  }

  let nextImages = parseJsonStringArray(existing.post_images_json);
  if (Array.isArray(body.post_images)) {
    const cleaned: string[] = [];
    for (const u of body.post_images) {
      const s = String(u || '').trim();
      if (!s || !isSafeAssetOrHttpUrl(s)) continue;
      if (!cleaned.includes(s)) cleaned.push(s);
    }
    nextImages = cleaned.slice(0, 10);
  }

  const missing: string[] = [];
  if (!nextName) missing.push('name');
  if (nextPrice === null) missing.push('price_bdt');
  if (nextStock === null) missing.push('stock_qty');
  if (!nextBrand) missing.push('brand');
  if (!nextCategoryId) missing.push('category');

  const now = nowUtcString();
  await db.run(
    `UPDATE facebook_sync_items
     SET extracted_name = ?, extracted_description = ?, extracted_price_bdt = ?,
         extracted_category_id = ?, extracted_category_name = ?, extracted_brand = ?,
         extracted_stock_qty = ?, post_images_json = ?, missing_fields_json = ?,
         updated_at = ?
     WHERE id = ?`,
    nextName,
    nextDesc,
    nextPrice,
    nextCategoryId,
    nextCategoryName,
    nextBrand,
    nextStock,
    JSON.stringify(nextImages),
    JSON.stringify(missing),
    now,
    itemId
  );

  const updated = await db.get('SELECT * FROM facebook_sync_items WHERE id = ?', itemId);
  return formatSyncItemRow(updated!);
}

export async function approveAndPublishFacebookSyncItem(input: {
  itemId: number;
  storeId?: number | null;
  overrides?: Record<string, unknown>;
  actorId: number;
  actorName: string;
}): Promise<{ item: FacebookSyncItemRecord; product: Record<string, unknown> }> {
  if (input.overrides && Object.keys(input.overrides).length > 0) {
    await updateFacebookSyncItemDraft(input.itemId, input.overrides);
  }

  let createdProductId = 0;
  let targetStoreId = 0;

  await db.transaction(async (tx) => {
    const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const item = await tx.get<Record<string, unknown>>(
      `SELECT * FROM facebook_sync_items WHERE id = ?${lockClause}`,
      input.itemId
    );
    if (!item) {
      throw new FacebookGraphError('Facebook sync item not found.', { statusCode: 404 });
    }
    if (String(item.status) === 'approved' && item.published_product_id) {
      throw new FacebookGraphError('This Facebook post has already been approved and published.', { statusCode: 409 });
    }

    const fbPostId = String(item.fb_post_id || '').trim();
    const dupProd = await tx.get<{ id: number }>(
      'SELECT id FROM products WHERE fb_post_id = ? LIMIT 1',
      fbPostId
    );
    if (dupProd) {
      throw new FacebookGraphError(`A marketplace product (#${dupProd.id}) already exists for Facebook post ${fbPostId}.`, {
        statusCode: 409,
      });
    }

    const name = String(item.extracted_name || '').trim();
    const description = String(item.extracted_description || item.post_message || '').trim();
    const priceBdt =
      item.extracted_price_bdt !== null && item.extracted_price_bdt !== undefined
        ? Number(item.extracted_price_bdt)
        : null;
    const categoryId = item.extracted_category_id ? Number(item.extracted_category_id) : null;
    const brand = String(item.extracted_brand || '').trim() || 'Generic';
    const stockQty =
      item.extracted_stock_qty !== null && item.extracted_stock_qty !== undefined
        ? Math.max(0, Math.floor(Number(item.extracted_stock_qty)))
        : 0;
    const images = parseJsonStringArray(item.post_images_json);

    if (!name) {
      throw new FacebookGraphError('Product name is required before approval.', { statusCode: 400 });
    }
    if (priceBdt === null || !Number.isFinite(priceBdt) || priceBdt <= 0) {
      throw new FacebookGraphError(
        'Price in BDT was not found in the Facebook post. Enter the exact selling price before approving.',
        { statusCode: 400 }
      );
    }
    if (!categoryId) {
      throw new FacebookGraphError('Select a marketplace category before approving.', { statusCode: 400 });
    }

    const catRow = await tx.get<{ id: number; name: string }>(
      'SELECT id, name FROM categories WHERE id = ?',
      categoryId
    );
    if (!catRow) {
      throw new FacebookGraphError('Selected category is invalid.', { statusCode: 400 });
    }

    const connRow = item.connection_id
      ? await tx.get<{ default_store_id: number | null }>(
          'SELECT default_store_id FROM facebook_connections WHERE id = ?',
          Number(item.connection_id)
        )
      : undefined;

    const preferredStoreId = input.storeId || connRow?.default_store_id || null;
    let storeRow = preferredStoreId
      ? await tx.get<{ id: number; owner_user_id: number }>(
          "SELECT id, owner_user_id FROM stores WHERE id = ? AND status = 'active'",
          Number(preferredStoreId)
        )
      : undefined;
    if (!storeRow) {
      storeRow = await tx.get<{ id: number; owner_user_id: number }>(
        "SELECT id, owner_user_id FROM stores WHERE status = 'active' ORDER BY id ASC LIMIT 1"
      );
    }
    if (!storeRow) {
      const slug = `nexora-official-${Date.now().toString(36)}`;
      const insStore = await tx.run(
        "INSERT INTO stores (owner_user_id, name, slug, description, division, district, verified, status, rating_avg) VALUES (?, 'NEXORA Official', ?, 'Official NEXORA Marketplace Store', 'Dhaka', 'Dhaka', 1, 'active', 0)",
        input.actorId,
        slug
      );
      storeRow = { id: Number(insStore.lastInsertRowid), owner_user_id: input.actorId };
    }

    targetStoreId = storeRow.id;
    const roundedPrice = Math.round(priceBdt);
    const mainImage = images[0] || '';
    const slug = `${slugifyProduct(name)}-${Date.now().toString(36)}`;
    const freeDelivery = roundedPrice >= 3000 ? 1 : 0;

    const insProd = await tx.run(
      `INSERT INTO products (
        seller_id, store_id, category_id, subcategory, name, slug, brand, description,
        specifications_json, reference_price, selling_price, discount_percent, free_delivery, condition,
        stock_qty, image_url, gallery_json, variants_json, status, verification_status,
        source_reference, fb_post_id, is_new_arrival, is_featured
      ) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, 0, ?, 'new', ?, ?, ?, '["Standard"]', 'approved', 'verified_reference', ?, ?, 1, 1)`,
      storeRow.owner_user_id,
      storeRow.id,
      catRow.id,
      name,
      slug,
      brand,
      description || name,
      JSON.stringify({ Source: 'Facebook Page Sync', 'Facebook Post': String(item.fb_post_url || '') }),
      roundedPrice,
      roundedPrice,
      freeDelivery,
      stockQty,
      mainImage,
      JSON.stringify(images),
      String(item.fb_post_url || ''),
      fbPostId
    );
    createdProductId = Number(insProd.lastInsertRowid);

    const now = nowUtcString();
    await tx.run(
      `UPDATE facebook_sync_items
       SET status = 'approved', published_product_id = ?, reviewed_by = ?, reviewed_at = ?,
           last_error = '', updated_at = ?
       WHERE id = ?`,
      createdProductId,
      input.actorName,
      now,
      now,
      input.itemId
    );
  });

  const [updatedItemRow, publishedProduct] = await Promise.all([
    db.get<Record<string, unknown>>(
      `SELECT fsi.*, p.slug as published_product_slug
       FROM facebook_sync_items fsi
       LEFT JOIN products p ON p.id = fsi.published_product_id
       WHERE fsi.id = ?`,
      input.itemId
    ),
    db.get<Record<string, unknown>>(
      `SELECT p.*, c.name as category_name, c.slug as category_slug,
              s.name as store_name, s.slug as store_slug, s.verified as store_verified
       FROM products p
       JOIN categories c ON c.id = p.category_id
       JOIN stores s ON s.id = p.store_id
       WHERE p.id = ?`,
      createdProductId
    ),
  ]);

  if (publishedProduct) {
    broadcastProductEvent(
      'product:created',
      { product: publishedProduct },
      { status: 'approved', storeId: targetStoreId }
    );
  }
  await logActivity(
    input.actorId,
    input.actorName,
    'admin',
    'FACEBOOK_PRODUCT_PUBLISHED',
    'product',
    String(createdProductId),
    `Approved & published Facebook post ${updatedItemRow?.fb_post_id || ''}`
  );
  await recordFacebookSyncLog({
    connectionId: updatedItemRow?.connection_id ? Number(updatedItemRow.connection_id) : null,
    triggerSource: 'admin_approve',
    fbPostId: String(updatedItemRow?.fb_post_id || ''),
    status: 'success',
    itemsDetected: 1,
    itemsCreated: 1,
    rawSummary: `Approved & published product #${createdProductId}`,
  });

  return {
    item: formatSyncItemRow(updatedItemRow!),
    product: publishedProduct!,
  };
}

export async function rejectFacebookSyncItem(input: {
  itemId: number;
  reason?: string;
  actorId: number;
  actorName: string;
}): Promise<FacebookSyncItemRecord> {
  const existing = await db.get<Record<string, unknown>>('SELECT * FROM facebook_sync_items WHERE id = ?', input.itemId);
  if (!existing) {
    throw new FacebookGraphError('Facebook sync item not found.', { statusCode: 404 });
  }
  if (String(existing.status) === 'approved') {
    throw new FacebookGraphError('Cannot reject an already published product.', { statusCode: 409 });
  }
  const now = nowUtcString();
  const cleanReason = String(input.reason || 'Rejected by admin').trim().slice(0, 300);
  await db.run(
    "UPDATE facebook_sync_items SET status = 'rejected', rejection_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?",
    cleanReason,
    input.actorName,
    now,
    now,
    input.itemId
  );
  await logActivity(
    input.actorId,
    input.actorName,
    'admin',
    'FACEBOOK_PRODUCT_REJECTED',
    'facebook_sync_item',
    String(input.itemId),
    cleanReason
  );
  const updated = await db.get('SELECT * FROM facebook_sync_items WHERE id = ?', input.itemId);
  return formatSyncItemRow(updated!);
}

export async function retryFailedFacebookSyncItem(input: {
  itemId: number;
  actorId: number;
  actorName: string;
}): Promise<{ item: FacebookSyncItemRecord; recovered: boolean }> {
  const existing = await db.get<Record<string, unknown>>('SELECT * FROM facebook_sync_items WHERE id = ?', input.itemId);
  if (!existing) {
    throw new FacebookGraphError('Facebook sync item not found.', { statusCode: 404 });
  }
  if (String(existing.status) === 'approved') {
    return { item: formatSyncItemRow(existing), recovered: true };
  }

  let message = String(existing.post_message || '');
  let images = parseJsonStringArray(existing.post_images_json);
  let postUrl = String(existing.fb_post_url || '');
  let createdTime = String(existing.post_created_time || '');

  // If connection token is active, try re-fetching the post from Meta Graph API
  const conn = existing.connection_id
    ? await db.get<Record<string, unknown>>('SELECT * FROM facebook_connections WHERE id = ?', Number(existing.connection_id))
    : await getActiveFacebookConnectionRow();
  const decryptedToken = conn ? await decryptFacebookToken(String(conn.encrypted_access_token || '')) : null;
  if (conn && decryptedToken && String(conn.status) === 'connected') {
    try {
      const graphPost = await getTransport().fetchGraphJson(
        `${encodeURIComponent(String(existing.fb_post_id))}?fields=id,message,created_time,permalink_url,full_picture,attachments{media,subattachments,type,url}`,
        { method: 'GET', accessToken: decryptedToken }
      );
      if (typeof graphPost.message === 'string' && graphPost.message.trim()) {
        message = graphPost.message.trim();
      }
      if (typeof graphPost.permalink_url === 'string' && isSafeAssetOrHttpUrl(graphPost.permalink_url)) {
        postUrl = graphPost.permalink_url;
      }
      if (typeof graphPost.created_time === 'string' && graphPost.created_time) {
        createdTime = graphPost.created_time;
      }
      const graphImgs = extractImagesFromGraphPost(graphPost);
      if (graphImgs.length > 0) images = graphImgs;
    } catch (err) {
      if (err instanceof FacebookGraphError && (err.isTokenExpired || err.isTokenRevoked)) {
        await handleConnectionTokenFailure(Number(conn.id), err);
      }
      if (!message && images.length === 0) {
        const msg = err instanceof Error ? redactSecretLeak(err.message) : 'Retry failed.';
        await db.run(
          "UPDATE facebook_sync_items SET status = 'failed', last_error = ?, retry_count = retry_count + 1, updated_at = ? WHERE id = ?",
          msg.slice(0, 450),
          nowUtcString(),
          input.itemId
        );
        await recordFacebookSyncLog({
          connectionId: Number(conn.id),
          triggerSource: 'retry',
          fbPostId: String(existing.fb_post_id),
          status: 'failed',
          itemsDetected: 1,
          itemsFailed: 1,
          errorMessage: msg,
        });
        const row = await db.get('SELECT * FROM facebook_sync_items WHERE id = ?', input.itemId);
        return { item: formatSyncItemRow(row!), recovered: false };
      }
    }
  }

  const res = await ingestFacebookPost({
    connectionId: existing.connection_id ? Number(existing.connection_id) : conn ? Number(conn.id) : null,
    post: {
      fb_post_id: String(existing.fb_post_id),
      fb_page_id: String(existing.fb_page_id),
      fb_post_url: postUrl,
      message,
      images,
      created_time: createdTime,
    },
    triggerSource: 'retry',
  });

  await recordFacebookSyncLog({
    connectionId: existing.connection_id ? Number(existing.connection_id) : null,
    triggerSource: 'retry',
    fbPostId: String(existing.fb_post_id),
    status: res.outcome === 'failed' ? 'failed' : 'success',
    itemsDetected: 1,
    itemsCreated: res.outcome === 'created' ? 1 : 0,
    itemsFailed: res.outcome === 'failed' ? 1 : 0,
    errorMessage: res.error || '',
    rawSummary: res.outcome === 'failed' ? 'Retry failed' : `Recovered item ${existing.fb_post_id} to pending review`,
  });

  await logActivity(
    input.actorId,
    input.actorName,
    'admin',
    'FACEBOOK_SYNC_RETRIED',
    'facebook_sync_item',
    String(input.itemId),
    res.outcome === 'failed' ? `Retry failed: ${res.error}` : 'Recovered failed sync item to pending review'
  );

  return {
    item: res.item!,
    recovered: res.outcome !== 'failed',
  };
}
