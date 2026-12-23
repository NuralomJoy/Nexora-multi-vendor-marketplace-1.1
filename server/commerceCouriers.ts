import { db } from './db.ts';
import { decryptSecretJson, encryptSecretJson, logIntegrationEvent, maskSecretValue } from './commerceCrypto.ts';

export type CourierCode = 'steadfast' | 'pathao' | 'redx' | 'paperfly' | 'carrybee' | 'ecourier';

export interface CourierSpec {
  code: CourierCode;
  displayName: string;
  defaultBaseUrl: string;
  requiredFields: Array<{ key: string; label: string; secret: boolean; placeholder: string }>;
  supportsCancel: boolean;
  docsNote: string;
}

export const COURIER_SPECS: Record<CourierCode, CourierSpec> = {
  steadfast: {
    code: 'steadfast',
    displayName: 'Steadfast Courier',
    defaultBaseUrl: 'https://portal.packzy.com/api/v1',
    requiredFields: [
      { key: 'apiKey', label: 'Api-Key', secret: true, placeholder: 'Steadfast merchant API key' },
      { key: 'secretKey', label: 'Secret-Key', secret: true, placeholder: 'Steadfast merchant Secret key' },
    ],
    supportsCancel: false,
    docsNote: 'Official Steadfast Packzy API v1 (Api-Key & Secret-Key headers). Supports balance check, parcel booking & tracking by consignment ID.',
  },
  pathao: {
    code: 'pathao',
    displayName: 'Pathao Courier',
    defaultBaseUrl: 'https://api-hermes.pathao.com',
    requiredFields: [
      { key: 'clientId', label: 'Client ID', secret: false, placeholder: 'Pathao Aladdin Client ID' },
      { key: 'clientSecret', label: 'Client Secret', secret: true, placeholder: 'Pathao Aladdin Client Secret' },
      { key: 'username', label: 'Merchant Email', secret: false, placeholder: 'Merchant account email' },
      { key: 'password', label: 'Merchant Password', secret: true, placeholder: 'Merchant account password' },
      { key: 'storeId', label: 'Pathao Store ID', secret: false, placeholder: 'Numeric store ID' },
    ],
    supportsCancel: false,
    docsNote: 'Official Pathao Hermes Aladdin API v1 (OAuth issue-token, order create & order info).',
  },
  redx: {
    code: 'redx',
    displayName: 'RedX',
    defaultBaseUrl: 'https://openapi.redx.com.bd/v1.0.0-beta',
    requiredFields: [
      { key: 'accessToken', label: 'API Access Token (JWT)', secret: true, placeholder: 'RedX OpenAPI Bearer token' },
    ],
    supportsCancel: false,
    docsNote: 'Official RedX OpenAPI v1.0.0-beta (API-ACCESS-TOKEN Bearer auth). Supports area lookup, parcel creation & parcel info.',
  },
  paperfly: {
    code: 'paperfly',
    displayName: 'Paperfly',
    defaultBaseUrl: 'https://api.paperfly.com.bd/merchant/api/service',
    requiredFields: [
      { key: 'username', label: 'Merchant Username', secret: false, placeholder: 'Paperfly merchant username' },
      { key: 'password', label: 'Merchant Password', secret: true, placeholder: 'Paperfly merchant password' },
      { key: 'paperflyKey', label: 'Paperfly Key', secret: true, placeholder: 'paperflykey header value' },
    ],
    supportsCancel: false,
    docsNote: 'Official Paperfly Merchant API (HTTP Basic Auth + paperflykey header).',
  },
  carrybee: {
    code: 'carrybee',
    displayName: 'CarryBee',
    defaultBaseUrl: '',
    requiredFields: [
      { key: 'apiBaseUrl', label: 'Official API Base URL', secret: false, placeholder: 'https://... (from CarryBee merchant portal)' },
      { key: 'apiKey', label: 'API Key / Token', secret: true, placeholder: 'CarryBee API key' },
      { key: 'secretKey', label: 'Secret Key (if required)', secret: true, placeholder: 'CarryBee secret key' },
    ],
    supportsCancel: false,
    docsNote: 'CarryBee requires your official merchant API Base URL and credentials from CarryBee onboarding. NEXORA never invents undocumented endpoints.',
  },
  ecourier: {
    code: 'ecourier',
    displayName: 'eCourier',
    defaultBaseUrl: 'https://backoffice.ecourier.com.bd/api',
    requiredFields: [
      { key: 'apiKey', label: 'API-KEY', secret: true, placeholder: 'eCourier API-KEY header' },
      { key: 'apiSecret', label: 'API-SECRET', secret: true, placeholder: 'eCourier API-SECRET header' },
      { key: 'userId', label: 'USER-ID', secret: false, placeholder: 'eCourier USER-ID header' },
    ],
    supportsCancel: true,
    docsNote: 'Official eCourier Merchant API (API-KEY, API-SECRET & USER-ID headers). Supports parcel booking, tracking & cancel request.',
  },
};

