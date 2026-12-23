import crypto from 'crypto';

export type EnvCategory =
  | 'required_production'
  | 'hosting_specific'
  | 'optional_service'
  | 'development_only';

export interface EnvCatalogEntry {
  key: string;
  category: EnvCategory;
  secret: boolean;
  description: string;
}

/**
 * Single authoritative classification of every environment variable used by NEXORA.
 * Production Hosting: Vercel (api/index.ts + vercel.json) or Netlify Functions + Supabase PostgreSQL.
 * Primary Payments: 100% Manual Verification (bKash, Nagad, Rocket, Bank Transfer, COD).
 */
export const ENV_CATALOG: readonly EnvCatalogEntry[] = [
  // Required in production
  { key: 'DATABASE_URL', category: 'required_production', secret: true, description: 'Supabase PostgreSQL connection string (Transaction Pooler :6543, Session Pooler :5432, or Direct).' },
  { key: 'SESSION_SECRET', category: 'required_production', secret: true, description: 'Strong random 32+ char HMAC signing secret for persistent sessions across serverless invocations.' },
  { key: 'ADMIN_PASSCODE', category: 'required_production', secret: true, description: 'Protected server-side passcode required for initial admin setup and admin passcode login in production.' },

  // Recommended / hosting-specific
  { key: 'NODE_ENV', category: 'hosting_specific', secret: false, description: 'Runtime mode ("production" on live hosting, "development" locally).' },
  { key: 'APP_URL', category: 'hosting_specific', secret: false, description: 'Canonical public HTTPS URL (e.g. https://nexora-multi-vendor-marketplace-1-1.vercel.app) for SEO sitemap.xml and robots.txt.' },
  { key: 'PORT', category: 'hosting_specific', secret: false, description: 'HTTP listening port supplied by Node hosts / AI Studio Preview (defaults to 3000).' },
  { key: 'STORAGE_PROVIDER', category: 'hosting_specific', secret: false, description: 'Optional override for upload backend: auto, supabase-storage, netlify-blobs, or local-disk (dev only).' },

  // Optional services (marketplace runs cleanly without them)
  { key: 'SUPABASE_URL', category: 'optional_service', secret: false, description: 'Optional Supabase Project URL for persistent Supabase Storage uploads on Vercel.' },
  { key: 'SUPABASE_SERVICE_ROLE_KEY', category: 'optional_service', secret: true, description: 'Optional server-side Supabase service role key for persistent Storage uploads on Vercel (never prefix with VITE_).' },
  { key: 'SUPABASE_STORAGE_BUCKET', category: 'optional_service', secret: false, description: 'Optional Supabase Storage bucket name for product/receipt uploads (defaults to nexora-uploads).' },
  { key: 'GEMINI_API_KEY', category: 'optional_service', secret: true, description: 'Optional server-side Gemini API key for NEXORA AI PRO live reasoning & voice.' },

  // Development-only
  { key: 'DISABLE_HMR', category: 'development_only', secret: false, description: 'Disables Vite HMR/file watching in sandboxed dev containers.' },
] as const;

export interface EnvValidationReport {
  ok: boolean;
  isProduction: boolean;
  isServerless: boolean;
  databaseConfigured: boolean;
  sessionSecretConfigured: boolean;
  storageProvider: string;
  appUrlConfigured: boolean;
  geminiConfigured: boolean;
  adminPasscodeConfigured: boolean;
  errors: string[];
  warnings: string[];
}

export function isProductionRuntime(): boolean {
  return String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

export function isVercelEnv(): boolean {
  return Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
}

export function isServerlessEnv(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.NETLIFY ||
      process.env.NETLIFY_LOCAL ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.LAMBDA_TASK_ROOT
  );
}

export function allowSqliteInProduction(): boolean {
  return String(process.env.ALLOW_SQLITE_IN_PROD || '').trim().toLowerCase() === 'true';
}

