import crypto from 'crypto';
import { db } from './db.ts';
import { getSessionSecret } from './auth.ts';

const ENC_PREFIX = 'enc:v1:';

function deriveKey(): Buffer {
  const baseSecret = getSessionSecret();
  return crypto.createHash('sha256').update(`nexora-commerce-hub:${baseSecret}`).digest();
}

export function encryptSecretJson(payload: Record<string, unknown>): string {
  const key = deriveKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecretJson(cipherText: string | null | undefined): Record<string, string> {
  const raw = String(cipherText || '').trim();
  if (!raw || !raw.startsWith(ENC_PREFIX)) return {};
  try {
    const parts = raw.slice(ENC_PREFIX.length).split(':');
    if (parts.length !== 3) return {};
    const [ivB64, tagB64, dataB64] = parts;
    const key = deriveKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const decoded = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]);
    const parsed = JSON.parse(decoded.toString('utf8'));
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function maskSecretValue(value: string): string {
  const clean = String(value || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

export function redactSensitiveText(input: string): string {
  return String(input || '')
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
    .replace(/(access_token=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(api[_-]?key|secret[_-]?key|password|appsecret_proof)(["']?\s*[:=]\s*["']?)[^"',\s&}]+/gi, '$1$2[REDACTED]')
    .slice(0, 1000);
}

export async function logIntegrationEvent(entry: {
  category: 'channel' | 'webhook' | 'courier' | 'ai' | 'import' | 'invoice' | 'security';
  provider: string;
  level?: 'info' | 'warn' | 'error';
  eventType: string;
  referenceId?: string;
  message: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    const safeDetails: Record<string, unknown> = {};
    if (entry.details && typeof entry.details === 'object') {
      for (const [k, v] of Object.entries(entry.details)) {
        if (/token|secret|password|authorization|key/i.test(k)) {
          safeDetails[k] = '[REDACTED]';
        } else if (typeof v === 'string') {
          safeDetails[k] = redactSensitiveText(v);
        } else {
          safeDetails[k] = v;
        }
      }
    }
    await db.run(
      `INSERT INTO integration_logs (category, provider, level, event_type, reference_id, message, details_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      entry.category,
      entry.provider.slice(0, 60),
      entry.level || 'info',
      entry.eventType.slice(0, 80),
      String(entry.referenceId || '').slice(0, 120),
      redactSensitiveText(entry.message),
      JSON.stringify(safeDetails)
    );
  } catch {
    // Non-blocking audit logging
  }
}

export async function ensureCommerceHubSeedData(): Promise<void> {
  const channels = [
    {
      channel_key: 'website_chat',
      display_name: 'NEXORA Website Live Chat',
      platform: 'website',
      status: 'connected',
      account_name: 'NEXORA Storefront Widget',
      webhook_url: '/api/ai/chat',
      webhook_verified: 1,
      permissions: ['read_messages', 'send_messages', 'live_inventory', 'order_draft'],
    },
    {
      channel_key: 'facebook_messenger',
      display_name: 'Facebook Messenger',
      platform: 'facebook',
      status: 'configuration_required',
      account_name: '',
      webhook_url: '/api/webhooks/commerce/meta',
      webhook_verified: 0,
      permissions: ['pages_messaging', 'pages_manage_metadata', 'pages_show_list'],
    },
    {
      channel_key: 'facebook_comments',
      display_name: 'Facebook Page Comments',
      platform: 'facebook',
      status: 'configuration_required',
      account_name: '',
      webhook_url: '/api/webhooks/commerce/meta',
      webhook_verified: 0,
      permissions: ['pages_read_engagement', 'pages_manage_engagement', 'pages_read_user_content'],
    },
    {
      channel_key: 'instagram_dm',
      display_name: 'Instagram Direct Messages',
      platform: 'instagram',
      status: 'configuration_required',
      account_name: '',
      webhook_url: '/api/webhooks/commerce/meta',
      webhook_verified: 0,
      permissions: ['instagram_basic', 'instagram_manage_messages'],
    },
    {
      channel_key: 'instagram_comments',
      display_name: 'Instagram Comments',
      platform: 'instagram',
      status: 'configuration_required',
      account_name: '',
      webhook_url: '/api/webhooks/commerce/meta',
      webhook_verified: 0,
      permissions: ['instagram_basic', 'instagram_manage_comments'],
    },
    {
      channel_key: 'whatsapp_business',
      display_name: 'WhatsApp Business Cloud API',
      platform: 'whatsapp',
      status: 'configuration_required',
      account_name: '',
      webhook_url: '/api/webhooks/commerce/meta',
      webhook_verified: 0,
      permissions: ['whatsapp_business_messaging', 'whatsapp_business_management'],
    },
  ];

  for (const ch of channels) {
    await db.run(
      `INSERT INTO connected_channels (channel_key, display_name, platform, status, account_name, webhook_url, webhook_verified, permissions_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(channel_key) DO NOTHING`,
      ch.channel_key,
      ch.display_name,
      ch.platform,
      ch.status,
      ch.account_name,
      ch.webhook_url,
      ch.webhook_verified,
      JSON.stringify(ch.permissions)
    );
  }

  const couriers = [
    {
      courier_code: 'steadfast',
      display_name: 'Steadfast Courier',
      api_base_url: 'https://portal.packzy.com/api/v1',
      priority: 1,
      zones: ['Dhaka', 'Outside Dhaka', 'Nationwide 64 Districts'],
    },
    {
      courier_code: 'pathao',
      display_name: 'Pathao Courier',
      api_base_url: 'https://api-hermes.pathao.com',
      priority: 2,
      zones: ['Dhaka', 'Chattogram', 'Sylhet', 'Outside Dhaka'],
    },
    {
      courier_code: 'redx',
      display_name: 'RedX',
      api_base_url: 'https://openapi.redx.com.bd/v1.0.0-beta',
      priority: 3,
      zones: ['Dhaka', 'Outside Dhaka', 'Nationwide 64 Districts'],
    },
    {
      courier_code: 'paperfly',
      display_name: 'Paperfly',
      api_base_url: 'https://api.paperfly.com.bd/merchant/api/service',
      priority: 4,
      zones: ['Dhaka', 'Outside Dhaka', 'Nationwide 64 Districts'],
    },
    {
      courier_code: 'carrybee',
      display_name: 'CarryBee',
      api_base_url: '',
      priority: 5,
      zones: ['Dhaka', 'Outside Dhaka'],
    },
    {
      courier_code: 'ecourier',
      display_name: 'eCourier',
      api_base_url: 'https://backoffice.ecourier.com.bd/api',
      priority: 6,
      zones: ['Dhaka', 'Outside Dhaka', 'Nationwide 64 Districts'],
    },
  ];

  for (const c of couriers) {
    await db.run(
      `INSERT INTO courier_accounts (courier_code, display_name, api_base_url, mode, priority, supported_zones_json)
       VALUES (?, ?, ?, 'configuration_required', ?, ?)
       ON CONFLICT(courier_code) DO NOTHING`,
      c.courier_code,
      c.display_name,
      c.api_base_url,
      c.priority,
      JSON.stringify(c.zones)
    );
  }

  await db.run(
    `INSERT INTO ai_settings (setting_key) VALUES ('global') ON CONFLICT(setting_key) DO NOTHING`
  );

  const existingRules = await db.get<{ c: number }>('SELECT COUNT(*) as c FROM automation_rules');
  if (Number(existingRules?.c || 0) === 0) {
    const starterRules = [
      {
        name: 'Escalate Urgent & Refund Requests to Human Agent',
        description: 'Marks conversations mentioning refund, scam, damaged, or complaint as Urgent and pauses AI auto-reply.',
        trigger_type: 'message_received',
        channel: 'all',
        condition_json: JSON.stringify({ keywords: ['refund', 'scam', 'fraud', 'damaged', 'complaint', 'urgent', 'মানব'] }),
        action_type: 'escalate_human',
        action_json: JSON.stringify({ priority: 'urgent', pauseAi: true, setStatus: 'urgent' }),
        priority: 1,
      },
      {
        name: 'Auto-Tag Cash on Delivery Confirmation Queries',
        description: 'Flags conversations asking for COD order verification so support can confirm before dispatch.',
        trigger_type: 'message_received',
        channel: 'all',
        condition_json: JSON.stringify({ keywords: ['cod', 'cash on delivery', 'confirm order', 'অর্ডার কনফার্ম'] }),
        action_type: 'add_tag',
        action_json: JSON.stringify({ tag: 'cod-confirm' }),
        priority: 5,
      },
      {
        name: 'Smart Courier Selection — Inside Dhaka Priority',
        description: 'Recommends the highest-priority active configured courier for Dhaka orders when auto-courier is enabled.',
        trigger_type: 'order_confirmed',
        channel: 'website_chat',
        condition_json: JSON.stringify({ division: 'Dhaka' }),
        action_type: 'recommend_courier',
        action_json: JSON.stringify({ preferConfiguredPriority: true }),
        priority: 10,
      },
    ];
    for (const r of starterRules) {
      await db.run(
        `INSERT INTO automation_rules (name, description, trigger_type, channel, condition_json, action_type, action_json, priority)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        r.name,
        r.description,
        r.trigger_type,
        r.channel,
        r.condition_json,
        r.action_type,
        r.action_json,
        r.priority
      );
    }
  }
}