export const COURIER_CODES = Object.keys(COURIER_SPECS) as CourierCode[];

function isAllowedCourierBaseUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host === '169.254.169.254'
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function listCourierAccountsSafe() {
  const rows = await db.all<Record<string, unknown>>(
    'SELECT * FROM courier_accounts ORDER BY priority ASC, id ASC'
  );
  return rows.map((row) => {
    const code = String(row.courier_code) as CourierCode;
    const spec = COURIER_SPECS[code];
    let zones: string[] = [];
    try {
      zones = JSON.parse(String(row.supported_zones_json || '[]'));
    } catch {
      zones = [];
    }
    return {
      id: Number(row.id),
      courier_code: code,
      display_name: String(row.display_name || spec?.displayName || code),
      api_base_url: String(row.api_base_url || spec?.defaultBaseUrl || ''),
      mode: String(row.mode || 'configuration_required'),
      is_configured: Number(row.is_configured) === 1,
      is_active: Number(row.is_active) === 1,
      is_default: Number(row.is_default) === 1,
      priority: Number(row.priority || 10),
      supported_zones: zones,
      auto_cod_enabled: Number(row.auto_cod_enabled) === 1,
      credential_hint: String(row.credential_hint || ''),
      last_tested_at: String(row.last_tested_at || ''),
      last_test_status: String(row.last_test_status || ''),
      last_test_message: String(row.last_test_message || ''),
      updated_at: String(row.updated_at || ''),
      spec: spec || null,
    };
  });
}