function normalizeEnvValue(raw: string | undefined): string {
  let val = String(raw || '').trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

const DATABASE_URL_ENV_KEYS = [
  'DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'SUPABASE_DB_URL',
  'POSTGRES_URL_NON_POOLING',
] as const;

export function getConfiguredDatabaseUrlSource(): string | null {
  for (const key of DATABASE_URL_ENV_KEYS) {
    let val = normalizeEnvValue(process.env[key]);
    const prefixRe = new RegExp(`^${key}\\s*=`, 'i');
    if (prefixRe.test(val)) {
      val = normalizeEnvValue(val.replace(prefixRe, ''));
    }
    if (val) return key;
  }
  return null;
}

export function getConfiguredDatabaseUrl(): string {
  for (const key of DATABASE_URL_ENV_KEYS) {
    let val = normalizeEnvValue(process.env[key]);
    const prefixRe = new RegExp(`^${key}\\s*=`, 'i');
    if (prefixRe.test(val)) {
      val = normalizeEnvValue(val.replace(prefixRe, ''));
    }
    if (val) return val;
  }
  return '';
}

export function getConfiguredSessionSecret(): string {
  let val = normalizeEnvValue(process.env.SESSION_SECRET);
  if (/^SESSION_SECRET\s*=/i.test(val)) {
    val = normalizeEnvValue(val.replace(/^SESSION_SECRET\s*=/i, ''));
  }
  return val;
}

export function getConfiguredSupabaseStorage(): {
  url: string;
  serviceRoleKey: string;
  bucket: string;
} | null {
  const url = normalizeEnvValue(process.env.SUPABASE_URL).replace(/\/+$/, '');
  const serviceRoleKey = normalizeEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
  const bucket = normalizeEnvValue(process.env.SUPABASE_STORAGE_BUCKET) || 'nexora-uploads';
  if (!url || !serviceRoleKey) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  } catch {
    return null;
  }
  return { url, serviceRoleKey, bucket };
}

export function getAppConfig() {
  const databaseUrl = getConfiguredDatabaseUrl();
  const sessionSecret = getConfiguredSessionSecret();
  const appUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  const port = Number(process.env.PORT) || 3000;
  const storageProvider = String(process.env.STORAGE_PROVIDER || '').trim().toLowerCase();

  return {
    nodeEnv: isProductionRuntime() ? 'production' : String(process.env.NODE_ENV || 'development').trim(),
    isProduction: isProductionRuntime(),
    isServerless: isServerlessEnv(),
    isVercel: isVercelEnv(),
    port: Number.isFinite(port) && port > 0 ? port : 3000,
    appUrl,
    databaseUrl,
    allowSqliteInProd: allowSqliteInProduction(),
    sessionSecret,
    storageProvider,
    adminPasscode: (() => {
      let val = normalizeEnvValue(process.env.ADMIN_PASSCODE);
      if (/^ADMIN_PASSCODE\s*=/i.test(val)) {
        val = normalizeEnvValue(val.replace(/^ADMIN_PASSCODE\s*=/i, ''));
      }
      return val;
    })(),
    geminiApiKey: String(process.env.GEMINI_API_KEY || '').trim(),
  };
}

export function getEnvValidationReport(): EnvValidationReport {
  const cfg = getAppConfig();
  const errors: string[] = [];
  const warnings: string[] = [];

  const databaseConfigured = Boolean(cfg.databaseUrl);
  const sessionSecretConfigured = cfg.sessionSecret.length >= 32;

  if ((cfg.isProduction || cfg.isServerless) && !databaseConfigured && !cfg.allowSqliteInProd) {
    errors.push(
      'Missing DATABASE_URL: PostgreSQL is required in production and serverless environments (silent SQLite fallback is disabled).'
    );
  } else if (!databaseConfigured) {
    warnings.push('DATABASE_URL is not set; using local SQLite (data/nexora.db) for development.');
  } else {
    const dbMatch = cfg.databaseUrl.match(
      /^postgres(?:ql)?:\/\/(.+)@(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9._-]+)(?::(\d+))?(?:\/([^?#]*))?(?:\?([^#]*))?(?:#.*)?$/i
    );
    if (/^https?:\/\//i.test(cfg.databaseUrl)) {
      errors.push(
        'DATABASE_URL is an HTTP(S) URL (such as SUPABASE_URL), not a PostgreSQL connection string. Use the postgresql:// Transaction Pooler URI from Supabase → Project Settings → Database → Connect.'
      );
    } else if (!dbMatch) {
      warnings.push('DATABASE_URL does not match expected postgresql://USER:PASSWORD@HOST:PORT/DATABASE format.');
    } else {
      const authPart = dbMatch[1];
      const colonIdx = authPart.indexOf(':');
      const rawPw = colonIdx >= 0 ? authPart.slice(colonIdx + 1) : '';
      if (rawPw.startsWith('[') && rawPw.endsWith(']') && rawPw.length >= 2) {
        warnings.push('DATABASE_URL password appears wrapped in square brackets [ ]; remove the brackets.');
      }
      if (/^\s|\s$/.test(rawPw)) {
        warnings.push('DATABASE_URL password has leading or trailing whitespace; remove extra spaces.');
      }
    }
  }

  if (cfg.isProduction && !sessionSecretConfigured) {
    errors.push('Missing or weak SESSION_SECRET: set a random secret of at least 32 characters in production.');
  } else if (!cfg.sessionSecret) {
    warnings.push('SESSION_SECRET is not set; using persisted database secret for local development sessions.');
  } else if (cfg.sessionSecret.length < 32) {
    warnings.push('SESSION_SECRET is shorter than 32 characters; replace it with a strong random secret.');
  }

  if ((cfg.isProduction || cfg.isServerless) && !cfg.adminPasscode) {
    warnings.push('ADMIN_PASSCODE is unset; unauthenticated first-admin claiming is disabled in production.');
  } else if (cfg.adminPasscode && cfg.adminPasscode.length < 12) {
    warnings.push('ADMIN_PASSCODE is shorter than 12 characters; use a stronger passcode.');
  }

  const hasSupabaseStorage = Boolean(getConfiguredSupabaseStorage());
  let storageProvider =
    cfg.storageProvider ||
    (hasSupabaseStorage
      ? 'supabase-storage'
      : cfg.isVercel
        ? 'unconfigured'
        : cfg.isServerless
          ? 'netlify-blobs'
          : 'local-disk');
  if (cfg.storageProvider === 'local-disk' && cfg.isServerless) {
    errors.push('STORAGE_PROVIDER=local-disk is unsafe on serverless hosting; use supabase-storage or netlify-blobs.');
  } else if (
    cfg.storageProvider &&
    !['local-disk', 'netlify-blobs', 'supabase-storage', 'auto'].includes(cfg.storageProvider)
  ) {
    warnings.push(
      `Unknown STORAGE_PROVIDER "${cfg.storageProvider}"; falling back to automatic storage detection.`
    );
    storageProvider = hasSupabaseStorage
      ? 'supabase-storage'
      : cfg.isVercel
        ? 'unconfigured'
        : cfg.isServerless
          ? 'netlify-blobs'
          : 'local-disk';
  }
  if (cfg.isVercel && !hasSupabaseStorage && storageProvider !== 'netlify-blobs') {
    warnings.push(
      'Media uploads on Vercel require SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (with a Supabase Storage bucket) because serverless disk storage is ephemeral.'
    );
  }

  const appUrlConfigured = Boolean(cfg.appUrl);
  if (!appUrlConfigured) {
    if (cfg.isProduction) {
      warnings.push('APP_URL is unset; set APP_URL=https://YOUR-ACTUAL-DOMAIN for canonical SEO URLs and sitemap.xml.');
    } else {
      warnings.push('APP_URL is unset; sitemap.xml and robots.txt will infer host from incoming requests.');
    }
  } else if (cfg.isProduction && !/^https:\/\//i.test(cfg.appUrl)) {
    warnings.push('APP_URL in production should use https:// to ensure secure canonical links and redirects.');
  }

  const geminiConfigured = Boolean(cfg.geminiApiKey);

  return {
    ok: errors.length === 0,
    isProduction: cfg.isProduction,
    isServerless: cfg.isServerless,
    databaseConfigured,
    sessionSecretConfigured,
    storageProvider,
    appUrlConfigured,
    geminiConfigured,
    adminPasscodeConfigured: Boolean(cfg.adminPasscode),
    errors,
    warnings,
  };
}

export function getSanitizedEnvSummary(): Record<EnvCategory, string[]> {
  const out: Record<EnvCategory, string[]> = {
    required_production: [],
    hosting_specific: [],
    optional_service: [],
    development_only: [],
  };
  for (const item of ENV_CATALOG) {
    const isSet = Boolean(process.env[item.key]?.trim());
    out[item.category].push(`${item.key}=${isSet ? '[SET]' : '[UNSET]'}`);
  }
  return out;
}

export function generateRecommendedSecretHex(): string {
  return crypto.randomBytes(32).toString('hex');
}