export async function saveCourierAccountCredentials(input: {
  courierCode: CourierCode;
  credentials?: Record<string, string>;
  apiBaseUrl?: string;
  isActive?: boolean;
  isDefault?: boolean;
  priority?: number;
  autoCodEnabled?: boolean;
  supportedZones?: string[];
}) {
  const spec = COURIER_SPECS[input.courierCode];
  if (!spec) {
    return { ok: false as const, status: 400, error: 'Unsupported courier provider.' };
  }

  const existing = await db.get<Record<string, unknown>>(
    'SELECT * FROM courier_accounts WHERE courier_code = ?',
    input.courierCode
  );
  const existingCreds = decryptSecretJson(String(existing?.encrypted_credentials || ''));
  const mergedCreds: Record<string, string> = { ...existingCreds };

  if (input.credentials && typeof input.credentials === 'object') {
    for (const [k, v] of Object.entries(input.credentials)) {
      if (typeof v === 'string' && v.trim() !== '') {
        mergedCreds[k] = v.trim();
      }
    }
  }

  const candidateBaseUrl = String(
    input.apiBaseUrl ?? mergedCreds.apiBaseUrl ?? existing?.api_base_url ?? spec.defaultBaseUrl ?? ''
  ).trim().replace(/\/+$/, '');

  if (candidateBaseUrl && !isAllowedCourierBaseUrl(candidateBaseUrl)) {
    return { ok: false as const, status: 400, error: 'Courier API Base URL must be a valid public https:// endpoint.' };
  }

  const missingRequired = spec.requiredFields
    .filter((f) => f.key !== 'secretKey' || input.courierCode === 'steadfast')
    .filter((f) => !mergedCreds[f.key]?.trim())
    .map((f) => f.label);

  const isConfigured = missingRequired.length === 0 && Boolean(candidateBaseUrl);
  const encrypted = Object.keys(mergedCreds).length > 0 ? encryptSecretJson(mergedCreds) : '';

  const hintField = spec.requiredFields.find((f) => f.secret && mergedCreds[f.key]);
  const hint = hintField ? `${hintField.label}: ${maskSecretValue(mergedCreds[hintField.key])}` : '';

  const nextMode = isConfigured ? 'live_api' : 'configuration_required';
  const nextActive = isConfigured ? (input.isActive !== undefined ? (input.isActive ? 1 : 0) : 1) : 0;
  const nextDefault = isConfigured && input.isDefault ? 1 : 0;
  const nextPriority = Number.isFinite(input.priority) ? Math.max(1, Math.min(100, Math.round(Number(input.priority)))) : Number(existing?.priority || 10);
  const nextZones = Array.isArray(input.supportedZones)
    ? JSON.stringify(input.supportedZones.map((z) => String(z).trim()).filter(Boolean).slice(0, 16))
    : String(existing?.supported_zones_json || '["Dhaka","Outside Dhaka"]');
  const nextAutoCod = input.autoCodEnabled !== undefined ? (input.autoCodEnabled ? 1 : 0) : Number(existing?.auto_cod_enabled ?? 1);

  if (nextDefault === 1) {
    await db.run('UPDATE courier_accounts SET is_default = 0');
  }

  await db.run(
    `UPDATE courier_accounts
     SET api_base_url = ?,
         mode = ?,
         encrypted_credentials = ?,
         credential_hint = ?,
         is_configured = ?,
         is_active = ?,
         is_default = ?,
         priority = ?,
         supported_zones_json = ?,
         auto_cod_enabled = ?,
         updated_at = datetime('now')
     WHERE courier_code = ?`,
    candidateBaseUrl,
    nextMode,
    encrypted,
    hint,
    isConfigured ? 1 : 0,
    nextActive,
    nextDefault,
    nextPriority,
    nextZones,
    nextAutoCod,
    input.courierCode
  );

  await logIntegrationEvent({
    category: 'courier',
    provider: input.courierCode,
    level: 'info',
    eventType: 'credentials_updated',
    message: isConfigured
      ? `${spec.displayName} credentials saved securely (server-side encrypted).`
      : `${spec.displayName} updated; still missing: ${missingRequired.join(', ') || 'API Base URL'}.`,
    details: { isConfigured, isActive: Boolean(nextActive), missingCount: missingRequired.length },
  });

  const updated = (await listCourierAccountsSafe()).find((a) => a.courier_code === input.courierCode);
  return { ok: true as const, account: updated, missingRequired };
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 10_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function testCourierConnection(courierCode: CourierCode) {
  const spec = COURIER_SPECS[courierCode];
  if (!spec) return { ok: false, status: 'unsupported', message: 'Unsupported courier.' };

  const row = await db.get<Record<string, unknown>>(
    'SELECT * FROM courier_accounts WHERE courier_code = ?',
    courierCode
  );
  const creds = decryptSecretJson(String(row?.encrypted_credentials || ''));
  const baseUrl = String(row?.api_base_url || spec.defaultBaseUrl || '').trim().replace(/\/+$/, '');

  if (!row || Number(row.is_configured) !== 1 || !baseUrl || !isAllowedCourierBaseUrl(baseUrl)) {
    const msg = 'Configuration Required: Save all required official API credentials before testing connection.';
    await db.run(
      "UPDATE courier_accounts SET last_tested_at = datetime('now'), last_test_status = 'configuration_required', last_test_message = ? WHERE courier_code = ?",
      msg,
      courierCode
    );
    return { ok: false, status: 'configuration_required', message: msg };
  }

  try {
    let ok = false;
    let message = '';
    if (courierCode === 'steadfast') {
      const resp = await fetchWithTimeout(`${baseUrl}/get_balance`, {
        method: 'GET',
        headers: {
          'Api-Key': creds.apiKey || '',
          'Secret-Key': creds.secretKey || '',
          'Content-Type': 'application/json',
        },
      });
      const data = (await resp.json().catch(() => ({}))) as { status?: number; current_balance?: number; message?: string };
      ok = resp.ok && (data.status === 200 || typeof data.current_balance === 'number');
      message = ok
        ? `Connected to Steadfast API. Current balance: ৳${data.current_balance ?? 0}`
        : `Steadfast API returned HTTP ${resp.status}: ${data.message || 'Check Api-Key / Secret-Key.'}`;
    } else if (courierCode === 'pathao') {
      const resp = await fetchWithTimeout(`${baseUrl}/aladdin/api/v1/issue-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          username: creds.username,
          password: creds.password,
          grant_type: 'password',
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { access_token?: string; message?: string };
      ok = resp.ok && Boolean(data.access_token);
      message = ok
        ? 'Connected to Pathao Aladdin API and verified OAuth token.'
        : `Pathao API returned HTTP ${resp.status}: ${data.message || 'Invalid credentials.'}`;
    } else if (courierCode === 'redx') {
      const resp = await fetchWithTimeout(`${baseUrl}/areas`, {
        method: 'GET',
        headers: { 'API-ACCESS-TOKEN': `Bearer ${creds.accessToken || ''}` },
      });
      ok = resp.ok;
      message = ok
        ? 'Connected to RedX OpenAPI successfully.'
        : `RedX API returned HTTP ${resp.status}. Verify API Access Token.`;
    } else if (courierCode === 'paperfly') {
      const auth = Buffer.from(`${creds.username || ''}:${creds.password || ''}`).toString('base64');
      const resp = await fetchWithTimeout(`${baseUrl}/track_order.php`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          paperflykey: creds.paperflyKey || '',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ReferenceNumber: 'NEXORA-PING-CHECK' }),
      });
      ok = resp.status !== 401 && resp.status !== 403 && resp.status < 500;
      message = ok
        ? `Paperfly endpoint reachable (HTTP ${resp.status}). Credentials accepted.`
        : `Paperfly API returned HTTP ${resp.status}. Check username, password, and paperflykey.`;
    } else if (courierCode === 'ecourier') {
      const resp = await fetchWithTimeout(`${baseUrl}/packages`, {
        method: 'POST',
        headers: {
          'API-KEY': creds.apiKey || '',
          'API-SECRET': creds.apiSecret || '',
          'USER-ID': creds.userId || '',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      ok = resp.ok;
      message = ok
        ? 'Connected to eCourier Merchant API successfully.'
        : `eCourier API returned HTTP ${resp.status}. Verify API-KEY, API-SECRET & USER-ID.`;
    } else {
      message = 'CarryBee live connection requires confirming the official endpoint paths from your CarryBee merchant documentation.';
    }

    const status = ok ? 'connected' : 'error';
    await db.run(
      "UPDATE courier_accounts SET last_tested_at = datetime('now'), last_test_status = ?, last_test_message = ? WHERE courier_code = ?",
      status,
      message,
      courierCode
    );
    await logIntegrationEvent({
      category: 'courier',
      provider: courierCode,
      level: ok ? 'info' : 'error',
      eventType: 'connection_test',
      message,
    });
    return { ok, status, message };
  } catch (err) {
    const message = `Network/timeout error reaching ${spec.displayName}: ${err instanceof Error ? err.message : 'Unknown error'}`;
    await db.run(
      "UPDATE courier_accounts SET last_tested_at = datetime('now'), last_test_status = 'error', last_test_message = ? WHERE courier_code = ?",
      message,
      courierCode
    );
    await logIntegrationEvent({
      category: 'courier',
      provider: courierCode,
      level: 'error',
      eventType: 'connection_test_error',
      message,
    });
    return { ok: false, status: 'error', message };
  }
}

export async function selectRecommendedCourier(division: string): Promise<CourierCode | null> {
  const accounts = await listCourierAccountsSafe();
  const configured = accounts.filter((a) => a.is_configured && a.is_active);
  if (configured.length === 0) return null;
  const def = configured.find((a) => a.is_default);
  if (def) return def.courier_code;
  const zoneMatch = configured.find((a) =>
    a.supported_zones.some((z) => z.toLowerCase().includes(division.toLowerCase()) || z.toLowerCase().includes('nationwide'))
  );
  return (zoneMatch || configured[0]).courier_code;
}

export async function bookCourierParcel(input: {
  orderId: number;
  courierCode: CourierCode;
  note?: string;
  actorName: string;
}) {
  const spec = COURIER_SPECS[input.courierCode];
  if (!spec) {
    return { ok: false as const, status: 400, code: 'invalid_courier', error: 'Unsupported courier provider.' };
  }

  const order = await db.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', input.orderId);
  if (!order) {
    return { ok: false as const, status: 404, code: 'order_not_found', error: 'Order not found.' };
  }

  // Prevent duplicate active parcel bookings
  const existingBooking = await db.get<Record<string, unknown>>(
    `SELECT id, consignment_id, tracking_code, courier_code, courier_status
     FROM courier_shipments
     WHERE order_id = ? AND consignment_id <> '' AND courier_status NOT IN ('cancelled', 'failed', 'returned')
     LIMIT 1`,
    input.orderId
  );
  if (existingBooking) {
    return {
      ok: false as const,
      status: 409,
      code: 'duplicate_booking',
      error: `Order ${order.order_number} already has an active booking on ${existingBooking.courier_code} (Consignment: ${existingBooking.consignment_id}). Cancel or resolve it before rebooking.`,
      existingBooking,
    };
  }

  const acct = await db.get<Record<string, unknown>>(
    'SELECT * FROM courier_accounts WHERE courier_code = ?',
    input.courierCode
  );
  const creds = decryptSecretJson(String(acct?.encrypted_credentials || ''));
  const baseUrl = String(acct?.api_base_url || spec.defaultBaseUrl || '').trim().replace(/\/+$/, '');

  if (!acct || Number(acct.is_configured) !== 1 || !baseUrl || !isAllowedCourierBaseUrl(baseUrl)) {
    await logIntegrationEvent({
      category: 'courier',
      provider: input.courierCode,
      level: 'warn',
      eventType: 'booking_blocked_unconfigured',
      referenceId: String(order.order_number),
      message: `Booking blocked for ${order.order_number}: ${spec.displayName} API credentials not configured.`,
    });
    return {
      ok: false as const,
      status: 409,
      code: 'configuration_required',
      error: `Configuration Required: Configure valid ${spec.displayName} API credentials in Courier Center before booking parcels. NEXORA never fakes booking success.`,
    };
  }

  const fullAddress = [order.full_address, order.upazila, order.district, order.division]
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join(', ');
  const codAmount =
    order.payment_method === 'cod' && order.payment_status !== 'verified'
      ? Math.max(0, Math.round(Number(order.total_amount || 0)))
      : 0;

  let consignmentId = '';
  let trackingCode = '';
  let rawPayload: Record<string, unknown> = {};

  try {
    if (input.courierCode === 'steadfast') {
      const resp = await fetchWithTimeout(`${baseUrl}/create_order`, {
        method: 'POST',
        headers: {
          'Api-Key': creds.apiKey || '',
          'Secret-Key': creds.secretKey || '',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          invoice: String(order.order_number),
          recipient_name: String(order.customer_name || 'Customer'),
          recipient_phone: String(order.phone || ''),
          recipient_address: fullAddress,
          cod_amount: codAmount,
          note: String(input.note || order.delivery_instructions || '').slice(0, 200),
        }),
      });
      rawPayload = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      const consignment = (rawPayload.consignment || {}) as Record<string, unknown>;
      if (!resp.ok || (!consignment.consignment_id && !consignment.tracking_code)) {
        throw new Error(String(rawPayload.message || `Steadfast returned HTTP ${resp.status}`));
      }
      consignmentId = String(consignment.consignment_id || '');
      trackingCode = String(consignment.tracking_code || consignmentId);
    } else if (input.courierCode === 'pathao') {
      const tokenResp = await fetchWithTimeout(`${baseUrl}/aladdin/api/v1/issue-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          username: creds.username,
          password: creds.password,
          grant_type: 'password',
        }),
      });
      const tokenData = (await tokenResp.json().catch(() => ({}))) as { access_token?: string; message?: string };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.message || `Pathao auth failed (HTTP ${tokenResp.status})`);
      }
      const orderResp = await fetchWithTimeout(`${baseUrl}/aladdin/api/v1/orders`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          store_id: Number(creds.storeId),
          merchant_order_id: String(order.order_number),
          recipient_name: String(order.customer_name || 'Customer'),
          recipient_phone: String(order.phone || ''),
          recipient_address: fullAddress,
          delivery_type: 48,
          item_type: 2,
          special_instruction: String(input.note || order.delivery_instructions || '').slice(0, 200),
          item_quantity: 1,
          item_weight: 0.5,
          amount_to_collect: codAmount,
          item_description: `NEXORA Order ${order.order_number}`,
        }),
      });
      rawPayload = (await orderResp.json().catch(() => ({}))) as Record<string, unknown>;
      const dataObj = (rawPayload.data || {}) as Record<string, unknown>;
      if (!orderResp.ok || !dataObj.consignment_id) {
        throw new Error(String(rawPayload.message || `Pathao returned HTTP ${orderResp.status}`));
      }
      consignmentId = String(dataObj.consignment_id);
      trackingCode = String(dataObj.consignment_id);
    } else if (input.courierCode === 'redx') {
      const resp = await fetchWithTimeout(`${baseUrl}/parcel`, {
        method: 'POST',
        headers: {
          'API-ACCESS-TOKEN': `Bearer ${creds.accessToken || ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          customer_name: String(order.customer_name || 'Customer'),
          customer_phone: String(order.phone || ''),
          delivery_area: String(order.district || order.division || 'Dhaka'),
          delivery_area_id: 1,
          customer_address: fullAddress,
          merchant_invoice_id: String(order.order_number),
          cash_collection_amount: codAmount,
          parcel_weight: 500,
          instruction: String(input.note || '').slice(0, 200),
          value: Math.round(Number(order.total_amount || 0)),
        }),
      });
      rawPayload = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok || !rawPayload.tracking_id) {
        throw new Error(String(rawPayload.message || `RedX returned HTTP ${resp.status}`));
      }
      consignmentId = String(rawPayload.tracking_id);
      trackingCode = String(rawPayload.tracking_id);
    } else if (input.courierCode === 'paperfly') {
      const auth = Buffer.from(`${creds.username || ''}:${creds.password || ''}`).toString('base64');
      const resp = await fetchWithTimeout(`${baseUrl}/new_order.php`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          paperflykey: creds.paperflyKey || '',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          merOrderRef: String(order.order_number),
          pickMerchantName: 'NEXORA Marketplace',
          customerName: String(order.customer_name || 'Customer'),
          customerAddress: fullAddress,
          customerDistrict: String(order.district || 'Dhaka'),
          customerThana: String(order.upazila || order.district || 'Dhaka'),
          customerPhone: String(order.phone || ''),
          packagePrice: String(codAmount),
          max_weight: '0.5',
        }),
      });
      rawPayload = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      const successObj = (rawPayload.success || {}) as Record<string, unknown>;
      const track = String(successObj.tracking_number || rawPayload.tracking_number || '');
      if (!resp.ok || !track) {
        throw new Error(String(rawPayload.error || rawPayload.message || `Paperfly returned HTTP ${resp.status}`));
      }
      consignmentId = track;
      trackingCode = track;
    } else if (input.courierCode === 'ecourier') {
      const resp = await fetchWithTimeout(`${baseUrl}/order-place`, {
        method: 'POST',
        headers: {
          'API-KEY': creds.apiKey || '',
          'API-SECRET': creds.apiSecret || '',
          'USER-ID': creds.userId || '',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          recipient_name: String(order.customer_name || 'Customer'),
          recipient_mobile: String(order.phone || ''),
          recipient_city: String(order.district || 'Dhaka'),
          recipient_area: String(order.upazila || order.district || 'Dhaka'),
          recipient_address: fullAddress,
          product_price: codAmount,
          payment_method: codAmount > 0 ? 'COD' : 'MPAY',
          package_code: '#2416',
          parcel_detail: `NEXORA Order ${order.order_number}`,
          number_of_item: 1,
          ep_id: String(order.order_number),
        }),
      });
      rawPayload = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok || (!rawPayload.ID && !rawPayload.tracking)) {
        throw new Error(String(rawPayload.message || `eCourier returned HTTP ${resp.status}`));
      }
      consignmentId = String(rawPayload.ID || rawPayload.tracking);
      trackingCode = String(rawPayload.tracking || rawPayload.ID);
    } else {
      return {
        ok: false as const,
        status: 409,
        code: 'configuration_required',
        error: 'CarryBee automated booking requires verified merchant endpoint specification. Use manual shipment assignment until CarryBee API docs are attached.',
      };
    }

    let shipmentId = 0;
    await db.transaction(async (tx) => {
      const ins = await tx.run(
        `INSERT INTO courier_shipments (
          order_id, order_number, courier_code, courier_account_id, consignment_id, tracking_code, invoice,
          recipient_name, recipient_phone, recipient_address, cod_amount, delivery_type,
          courier_status, booking_status, note, raw_payload, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'in_review', 'booked', ?, ?, datetime('now'))`,
        input.orderId,
        String(order.order_number),
        input.courierCode,
        Number(acct.id),
        consignmentId,
        trackingCode,
        String(order.order_number),
        String(order.customer_name || 'Customer'),
        String(order.phone || ''),
        fullAddress,
        codAmount,
        String(input.note || '').slice(0, 240),
        JSON.stringify(rawPayload).slice(0, 4000)
      );
      shipmentId = Number(ins.lastInsertRowid);

      await tx.run(
        `UPDATE orders
         SET courier_name = ?, tracking_number = ?, steadfast_consignment_id = ?, steadfast_tracking_code = ?,
             steadfast_status = 'in_review', order_status = CASE WHEN order_status = 'pending' THEN 'processing' ELSE order_status END
         WHERE id = ?`,
        spec.displayName,
        trackingCode,
        consignmentId,
        trackingCode,
        input.orderId
      );

      await tx.run(
        `INSERT INTO shipment_tracking_events (shipment_id, order_id, courier_code, status, message, event_source, raw_payload)
         VALUES (?, ?, ?, 'booked', ?, 'api', ?)`,
        shipmentId,
        input.orderId,
        input.courierCode,
        `Parcel booked on ${spec.displayName} by ${input.actorName}. Consignment: ${consignmentId}`,
        JSON.stringify({ consignmentId, trackingCode })
      );
    });

    await logIntegrationEvent({
      category: 'courier',
      provider: input.courierCode,
      level: 'info',
      eventType: 'parcel_booked',
      referenceId: String(order.order_number),
      message: `Booked ${order.order_number} on ${spec.displayName} (Consignment: ${consignmentId}).`,
    });

    const shipment = await db.get('SELECT * FROM courier_shipments WHERE id = ?', shipmentId);
    return { ok: true as const, shipment, consignmentId, trackingCode };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Courier booking failed';
    await logIntegrationEvent({
      category: 'courier',
      provider: input.courierCode,
      level: 'error',
      eventType: 'parcel_booking_failed',
      referenceId: String(order.order_number),
      message: `Failed booking ${order.order_number} on ${spec.displayName}: ${errMsg}`,
    });
    return { ok: false as const, status: 502, code: 'provider_error', error: errMsg };
  }
}

export async function getCourierAnalyticsSummary() {
  const rows = await db.all<Record<string, unknown>>(
    `SELECT courier_code,
            COUNT(*) as total_shipments,
            SUM(CASE WHEN courier_status = 'delivered' THEN 1 ELSE 0 END) as delivered_count,
            SUM(CASE WHEN courier_status = 'returned' OR is_return = 1 THEN 1 ELSE 0 END) as returned_count,
            SUM(CASE WHEN courier_status = 'cancelled' THEN 1 ELSE 0 END) as cancelled_count,
            SUM(CASE WHEN courier_status IN ('pending', 'packed', 'in_review', 'picked_up', 'in_transit', 'out_for_delivery') THEN 1 ELSE 0 END) as active_count,
            SUM(cod_amount) as total_cod_amount
     FROM courier_shipments
     GROUP BY courier_code`
  );
  return rows.map((r) => {
    const total = Number(r.total_shipments || 0);
    const delivered = Number(r.delivered_count || 0);
    const returned = Number(r.returned_count || 0);
    return {
      courier_code: String(r.courier_code || 'manual'),
      total_shipments: total,
      delivered_count: delivered,
      returned_count: returned,
      cancelled_count: Number(r.cancelled_count || 0),
      active_count: Number(r.active_count || 0),
      total_cod_amount: Number(r.total_cod_amount || 0),
      success_rate_pct: total > 0 ? Math.round((delivered / total) * 100) : 0,
    };
  });
}
