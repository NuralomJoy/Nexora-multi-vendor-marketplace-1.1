import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Pool as PgPool, PoolClient as PgPoolClient } from 'pg';
import {
  allowSqliteInProduction,
  getAppConfig,
  getConfiguredDatabaseUrl,
  isProductionRuntime,
  isServerlessEnv,
} from './env.ts';
import { recordDbQueryPerf } from './perfMonitor.ts';

export interface DbRunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface DbExecutor {
  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  run(sql: string, ...params: unknown[]): Promise<DbRunResult>;
}

export class DatabaseNotConfiguredError extends Error {
  public readonly statusCode = 503;
  constructor(
    message = 'Persistent PostgreSQL database (DATABASE_URL) is not configured for this serverless deployment. Set DATABASE_URL in environment variables, or deploy via the persistent Node server (server.ts) for zero-config SQLite.'
  ) {
    super(message);
    this.name = 'DatabaseNotConfiguredError';
  }
}

export function isServerlessRuntime(): boolean {
  return isServerlessEnv();
}

export function hasDatabaseUrl(): boolean {
  return Boolean(getConfiguredDatabaseUrl());
}

export function isStrictPostgresMode(): boolean {
  if (isServerlessRuntime()) return true;
  return isProductionRuntime() && !allowSqliteInProduction();
}

export function getDatabaseDialect(): 'postgres' | 'sqlite' | 'unconfigured' {
  if (hasDatabaseUrl()) return 'postgres';
  if (isStrictPostgresMode()) return 'unconfigured';
  return 'sqlite';
}

const TABLES_WITH_ID = new Set([
  'users',
  'profiles',
  'stores',
  'categories',
  'products',
  'cart_items',
  'wishlists',
  'addresses',
  'coupons',
  'delivery_zones',
  'orders',
  'order_items',
  'payouts',
  'reviews',
  'return_requests',
  'banners',
  'notifications',
  'activity_logs',
  'payment_methods',
  'faqs',
  'support_tickets',
  'campaigns',
  'settings_history',
  'password_reset_tokens',
  'coupon_redemptions',
  'loyalty_transactions',
  'referrals',
  'fraud_alerts',
  'payment_transactions',
  'payment_submissions',
  'payment_audit_logs',
  'seller_wallets',
  'seller_ledger',
  'courier_shipments',
  'courier_webhook_logs',
  'ai_conversations',
  'ai_messages',
  'ai_knowledge_base',
  'ai_order_requests',
  'ai_admin_logs',
  'ai_usage_logs',
  'support_agents',
  'ai_feedback',
  'customer_ai_preferences',
  'facebook_connections',
  'facebook_sync_items',
  'facebook_sync_logs',
  'facebook_manual_posts',
  'support_ticket_messages',
  'premium_plans',
  'premium_payment_requests',
  'seller_rank_history',
  'mystery_box_rewards',
  'seller_mystery_box_claims',
]);

/**
 * Translates SQLite-flavored parameterized SQL into PostgreSQL-compatible SQL
 * while respecting single-quoted string literals.
 */
export function translateSqlForPostgres(rawSql: string, options?: { forRun?: boolean }): string {
  // Split into alternating outside-quote and inside-quote segments
  const parts: Array<{ text: string; quoted: boolean }> = [];
  let i = 0;
  let current = '';
  while (i < rawSql.length) {
    const ch = rawSql[i];
    if (ch === "'") {
      if (current) {
        parts.push({ text: current, quoted: false });
        current = '';
      }
      let q = "'";
      i++;
      while (i < rawSql.length) {
        q += rawSql[i];
        if (rawSql[i] === "'") {
          if (rawSql[i + 1] === "'") {
            q += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      parts.push({ text: q, quoted: true });
      continue;
    }
    current += ch;
    i++;
  }
  if (current) {
    parts.push({ text: current, quoted: false });
  }

  // Normalize datetime('now') across token boundary first
  let joined = parts
    .map((p) => {
      if (p.quoted) {
        return p.text;
      }
      return p.text;
    })
    .join('');

  // Replace datetime('now', '<+/-N> <unit>') safely before bare datetime('now')
  joined = joined.replace(
    /datetime\s*\(\s*'now'\s*,\s*'([+-]?\d+)\s+(seconds?|minutes?|hours?|days?)'\s*\)/gi,
    (_m, amount: string, unit: string) =>
      `to_char((CURRENT_TIMESTAMP AT TIME ZONE 'UTC') + INTERVAL '${Number(amount)} ${unit.toLowerCase()}', 'YYYY-MM-DD HH24:MI:SS')`
  );

  // Replace datetime('now') safely
  joined = joined.replace(
    /datetime\s*\(\s*'now'\s*\)/gi,
    "to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')"
  );

  // Re-split after datetime('now') replacement and process placeholders + SQLite keywords outside quotes
  const tokens: Array<{ text: string; quoted: boolean }> = [];
  i = 0;
  current = '';
  while (i < joined.length) {
    const ch = joined[i];
    if (ch === "'") {
      if (current) {
        tokens.push({ text: current, quoted: false });
        current = '';
      }
      let q = "'";
      i++;
      while (i < joined.length) {
        q += joined[i];
        if (joined[i] === "'") {
          if (joined[i + 1] === "'") {
            q += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      tokens.push({ text: q, quoted: true });
      continue;
    }
    current += ch;
    i++;
  }
  if (current) {
    tokens.push({ text: current, quoted: false });
  }

  let paramIndex = 0;
  let wasInsertOrIgnore = false;
  let sqlOut = tokens
    .map((tok) => {
      if (tok.quoted) return tok.text;
      let seg = tok.text;
      if (/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i.test(seg)) {
        wasInsertOrIgnore = true;
        seg = seg.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, 'INSERT INTO');
      }
      seg = seg.replace(/\bLIKE\b/gi, 'ILIKE');
      seg = seg.replace(/\?/g, () => `$${++paramIndex}`);
      return seg;
    })
    .join('');

  if (wasInsertOrIgnore && !/\bON\s+CONFLICT\b/i.test(sqlOut)) {
    sqlOut = `${sqlOut.trimEnd().replace(/;$/, '')} ON CONFLICT DO NOTHING`;
  }

  if (options?.forRun) {
    const insertMatch = sqlOut.match(/^\s*INSERT\s+INTO\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/i);
    if (insertMatch && TABLES_WITH_ID.has(insertMatch[1].toLowerCase()) && !/\bRETURNING\b/i.test(sqlOut)) {
      sqlOut = `${sqlOut.trimEnd().replace(/;$/, '')} RETURNING id`;
    }
  }

  return sqlOut;
}

// Lazy singleton drivers
let pgPool: PgPool | null = null;
let sqliteInstance: import('better-sqlite3').Database | null = null;
let schemaPromise: Promise<void> | null = null;

export interface ParsedPostgresConnection {
  host: string;
  port: number;
  user: string;
  password: string;
  rawPassword: string;
  database: string;
  sslmode: string;
  isSupabasePooler: boolean;
  isTransactionPooler: boolean;
  hasBracketWrappedPassword: boolean;
  hasLiteralPlaceholderPassword: boolean;
  hasEncodedPassword: boolean;
  hasPasswordWhitespace: boolean;
}

function safeDecodeURIComponent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Parses a PostgreSQL / Supabase connection URL safely, including passwords
 * with unencoded or percent-encoded special characters (@, :, #, /, ?, %, +, =, etc.),
 * Transaction Pooler (:6543), Session Pooler (:5432), and Direct connections.
 * Never logs or exposes the password.
 */
export function parsePostgresConnectionConfig(connStr: string): ParsedPostgresConnection {
  const clean = String(connStr || '').trim();
  if (/^https?:\/\//i.test(clean)) {
    throw new Error(
      'Invalid DATABASE_URL: received an HTTP(S) URL (such as SUPABASE_URL) instead of a PostgreSQL connection string. Copy the postgresql:// Transaction Pooler URI from Supabase → Project Settings → Database → Connect.'
    );
  }
  if (!/^postgres(?:ql)?:\/\//i.test(clean)) {
    throw new Error('Invalid DATABASE_URL: connection string must start with postgresql:// or postgres://.');
  }

  // Anchor on host(:port)/db?query#hash so unencoded '?', '#', '@', ':', '/' inside password never break parsing
  const match = clean.match(
    /^postgres(?:ql)?:\/\/(.+)@(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9._-]+)(?::(\d+))?(?:\/([^?#]*))?(?:\?([^#]*))?(?:#.*)?$/i
  );

  if (!match) {
    throw new Error(
      'Invalid DATABASE_URL format. Expected postgresql://USER:PASSWORD@HOST:PORT/DATABASE?sslmode=require'
    );
  }

  const [, authPart, rawHost, rawPort, rawDatabase = 'postgres', queryString = ''] = match;
  const params = new URLSearchParams(queryString);
  const sslmode = String(params.get('sslmode') || '').trim().toLowerCase();

  const firstColonAuth = authPart.indexOf(':');
  const rawUser = firstColonAuth >= 0 ? authPart.slice(0, firstColonAuth) : authPart;
  const rawPassword = firstColonAuth >= 0 ? authPart.slice(firstColonAuth + 1) : '';

  const user = safeDecodeURIComponent(rawUser).trim();
  const password = safeDecodeURIComponent(rawPassword);

  if (!user) {
    throw new Error('Invalid DATABASE_URL: username is missing.');
  }

  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1).trim() : rawHost.trim();
  const port = rawPort ? Number(rawPort) : 5432;
  const database = safeDecodeURIComponent(rawDatabase).trim() || 'postgres';

  if (!host) {
    throw new Error('Invalid DATABASE_URL: hostname is missing.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid DATABASE_URL: port must be a valid integer between 1 and 65535.');
  }

  const isSupabasePooler = /\.pooler\.supabase\.com$/i.test(host);
  const isTransactionPooler =
    isSupabasePooler && (port === 6543 || params.get('pgbouncer') === 'true');
  const hasBracketWrappedPassword =
    rawPassword.startsWith('[') && rawPassword.endsWith(']') && rawPassword.length >= 2;
  const hasLiteralPlaceholderPassword = /your[-_]?password|\[password\]/i.test(password);
  const hasEncodedPassword = rawPassword !== password;
  const hasPasswordWhitespace = /^\s|\s$/.test(rawPassword) || /^\s|\s$/.test(password);

  return {
    host,
    port,
    user,
    password,
    rawPassword,
    database,
    sslmode,
    isSupabasePooler,
    isTransactionPooler,
    hasBracketWrappedPassword,
    hasLiteralPlaceholderPassword,
    hasEncodedPassword,
    hasPasswordWhitespace,
  };
}

export function buildPostgresSslConfig(
  connStr: string
): { rejectUnauthorized: boolean; ca?: string } | undefined {
  const cleanConn = String(connStr || '').trim();
  const disableSsl =
    /sslmode=disable/i.test(cleanConn) ||
    (/(?:^|[@/])(localhost|127\.0\.0\.1|\[::1\])(?:[:/?]|$)/i.test(cleanConn) &&
      !/sslmode=(require|verify-ca|verify-full)/i.test(cleanConn));

  if (disableSsl) {
    return undefined;
  }
  if (/sslmode=(verify-ca|verify-full)/i.test(cleanConn)) {
    return { rejectUnauthorized: true };
  }
  if (/(\.supabase\.co|\.pooler\.supabase\.com|[?&]sslmode=(require|prefer|allow)\b|[?&]ssl=no-verify\b)/i.test(cleanConn)) {
    return { rejectUnauthorized: false };
  }
  return { rejectUnauthorized: true };
}

function isSelfSignedTlsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '');
  const message = String((err as { message?: unknown }).message || '');
  return (
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    /self[- ]signed certificate|unable to verify the first certificate/i.test(message)
  );
}

async function createPgPoolWithSsl(
  sslOverride?: { rejectUnauthorized: boolean; ca?: string },
  passwordOverride?: string
): Promise<PgPool> {
  const { databaseUrl: connStr } = getAppConfig();
  if (!connStr) {
    throw new DatabaseNotConfiguredError();
  }
  const pgMod = await import('pg');
  const pg = pgMod.default || pgMod;

  // Ensure BIGINT (COUNT) and NUMERIC parse to JS numbers instead of strings
  pg.types.setTypeParser(20, (val: string) => parseInt(val, 10));
  pg.types.setTypeParser(1700, (val: string) => parseFloat(val));

  const parsed = parsePostgresConnectionConfig(connStr);
  const resolvedSsl = sslOverride !== undefined ? sslOverride : buildPostgresSslConfig(connStr);
  const pool = new pg.Pool({
    host: parsed.host,
    port: parsed.port,
    user: parsed.user,
    password: passwordOverride !== undefined ? passwordOverride : parsed.password,
    database: parsed.database,
    ssl: resolvedSsl,
    max: isServerlessRuntime() ? 5 : 12,
    idleTimeoutMillis: 15000,
    connectionTimeoutMillis: 15000,
    allowExitOnIdle: isServerlessRuntime(),
  });
  pool.on('error', (err) => {
    console.error('[NEXORA PG POOL ERROR]', sanitizeDatabaseErrorMessage(err));
  });
  return pool;
}

async function getPgPool(): Promise<PgPool> {
  if (pgPool) return pgPool;
  pgPool = await createPgPoolWithSsl();
  return pgPool;
}

async function getSqliteDb(): Promise<import('better-sqlite3').Database> {
  if (sqliteInstance) return sqliteInstance;
  if (isStrictPostgresMode()) {
    throw new DatabaseNotConfiguredError(
      'Persistent PostgreSQL database (DATABASE_URL) is required in production/serverless mode. Silent SQLite fallback is disabled.'
    );
  }
  const dataDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const dbPath = path.join(dataDir, 'nexora.db');
  const mod = await import('better-sqlite3');
  const Database = mod.default;
  const instance = new Database(dbPath);
  instance.pragma('journal_mode = WAL');
  instance.pragma('foreign_keys = ON');
  sqliteInstance = instance;
  return instance;
}

function makePgExecutor(client: { query: PgPoolClient['query'] }): DbExecutor {
  return {
    async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
      const t0 = performance.now();
      let ok = true;
      try {
        const translated = translateSqlForPostgres(sql);
        const res = await client.query(translated, params);
        return res.rows[0] as T | undefined;
      } catch (err) {
        ok = false;
        throw err;
      } finally {
        recordDbQueryPerf(sql, performance.now() - t0, ok);
      }
    },
    async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      const t0 = performance.now();
      let ok = true;
      try {
        const translated = translateSqlForPostgres(sql);
        const res = await client.query(translated, params);
        return res.rows as T[];
      } catch (err) {
        ok = false;
        throw err;
      } finally {
        recordDbQueryPerf(sql, performance.now() - t0, ok);
      }
    },
    async run(sql: string, ...params: unknown[]): Promise<DbRunResult> {
      const t0 = performance.now();
      let ok = true;
      try {
        const translated = translateSqlForPostgres(sql, { forRun: true });
        const res = await client.query(translated, params);
        const firstRow = res.rows[0] as { id?: number | string } | undefined;
        return {
          changes: res.rowCount ?? 0,
          lastInsertRowid: firstRow?.id !== undefined ? Number(firstRow.id) : 0,
        };
      } catch (err) {
        ok = false;
        throw err;
      } finally {
        recordDbQueryPerf(sql, performance.now() - t0, ok);
      }
    },
  };
}

function makeSqliteExecutor(instance: import('better-sqlite3').Database): DbExecutor {
  return {
    async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
      const t0 = performance.now();
      let ok = true;
      try {
        return instance.prepare(sql).get(...params) as T | undefined;
      } catch (err) {
        ok = false;
        throw err;
      } finally {
        recordDbQueryPerf(sql, performance.now() - t0, ok);
      }
    },
    async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      const t0 = performance.now();
      let ok = true;
      try {
        return instance.prepare(sql).all(...params) as T[];
      } catch (err) {
        ok = false;
        throw err;
      } finally {
        recordDbQueryPerf(sql, performance.now() - t0, ok);
      }
    },
    async run(sql: string, ...params: unknown[]): Promise<DbRunResult> {
      const t0 = performance.now();
      let ok = true;
      try {
        const info = instance.prepare(sql).run(...params);
        return {
          changes: info.changes,
          lastInsertRowid: Number(info.lastInsertRowid || 0),
        };
      } catch (err) {
        ok = false;
        throw err;
      } finally {
        recordDbQueryPerf(sql, performance.now() - t0, ok);
      }
    },
  };
}

// Async local SQLite transaction serialization lock to mimic Postgres ACID tx safety
let sqliteTxChain: Promise<unknown> = Promise.resolve();

export const db: DbExecutor & {
  readonly dialect: 'postgres' | 'sqlite' | 'unconfigured';
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
} = {
  get dialect() {
    return getDatabaseDialect();
  },

  async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    if (hasDatabaseUrl()) {
      const pool = await getPgPool();
      return makePgExecutor(pool).get<T>(sql, ...params);
    }
    const sqlite = await getSqliteDb();
    return makeSqliteExecutor(sqlite).get<T>(sql, ...params);
  },

  async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
    if (hasDatabaseUrl()) {
      const pool = await getPgPool();
      return makePgExecutor(pool).all<T>(sql, ...params);
    }
    const sqlite = await getSqliteDb();
    return makeSqliteExecutor(sqlite).all<T>(sql, ...params);
  },

  async run(sql: string, ...params: unknown[]): Promise<DbRunResult> {
    if (hasDatabaseUrl()) {
      const pool = await getPgPool();
      return makePgExecutor(pool).run(sql, ...params);
    }
    const sqlite = await getSqliteDb();
    return makeSqliteExecutor(sqlite).run(sql, ...params);
  },

  async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
    if (hasDatabaseUrl()) {
      const pool = await getPgPool();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const exec = makePgExecutor(client);
        const out = await fn(exec);
        await client.query('COMMIT');
        return out;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    const sqlite = await getSqliteDb();
    const runTx = async (): Promise<T> => {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const out = await fn(makeSqliteExecutor(sqlite));
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        try {
          sqlite.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    };
    const next = sqliteTxChain.then(runTx, runTx);
    sqliteTxChain = next.catch(() => {});
    return next;
  },
};

const POSTGRES_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    username TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('customer', 'seller', 'admin')),
    admin_label TEXT NOT NULL DEFAULT 'Super Admin',
    admin_permissions TEXT NOT NULL DEFAULT '["*"]',
    token_version INTEGER NOT NULL DEFAULT 1,
    loyalty_points INTEGER NOT NULL DEFAULT 0,
    referral_code TEXT DEFAULT '',
    referred_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    is_suspended INTEGER NOT NULL DEFAULT 0,
    division TEXT DEFAULT 'Dhaka',
    district TEXT DEFAULT 'Dhaka',
    premium_status TEXT NOT NULL DEFAULT 'none',
    premium_plan_id INTEGER,
    premium_plan_name TEXT DEFAULT '',
    premium_expires_at TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS profiles (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT DEFAULT '',
    gender TEXT DEFAULT '',
    date_of_birth TEXT DEFAULT '',
    address TEXT DEFAULT '',
    avatar_url TEXT DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS stores (
    id SERIAL PRIMARY KEY,
    owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    description TEXT DEFAULT '',
    tagline TEXT DEFAULT '',
    banner_url TEXT DEFAULT '',
    logo_url TEXT DEFAULT '',
    verification_note TEXT DEFAULT '',
    business_doc_ref TEXT DEFAULT '',
    division TEXT DEFAULT 'Dhaka',
    district TEXT DEFAULT 'Dhaka',
    accent_color TEXT DEFAULT '#1746A2',
    verified INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('active', 'pending', 'suspended')),
    rating_avg DOUBLE PRECISION NOT NULL DEFAULT 0,
    seller_rank TEXT NOT NULL DEFAULT 'Bronze Seller',
    rank_updated_at TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS categories (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    slug TEXT NOT NULL UNIQUE,
    parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    icon_name TEXT NOT NULL DEFAULT 'Package',
    image_url TEXT DEFAULT '',
    description TEXT DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_visible INTEGER NOT NULL DEFAULT 1,
    is_featured INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS products (
    id SERIAL PRIMARY KEY,
    seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    subcategory TEXT DEFAULT '',
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    brand TEXT NOT NULL DEFAULT 'Generic',
    description TEXT NOT NULL,
    specifications_json TEXT NOT NULL DEFAULT '{}',
    reference_price INTEGER NOT NULL CHECK(reference_price >= 0),
    selling_price INTEGER NOT NULL CHECK(selling_price >= 0),
    discount_percent INTEGER NOT NULL DEFAULT 0 CHECK(discount_percent >= 0 AND discount_percent <= 90),
    stock_qty INTEGER NOT NULL DEFAULT 0 CHECK(stock_qty >= 0),
    image_url TEXT DEFAULT '',
    gallery_json TEXT NOT NULL DEFAULT '[]',
    variants_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('draft', 'pending', 'pending_review', 'approved', 'rejected', 'published', 'archived')),
    rejection_reason TEXT DEFAULT '',
    reviewed_by TEXT DEFAULT '',
    reviewed_at TEXT DEFAULT '',
    published_at TEXT DEFAULT '',
    archived_at TEXT DEFAULT '',
    seo_title TEXT DEFAULT '',
    seo_description TEXT DEFAULT '',
    fb_caption_en TEXT DEFAULT '',
    fb_caption_bn TEXT DEFAULT '',
    fb_posted_at TEXT DEFAULT '',
    fb_post_url TEXT DEFAULT '',
    fb_page_name TEXT DEFAULT '',
    fb_post_count INTEGER NOT NULL DEFAULT 0,
    verification_status TEXT NOT NULL DEFAULT 'awaiting_verification' CHECK(verification_status IN ('verified_reference', 'awaiting_verification')),
    source_reference TEXT DEFAULT '',
    fb_post_id TEXT DEFAULT '',
    is_featured INTEGER NOT NULL DEFAULT 0,
    is_flash_sale INTEGER NOT NULL DEFAULT 0,
    is_trending INTEGER NOT NULL DEFAULT 0,
    is_best_seller INTEGER NOT NULL DEFAULT 0,
    is_new_arrival INTEGER NOT NULL DEFAULT 0,
    free_delivery INTEGER NOT NULL DEFAULT 0,
    condition TEXT NOT NULL DEFAULT 'new' CHECK(condition IN ('new', 'refurbished')),
    rating_avg DOUBLE PRECISION NOT NULL DEFAULT 0,
    review_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    updated_at TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS cart_items (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    guest_session_id TEXT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    variant_label TEXT NOT NULL DEFAULT 'Standard',
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS wishlists (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    UNIQUE(user_id, product_id)
  );

  CREATE TABLE IF NOT EXISTS addresses (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label TEXT NOT NULL DEFAULT 'Home',
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    division TEXT NOT NULL,
    district TEXT NOT NULL,
    upazila TEXT NOT NULL,
    full_address TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS coupons (
    id SERIAL PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    discount_type TEXT NOT NULL CHECK(discount_type IN ('percent', 'fixed')),
    discount_value INTEGER NOT NULL CHECK(discount_value > 0),
    min_order_amount INTEGER NOT NULL DEFAULT 0,
    max_discount INTEGER NOT NULL DEFAULT 0,
    max_uses INTEGER NOT NULL DEFAULT 0,
    used_count INTEGER NOT NULL DEFAULT 0,
    per_user_limit INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    expires_at TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    reset_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS delivery_zones (
    id SERIAL PRIMARY KEY,
    division TEXT NOT NULL UNIQUE,
    standard_charge INTEGER NOT NULL,
    express_charge INTEGER NOT NULL,
    estimated_days TEXT NOT NULL,
    free_threshold INTEGER NOT NULL DEFAULT 5000,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    courier_name TEXT NOT NULL DEFAULT 'NEXORA Express',
    courier_phone TEXT NOT NULL DEFAULT '',
    city_area_rules TEXT NOT NULL DEFAULT '',
    return_policy TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS orders (
    id SERIAL PRIMARY KEY,
    order_number TEXT NOT NULL UNIQUE,
    customer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    division TEXT NOT NULL,
    district TEXT NOT NULL,
    upazila TEXT NOT NULL,
    full_address TEXT NOT NULL,
    delivery_instructions TEXT DEFAULT '',
    payment_method TEXT NOT NULL CHECK(payment_method IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz')),
    bkash_tx_id TEXT DEFAULT '',
    bkash_sender_number TEXT DEFAULT '',
    payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending', 'under_review', 'verified', 'rejected', 'failed', 'refund_pending', 'refunded')),
    order_status TEXT NOT NULL DEFAULT 'pending' CHECK(order_status IN ('pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'returned')),
    subtotal INTEGER NOT NULL,
    delivery_charge INTEGER NOT NULL,
    discount_amount INTEGER NOT NULL DEFAULT 0,
    coupon_code TEXT DEFAULT '',
    loyalty_points_used INTEGER NOT NULL DEFAULT 0,
    loyalty_discount INTEGER NOT NULL DEFAULT 0,
    loyalty_points_earned INTEGER NOT NULL DEFAULT 0,
    gateway_session_id TEXT DEFAULT '',
    additional_fee INTEGER NOT NULL DEFAULT 0,
    total_amount INTEGER NOT NULL,
    tracking_number TEXT DEFAULT '',
    courier_name TEXT DEFAULT '',
    steadfast_consignment_id TEXT DEFAULT '',
    steadfast_tracking_code TEXT DEFAULT '',
    steadfast_status TEXT DEFAULT '',
    ai_order_id INTEGER DEFAULT NULL,
    payment_receipt_url TEXT DEFAULT '',
    payment_verified_at TEXT DEFAULT '',
    payment_rejection_reason TEXT DEFAULT '',
    cod_status TEXT NOT NULL DEFAULT 'none' CHECK(cod_status IN ('none', 'pending', 'collected', 'reconciled')),
    cod_collected_amount INTEGER NOT NULL DEFAULT 0,
    cod_collected_by TEXT DEFAULT '',
    cod_collected_at TEXT DEFAULT '',
    cod_reconciled_at TEXT DEFAULT '',
    cod_note TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS coupon_redemptions (
    id SERIAL PRIMARY KEY,
    coupon_id INTEGER NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    customer_phone TEXT DEFAULT '',
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
    product_name TEXT NOT NULL,
    variant_label TEXT NOT NULL DEFAULT 'Standard',
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    unit_price INTEGER NOT NULL,
    line_total INTEGER NOT NULL,
    commission_rate DOUBLE PRECISION NOT NULL DEFAULT 0.10,
    commission_amount INTEGER NOT NULL,
    seller_earning INTEGER NOT NULL,
    fulfillment_status TEXT NOT NULL DEFAULT 'pending' CHECK(fulfillment_status IN ('pending', 'packed', 'shipped', 'delivered', 'cancelled', 'returned')),
    tracking_number TEXT DEFAULT '',
    courier_name TEXT DEFAULT '',
    fulfilled_at TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS payouts (
    id SERIAL PRIMARY KEY,
    store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL CHECK(amount > 0),
    method TEXT NOT NULL CHECK(method IN ('bkash', 'nagad', 'rocket', 'bank')),
    account_details TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'paid', 'rejected')),
    requested_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    processed_at TEXT DEFAULT '',
    admin_note TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id SERIAL PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_name TEXT NOT NULL,
    rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
    comment TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('approved', 'pending', 'hidden')),
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS return_requests (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'refunded')),
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS banners (
    id SERIAL PRIMARY KEY,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL,
    badge_text TEXT DEFAULT '',
    cta_label TEXT NOT NULL DEFAULT 'Shop Now',
    cta_link TEXT NOT NULL DEFAULT 'catalog',
    image_url TEXT NOT NULL,
    theme_variant TEXT NOT NULL DEFAULT 'navy',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS site_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    role_target TEXT DEFAULT 'all',
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS activity_logs (
    id SERIAL PRIMARY KEY,
    actor_id INTEGER,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT DEFAULT '',
    details TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS payment_methods (
    id SERIAL PRIMARY KEY,
    code TEXT NOT NULL UNIQUE CHECK(code IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz')),
    display_name TEXT NOT NULL,
    payment_type TEXT NOT NULL DEFAULT 'manual' CHECK(payment_type IN ('cod', 'manual', 'gateway_ready')),
    is_enabled INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 1,
    merchant_account TEXT DEFAULT '',
    account_type TEXT DEFAULT 'Personal',
    instructions TEXT DEFAULT '',
    verification_rules TEXT DEFAULT '',
    bank_details TEXT DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS faqs (
    id SERIAL PRIMARY KEY,
    category TEXT NOT NULL DEFAULT 'General',
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 1,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS support_tickets (
    id SERIAL PRIMARY KEY,
    ticket_code TEXT DEFAULT '',
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    account_type TEXT NOT NULL DEFAULT 'customer',
    customer_name TEXT NOT NULL,
    customer_email TEXT DEFAULT '',
    customer_phone TEXT DEFAULT '',
    category TEXT NOT NULL DEFAULT 'General Inquiry',
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    attachment_url TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'in_progress', 'waiting_customer', 'resolved', 'closed')),
    admin_reply TEXT DEFAULT '',
    replied_by TEXT DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS campaigns (
    id SERIAL PRIMARY KEY,
    title TEXT NOT NULL,
    subtitle TEXT DEFAULT '',
    badge_text TEXT DEFAULT '',
    discount_label TEXT DEFAULT '',
    target_flag TEXT DEFAULT 'flash',
    start_at TEXT DEFAULT '',
    end_at TEXT DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS settings_history (
    id SERIAL PRIMARY KEY,
    actor_id INTEGER,
    actor_name TEXT NOT NULL,
    summary TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS loyalty_transactions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    points_delta INTEGER NOT NULL,
    balance_after INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS referrals (
    id SERIAL PRIMARY KEY,
    referrer_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    referred_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    referral_code TEXT NOT NULL,
    bonus_points INTEGER NOT NULL DEFAULT 50,
    status TEXT NOT NULL DEFAULT 'credited' CHECK(status IN ('pending', 'credited')),
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS fraud_alerts (
    id SERIAL PRIMARY KEY,
    order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    phone TEXT DEFAULT '',
    risk_score INTEGER NOT NULL DEFAULT 0,
    severity TEXT NOT NULL DEFAULT 'low' CHECK(severity IN ('low', 'medium', 'high')),
    reason TEXT NOT NULL,
    details_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'resolved', 'dismissed', 'blocked')),
    resolved_by TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    resolved_at TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS payment_transactions (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    gateway_code TEXT NOT NULL CHECK(gateway_code IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz')),
    tx_type TEXT NOT NULL DEFAULT 'payment' CHECK(tx_type IN ('payment', 'refund')),
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'BDT',
    merchant_invoice TEXT NOT NULL,
    gateway_trx_id TEXT DEFAULT '',
    gateway_val_id TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'initiated' CHECK(status IN ('initiated', 'pending', 'verified', 'failed', 'refunded', 'reconciled')),
    raw_payload TEXT DEFAULT '',
    verified_at TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS payment_submissions (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    order_number TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    payment_method TEXT NOT NULL CHECK(payment_method IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz')),
    expected_amount INTEGER NOT NULL,
    submitted_amount INTEGER NOT NULL DEFAULT 0,
    received_amount INTEGER NOT NULL DEFAULT 0,
    sender_number TEXT DEFAULT '',
    trx_id TEXT DEFAULT '',
    trx_id_norm TEXT DEFAULT '',
    sender_bank_name TEXT DEFAULT '',
    receipt_url TEXT DEFAULT '',
    note TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'under_review', 'verified', 'rejected', 'refund_pending', 'refunded')),
    rejection_reason TEXT DEFAULT '',
    verified_by TEXT DEFAULT '',
    verified_at TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS payment_audit_logs (
    id SERIAL PRIMARY KEY,
    submission_id INTEGER REFERENCES payment_submissions(id) ON DELETE SET NULL,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    order_number TEXT NOT NULL,
    actor_id INTEGER,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    previous_status TEXT DEFAULT '',
    new_status TEXT DEFAULT '',
    amount INTEGER NOT NULL DEFAULT 0,
    details TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS seller_wallets (
    id SERIAL PRIMARY KEY,
    store_id INTEGER NOT NULL UNIQUE REFERENCES stores(id) ON DELETE CASCADE,
    seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    available_balance INTEGER NOT NULL DEFAULT 0,
    pending_escrow INTEGER NOT NULL DEFAULT 0,
    total_earned INTEGER NOT NULL DEFAULT 0,
    total_paid_out INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS seller_ledger (
    id SERIAL PRIMARY KEY,
    store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    payout_id INTEGER REFERENCES payouts(id) ON DELETE SET NULL,
    entry_type TEXT NOT NULL CHECK(entry_type IN ('escrow_hold', 'earning_credit', 'refund_debit', 'payout_debit', 'adjustment')),
    amount INTEGER NOT NULL,
    balance_after INTEGER NOT NULL DEFAULT 0,
    note TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS courier_shipments (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    order_number TEXT NOT NULL,
    store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
    courier_code TEXT NOT NULL DEFAULT 'steadfast',
    consignment_id TEXT DEFAULT '',
    tracking_code TEXT DEFAULT '',
    invoice TEXT NOT NULL,
    recipient_name TEXT NOT NULL,
    recipient_phone TEXT NOT NULL,
    recipient_address TEXT NOT NULL,
    cod_amount INTEGER NOT NULL DEFAULT 0,
    delivery_type INTEGER NOT NULL DEFAULT 0,
    courier_status TEXT NOT NULL DEFAULT 'in_review',
    note TEXT DEFAULT '',
    raw_payload TEXT DEFAULT '',
    last_synced_at TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS courier_webhook_logs (
    id SERIAL PRIMARY KEY,
    courier_code TEXT NOT NULL DEFAULT 'steadfast',
    consignment_id TEXT DEFAULT '',
    invoice TEXT DEFAULT '',
    tracking_code TEXT DEFAULT '',
    event_status TEXT DEFAULT '',
    raw_payload TEXT DEFAULT '',
    processed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS ai_conversations (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    guest_session_id TEXT DEFAULT '',
    language TEXT NOT NULL DEFAULT 'en' CHECK(language IN ('en', 'bn')),
    mode TEXT NOT NULL DEFAULT 'customer' CHECK(mode IN ('customer', 'seller', 'admin')),
    title TEXT DEFAULT '',
    escalated_ticket_id INTEGER REFERENCES support_tickets(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS ai_messages (
    id SERIAL PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
    sender_role TEXT NOT NULL CHECK(sender_role IN ('customer', 'seller', 'ai', 'admin')),
    content TEXT NOT NULL,
    intent TEXT DEFAULT '',
    model_used TEXT DEFAULT '',
    metadata_json TEXT DEFAULT '{}',
    feedback TEXT DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS ai_knowledge_base (
    id SERIAL PRIMARY KEY,
    category TEXT NOT NULL DEFAULT 'Policy',
    language TEXT NOT NULL DEFAULT 'en' CHECK(language IN ('en', 'bn')),
    title TEXT NOT NULL,
    keywords TEXT DEFAULT '',
    content TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS ai_order_requests (
    id SERIAL PRIMARY KEY,
    conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL,
    customer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    division TEXT NOT NULL DEFAULT 'Dhaka',
    district TEXT NOT NULL DEFAULT 'Dhaka',
    upazila TEXT NOT NULL DEFAULT 'Dhaka Metro',
    full_address TEXT NOT NULL,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    product_name TEXT NOT NULL,
    variant_label TEXT NOT NULL DEFAULT 'Standard',
    quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity > 0),
    unit_price INTEGER NOT NULL DEFAULT 0,
    delivery_charge INTEGER NOT NULL DEFAULT 0,
    total_amount INTEGER NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL DEFAULT 'cod' CHECK(payment_method IN ('cod', 'bkash')),
    bkash_tx_id TEXT DEFAULT '',
    bkash_sender_number TEXT DEFAULT '',
    ai_summary TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending_admin_approval' CHECK(status IN ('pending_admin_approval', 'approved', 'rejected', 'converted')),
    reviewed_by TEXT DEFAULT '',
    admin_note TEXT DEFAULT '',
    converted_order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    converted_order_number TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    reviewed_at TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS ai_response_cache (
    cache_key TEXT PRIMARY KEY,
    language TEXT NOT NULL DEFAULT 'en',
    intent TEXT DEFAULT '',
    response_json TEXT NOT NULL,
    expires_at BIGINT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS ai_admin_logs (
    id SERIAL PRIMARY KEY,
    admin_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    module_name TEXT NOT NULL,
    prompt TEXT DEFAULT '',
    model_used TEXT DEFAULT '',
    result_summary TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS ai_usage_logs (
    id SERIAL PRIMARY KEY,
    conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL,
    channel TEXT NOT NULL DEFAULT 'text',
    intent TEXT DEFAULT '',
    language TEXT NOT NULL DEFAULT 'en',
    model_used TEXT DEFAULT '',
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    cache_hit INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ok',
    error_message TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS support_agents (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    display_name TEXT NOT NULL,
    email TEXT DEFAULT '',
    specialty TEXT NOT NULL DEFAULT 'General Support',
    availability_status TEXT NOT NULL DEFAULT 'online' CHECK(availability_status IN ('online', 'busy', 'offline')),
    is_active INTEGER NOT NULL DEFAULT 1,
    max_concurrent_chats INTEGER NOT NULL DEFAULT 5,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS ai_feedback (
    id SERIAL PRIMARY KEY,
    conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL,
    message_id INTEGER REFERENCES ai_messages(id) ON DELETE SET NULL,
    ticket_id INTEGER REFERENCES support_tickets(id) ON DELETE SET NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    rating INTEGER DEFAULT NULL,
    sentiment TEXT NOT NULL DEFAULT 'neutral' CHECK(sentiment IN ('up', 'down', 'neutral')),
    comment TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS customer_ai_preferences (
    id SERIAL PRIMARY KEY,
    user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    guest_session_id TEXT DEFAULT '',
    personalization_consent INTEGER NOT NULL DEFAULT 1,
    recently_viewed_json TEXT NOT NULL DEFAULT '[]',
    preferred_language TEXT NOT NULL DEFAULT 'auto',
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS admin_roles (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    role_name TEXT NOT NULL DEFAULT 'Super Admin',
    permissions_json TEXT NOT NULL DEFAULT '["*"]',
    is_active INTEGER NOT NULL DEFAULT 1,
    assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS admin_security (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    passcode_hash TEXT NOT NULL DEFAULT '',
    passcode_source TEXT NOT NULL DEFAULT 'env' CHECK(passcode_source IN ('env', 'claim', 'rotated')),
    passcode_updated_at TEXT NOT NULL DEFAULT '',
    password_updated_at TEXT NOT NULL DEFAULT '',
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT NOT NULL DEFAULT '',
    last_login_at TEXT NOT NULL DEFAULT '',
    last_login_ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS facebook_connections (
    id SERIAL PRIMARY KEY,
    page_id TEXT NOT NULL UNIQUE,
    page_name TEXT NOT NULL DEFAULT '',
    page_category TEXT DEFAULT '',
    page_picture_url TEXT DEFAULT '',
    page_link TEXT DEFAULT '',
    encrypted_access_token TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'connected' CHECK(status IN ('connected', 'token_expired', 'revoked', 'disconnected')),
    auto_sync_enabled INTEGER NOT NULL DEFAULT 1,
    webhook_subscribed INTEGER NOT NULL DEFAULT 0,
    default_store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
    last_checked_at TEXT DEFAULT '',
    last_synced_at TEXT DEFAULT '',
    last_error TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS facebook_sync_items (
    id SERIAL PRIMARY KEY,
    connection_id INTEGER REFERENCES facebook_connections(id) ON DELETE SET NULL,
    fb_page_id TEXT NOT NULL,
    fb_post_id TEXT NOT NULL UNIQUE,
    fb_post_url TEXT DEFAULT '',
    post_message TEXT DEFAULT '',
    post_images_json TEXT NOT NULL DEFAULT '[]',
    post_created_time TEXT DEFAULT '',
    extracted_name TEXT DEFAULT '',
    extracted_description TEXT DEFAULT '',
    extracted_price_bdt INTEGER DEFAULT NULL,
    extracted_category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    extracted_category_name TEXT DEFAULT '',
    extracted_brand TEXT DEFAULT '',
    extracted_stock_qty INTEGER DEFAULT NULL,
    ai_confidence TEXT NOT NULL DEFAULT 'medium' CHECK(ai_confidence IN ('high', 'medium', 'low')),
    ai_model_used TEXT DEFAULT '',
    missing_fields_json TEXT NOT NULL DEFAULT '[]',
    extraction_raw_json TEXT DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'failed')),
    rejection_reason TEXT DEFAULT '',
    last_error TEXT DEFAULT '',
    retry_count INTEGER NOT NULL DEFAULT 0,
    published_product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    reviewed_by TEXT DEFAULT '',
    reviewed_at TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
    updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS facebook_sync_logs (
    id SERIAL PRIMARY KEY,
    connection_id INTEGER REFERENCES facebook_connections(id) ON DELETE SET NULL,
    trigger_source TEXT NOT NULL DEFAULT 'manual',
    fb_post_id TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'success' CHECK(status IN ('success', 'partial', 'failed', 'skipped')),
    items_detected INTEGER NOT NULL DEFAULT 0,
    items_created INTEGER NOT NULL DEFAULT 0,
    items_skipped INTEGER NOT NULL DEFAULT 0,
    items_failed INTEGER NOT NULL DEFAULT 0,
    error_message TEXT DEFAULT '',
    raw_summary TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS facebook_manual_posts (
    id SERIAL PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    language TEXT NOT NULL DEFAULT 'en' CHECK(language IN ('en', 'bn', 'both')),
    caption_text TEXT NOT NULL DEFAULT '',
    product_url TEXT DEFAULT '',
    fb_post_url TEXT DEFAULT '',
    posted_by TEXT DEFAULT '',
    note TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    description TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
  );

  CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
  CREATE INDEX IF NOT EXISTS idx_products_store ON products(store_id);
  CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
  CREATE INDEX IF NOT EXISTS idx_products_status_cat ON products(status, category_id);
  CREATE INDEX IF NOT EXISTS idx_products_status_store ON products(status, store_id);
  CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
  CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
  CREATE INDEX IF NOT EXISTS idx_order_items_store ON order_items(store_id);
  CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id);
  CREATE INDEX IF NOT EXISTS idx_payouts_store ON payouts(store_id);
  CREATE INDEX IF NOT EXISTS idx_reviews_prod_status ON reviews(product_id, status);
  CREATE INDEX IF NOT EXISTS idx_reviews_product_user ON reviews(product_id, user_id);
  CREATE INDEX IF NOT EXISTS idx_cart_user ON cart_items(user_id);
  CREATE INDEX IF NOT EXISTS idx_cart_guest ON cart_items(guest_session_id);
  CREATE INDEX IF NOT EXISTS idx_support_user ON support_tickets(user_id);
  CREATE INDEX IF NOT EXISTS idx_reset_tokens_user ON password_reset_tokens(user_id);
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
  CREATE INDEX IF NOT EXISTS idx_notifications_role_created ON notifications(role_target, created_at);
  CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON activity_logs(created_at);
  CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_lookup ON coupon_redemptions(coupon_id, user_id, customer_phone);
  CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at);
  CREATE INDEX IF NOT EXISTS idx_loyalty_user ON loyalty_transactions(user_id);
  CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_user_id);
  CREATE INDEX IF NOT EXISTS idx_fraud_status ON fraud_alerts(status, order_id);
  CREATE INDEX IF NOT EXISTS idx_pay_tx_order ON payment_transactions(order_id);
  CREATE INDEX IF NOT EXISTS idx_pay_tx_gw ON payment_transactions(gateway_trx_id);
  CREATE INDEX IF NOT EXISTS idx_pay_sub_order ON payment_submissions(order_id);
  CREATE INDEX IF NOT EXISTS idx_pay_sub_status ON payment_submissions(status, payment_method);
  CREATE INDEX IF NOT EXISTS idx_pay_sub_trx ON payment_submissions(trx_id_norm);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_pay_sub_unique_trx ON payment_submissions(payment_method, trx_id_norm) WHERE trx_id_norm <> '' AND status IN ('pending', 'under_review', 'verified', 'refund_pending');
  CREATE INDEX IF NOT EXISTS idx_pay_audit_order ON payment_audit_logs(order_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_seller_ledger_store ON seller_ledger(store_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_courier_shipments_order ON courier_shipments(order_id);
  CREATE INDEX IF NOT EXISTS idx_courier_shipments_cid ON courier_shipments(consignment_id);
  CREATE INDEX IF NOT EXISTS idx_ai_messages_conv ON ai_messages(conversation_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_ai_order_requests_status ON ai_order_requests(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_created ON ai_usage_logs(created_at);
  CREATE INDEX IF NOT EXISTS idx_admin_roles_user ON admin_roles(user_id, is_active);
  CREATE INDEX IF NOT EXISTS idx_admin_security_user ON admin_security(user_id);
  CREATE INDEX IF NOT EXISTS idx_fb_sync_items_status ON facebook_sync_items(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_fb_sync_items_page ON facebook_sync_items(fb_page_id, status);
  CREATE INDEX IF NOT EXISTS idx_fb_sync_logs_created ON facebook_sync_logs(created_at);
  CREATE INDEX IF NOT EXISTS idx_fb_manual_posts_product ON facebook_manual_posts(product_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_products_home_active ON products(status, is_featured, is_best_seller, rating_avg);
  CREATE INDEX IF NOT EXISTS idx_order_items_prod_qty ON order_items(product_id, order_id, quantity);
  CREATE INDEX IF NOT EXISTS idx_ai_conv_guest_mode ON ai_conversations(guest_session_id, mode, updated_at);
  CREATE INDEX IF NOT EXISTS idx_ai_conv_user_mode ON ai_conversations(user_id, mode, updated_at);
  CREATE INDEX IF NOT EXISTS idx_categories_visible_sort ON categories(is_visible, sort_order);
`;

async function initPostgresSchema(): Promise<void> {
  let pool = await getPgPool();
  try {
    await pool.query(POSTGRES_SCHEMA_SQL);
  } catch (err) {
    const { databaseUrl: connStr } = getAppConfig();
    const explicitStrict = /sslmode=(verify-ca|verify-full)/i.test(connStr);
    const pgCode = err && typeof err === 'object' ? String((err as { code?: unknown }).code || '') : '';
    const errMsg = err instanceof Error ? err.message : String(err || '');

    if (!explicitStrict && isSelfSignedTlsError(err)) {
      console.warn(
        '[NEXORA DB] Remote PostgreSQL presented a managed/self-signed certificate chain; retrying encrypted TLS connection.'
      );
      await pgPool?.end().catch(() => {});
      pgPool = await createPgPoolWithSsl({ rejectUnauthorized: false });
      pool = pgPool;
      await pool.query(POSTGRES_SCHEMA_SQL);
    } else if (pgCode === '28P01' || /password authentication failed/i.test(errMsg)) {
      let parsed: ParsedPostgresConnection | null = null;
      try {
        parsed = parsePostgresConnectionConfig(connStr);
      } catch {
        parsed = null;
      }
      if (parsed && parsed.hasEncodedPassword) {
        await pgPool?.end().catch(() => {});
        pgPool = null;
        try {
          pgPool = await createPgPoolWithSsl(undefined, parsed.rawPassword);
          pool = pgPool;
          await pool.query(POSTGRES_SCHEMA_SQL);
        } catch (retryErr) {
          await pgPool?.end().catch(() => {});
          pgPool = null;
          throw retryErr;
        }
      } else {
        await pgPool?.end().catch(() => {});
        pgPool = null;
        throw err;
      }
    } else {
      await pgPool?.end().catch(() => {});
      pgPool = null;
      throw err;
    }
  }

  // Additive column safety for existing PostgreSQL tables
  await pool.query(`
    ALTER TABLE categories ADD COLUMN IF NOT EXISTS parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS idx_categories_parent_id ON categories(parent_id);
    CREATE INDEX IF NOT EXISTS idx_categories_slug_lower ON categories(LOWER(slug));
    ALTER TABLE products ADD COLUMN IF NOT EXISTS free_delivery INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS condition TEXT NOT NULL DEFAULT 'new';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS updated_at TEXT NOT NULL DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS fb_post_id TEXT DEFAULT '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_products_fb_post_id ON products(fb_post_id) WHERE fb_post_id <> '';
    ALTER TABLE delivery_zones ADD COLUMN IF NOT EXISTS is_enabled INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE delivery_zones ADD COLUMN IF NOT EXISTS courier_name TEXT NOT NULL DEFAULT 'NEXORA Express';
    ALTER TABLE delivery_zones ADD COLUMN IF NOT EXISTS courier_phone TEXT NOT NULL DEFAULT '';
    ALTER TABLE delivery_zones ADD COLUMN IF NOT EXISTS city_area_rules TEXT NOT NULL DEFAULT '';
    ALTER TABLE delivery_zones ADD COLUMN IF NOT EXISTS return_policy TEXT NOT NULL DEFAULT '';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_label TEXT NOT NULL DEFAULT 'Super Admin';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_permissions TEXT NOT NULL DEFAULT '["*"]';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS loyalty_points INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS is_suspended INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE stores ADD COLUMN IF NOT EXISTS tagline TEXT DEFAULT '';
    ALTER TABLE stores ADD COLUMN IF NOT EXISTS banner_url TEXT DEFAULT '';
    ALTER TABLE stores ADD COLUMN IF NOT EXISTS logo_url TEXT DEFAULT '';
    ALTER TABLE stores ADD COLUMN IF NOT EXISTS verification_note TEXT DEFAULT '';
    ALTER TABLE stores ADD COLUMN IF NOT EXISTS business_doc_ref TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_number TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS courier_name TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS steadfast_consignment_id TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS steadfast_tracking_code TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS steadfast_status TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS ai_order_id INTEGER DEFAULT NULL;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS loyalty_points_used INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS loyalty_discount INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS loyalty_points_earned INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS gateway_session_id TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_receipt_url TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_verified_at TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_rejection_reason TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS cod_status TEXT NOT NULL DEFAULT 'none';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS cod_collected_amount INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS cod_collected_by TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS cod_collected_at TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS cod_reconciled_at TEXT DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS cod_note TEXT DEFAULT '';
    ALTER TABLE payment_methods ADD COLUMN IF NOT EXISTS bank_details TEXT DEFAULT '';
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS fulfillment_status TEXT NOT NULL DEFAULT 'pending';
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS tracking_number TEXT DEFAULT '';
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS courier_name TEXT DEFAULT '';
    ALTER TABLE order_items ADD COLUMN IF NOT EXISTS fulfilled_at TEXT DEFAULT '';
    ALTER TABLE coupons ADD COLUMN IF NOT EXISTS max_uses INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE coupons ADD COLUMN IF NOT EXISTS used_count INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE coupons ADD COLUMN IF NOT EXISTS per_user_limit INTEGER NOT NULL DEFAULT 0;
    DO $$ BEGIN
      ALTER TABLE payment_methods DROP CONSTRAINT IF EXISTS payment_methods_code_check;
      ALTER TABLE payment_methods ADD CONSTRAINT payment_methods_code_check CHECK(code IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz'));
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;
    DO $$ BEGIN
      ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
      ALTER TABLE orders ADD CONSTRAINT orders_payment_method_check CHECK(payment_method IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz'));
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;
    DO $$ BEGIN
      ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_status_check;
      ALTER TABLE orders ADD CONSTRAINT orders_payment_status_check CHECK(payment_status IN ('pending', 'under_review', 'verified', 'rejected', 'failed', 'refund_pending', 'refunded'));
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;
    DO $$ BEGIN
      ALTER TABLE payment_submissions DROP CONSTRAINT IF EXISTS payment_submissions_status_check;
      ALTER TABLE payment_submissions ADD CONSTRAINT payment_submissions_status_check CHECK(status IN ('pending', 'under_review', 'verified', 'rejected', 'refund_pending', 'refunded'));
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;
    DROP INDEX IF EXISTS idx_pay_sub_unique_trx;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_pay_sub_unique_trx ON payment_submissions(payment_method, trx_id_norm) WHERE trx_id_norm <> '' AND status IN ('pending', 'under_review', 'verified', 'refund_pending');
    DO $$ BEGIN
      ALTER TABLE payouts DROP CONSTRAINT IF EXISTS payouts_method_check;
      ALTER TABLE payouts ADD CONSTRAINT payouts_method_check CHECK(method IN ('bkash', 'nagad', 'rocket', 'bank'));
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;
    ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS language_selected INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS ai_paused INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS issue_category TEXT DEFAULT '';
    ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS urgency TEXT DEFAULT 'low';
    ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS assigned_agent_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
    ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS input_mode TEXT NOT NULL DEFAULT 'text';
    ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS intent_secondary TEXT DEFAULT '';
    ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS urgency TEXT DEFAULT 'low';
    ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS latency_ms INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS tokens_used INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS idx_support_conv ON support_tickets(conversation_id);
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS assigned_admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS assigned_admin_name TEXT DEFAULT '';
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS ai_paused INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS internal_note TEXT DEFAULT '';
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS context_summary TEXT DEFAULT '';
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS resolution_rating INTEGER DEFAULT NULL;
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS resolution_comment TEXT DEFAULT '';
    DO $$ BEGIN
      ALTER TABLE ai_order_requests DROP CONSTRAINT IF EXISTS ai_order_requests_payment_method_check;
      ALTER TABLE ai_order_requests ADD CONSTRAINT ai_order_requests_payment_method_check CHECK(payment_method IN ('cod', 'bkash', 'nagad', 'rocket', 'bank'));
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_account_snapshot TEXT DEFAULT '';
    ALTER TABLE payment_submissions ADD COLUMN IF NOT EXISTS payment_account_snapshot TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT DEFAULT '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique ON users(LOWER(username)) WHERE username <> '';
    CREATE INDEX IF NOT EXISTS idx_profiles_user_id ON profiles(user_id);
    INSERT INTO profiles (user_id, full_name, email, phone)
    SELECT id, name, email, COALESCE(phone, '') FROM users
    ON CONFLICT (user_id) DO NOTHING;
    INSERT INTO admin_roles (user_id, role_name, permissions_json, is_active)
    SELECT id, COALESCE(NULLIF(admin_label, ''), 'Super Admin'), COALESCE(NULLIF(admin_permissions, ''), '["*"]'),
           CASE WHEN COALESCE(is_suspended, 0) = 0 THEN 1 ELSE 0 END
    FROM users
    WHERE role = 'admin'
    ON CONFLICT (user_id) DO NOTHING;
    INSERT INTO admin_security (user_id, passcode_hash, passcode_source)
    SELECT id, '', 'env'
    FROM users
    WHERE role = 'admin'
    ON CONFLICT (user_id) DO NOTHING;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS fb_post_id TEXT DEFAULT '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_products_fb_post_id ON products(fb_post_id) WHERE fb_post_id <> '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS rejection_reason TEXT DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS reviewed_by TEXT DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS reviewed_at TEXT DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS published_at TEXT DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS archived_at TEXT DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS seo_title TEXT DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS seo_description TEXT DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS fb_caption_en TEXT DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS fb_caption_bn TEXT DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS fb_posted_at TEXT DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS fb_post_url TEXT DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS fb_page_name TEXT DEFAULT '';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS fb_post_count INTEGER NOT NULL DEFAULT 0;
    CREATE INDEX IF NOT EXISTS idx_products_fb_post_url ON products(fb_post_url) WHERE fb_post_url <> '';
    DO $$ BEGIN
      ALTER TABLE products DROP CONSTRAINT IF EXISTS products_status_check;
      ALTER TABLE products ADD CONSTRAINT products_status_check CHECK(status IN ('draft', 'pending', 'pending_review', 'approved', 'rejected', 'published', 'archived'));
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;
    CREATE INDEX IF NOT EXISTS idx_products_status_store ON products(status, store_id);
    CREATE INDEX IF NOT EXISTS idx_fb_manual_posts_product ON facebook_manual_posts(product_id, created_at);
    ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS unanswered_flag INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS escalation_priority TEXT NOT NULL DEFAULT 'normal';
    ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS escalation_reason TEXT DEFAULT '';
    ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS resolved_by_ai INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
    ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS detected_lang_style TEXT NOT NULL DEFAULT 'en';
    ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS is_unanswered INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS prompt_injection_flagged INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS confidence TEXT NOT NULL DEFAULT 'high';
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'normal';
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS assigned_agent_id INTEGER REFERENCES support_agents(id) ON DELETE SET NULL;
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS source_channel TEXT NOT NULL DEFAULT 'web';
    CREATE INDEX IF NOT EXISTS idx_support_agents_status ON support_agents(is_active, availability_status);
    CREATE INDEX IF NOT EXISTS idx_ai_feedback_conv ON ai_feedback(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_prefs_guest ON customer_ai_preferences(guest_session_id);

    -- ==================== 013: NEXORA AI COMMERCE HUB ====================
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS internal_admin_note TEXT DEFAULT '';
    ALTER TABLE courier_shipments ADD COLUMN IF NOT EXISTS courier_account_id INTEGER;
    ALTER TABLE courier_shipments ADD COLUMN IF NOT EXISTS booking_status TEXT NOT NULL DEFAULT 'manual';
    ALTER TABLE courier_shipments ADD COLUMN IF NOT EXISTS is_return INTEGER NOT NULL DEFAULT 0;

    CREATE TABLE IF NOT EXISTS connected_channels (
      id SERIAL PRIMARY KEY,
      channel_key TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      platform TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'configuration_required',
      account_id TEXT DEFAULT '',
      account_name TEXT DEFAULT '',
      webhook_url TEXT DEFAULT '',
      webhook_verified INTEGER NOT NULL DEFAULT 0,
      encrypted_access_token TEXT DEFAULT '',
      encrypted_app_secret TEXT DEFAULT '',
      token_hint TEXT DEFAULT '',
      permissions_json TEXT NOT NULL DEFAULT '[]',
      ai_auto_reply INTEGER NOT NULL DEFAULT 1,
      last_event_at TEXT DEFAULT '',
      last_checked_at TEXT DEFAULT '',
      last_error TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS social_pages (
      id SERIAL PRIMARY KEY,
      channel_id INTEGER REFERENCES connected_channels(id) ON DELETE SET NULL,
      platform TEXT NOT NULL,
      external_page_id TEXT NOT NULL,
      page_name TEXT NOT NULL,
      page_url TEXT DEFAULT '',
      instagram_account_id TEXT DEFAULT '',
      whatsapp_phone_number_id TEXT DEFAULT '',
      default_store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'configuration_required',
      webhook_subscribed INTEGER NOT NULL DEFAULT 0,
      auto_sync_enabled INTEGER NOT NULL DEFAULT 0,
      last_synced_at TEXT DEFAULT '',
      last_error TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      UNIQUE(platform, external_page_id)
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id SERIAL PRIMARY KEY,
      channel TEXT NOT NULL,
      external_thread_id TEXT NOT NULL,
      social_page_id INTEGER REFERENCES social_pages(id) ON DELETE SET NULL,
      linked_ai_conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL,
      customer_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL DEFAULT 'Customer',
      customer_handle TEXT DEFAULT '',
      customer_avatar TEXT DEFAULT '',
      customer_phone TEXT DEFAULT '',
      assigned_agent_id INTEGER REFERENCES support_agents(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'open',
      priority TEXT NOT NULL DEFAULT 'normal',
      ai_enabled INTEGER NOT NULL DEFAULT 1,
      unread_count INTEGER NOT NULL DEFAULT 0,
      tags_json TEXT NOT NULL DEFAULT '[]',
      last_message_preview TEXT DEFAULT '',
      last_message_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      UNIQUE(channel, external_thread_id)
    );
    CREATE INDEX IF NOT EXISTS idx_hub_conv_status ON conversations(status, last_message_at);
    CREATE INDEX IF NOT EXISTS idx_hub_conv_channel ON conversations(channel, last_message_at);

    CREATE TABLE IF NOT EXISTS conversation_messages (
      id SERIAL PRIMARY KEY,
      conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      channel TEXT NOT NULL,
      external_message_id TEXT DEFAULT '',
      sender_type TEXT NOT NULL,
      sender_name TEXT DEFAULT '',
      message_type TEXT NOT NULL DEFAULT 'text',
      body TEXT NOT NULL DEFAULT '',
      media_url TEXT DEFAULT '',
      transcript TEXT DEFAULT '',
      detected_language TEXT DEFAULT '',
      delivery_status TEXT NOT NULL DEFAULT 'received',
      error_message TEXT DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );
    CREATE INDEX IF NOT EXISTS idx_hub_msg_conv ON conversation_messages(conversation_id, id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_hub_msg_dedup ON conversation_messages(channel, external_message_id) WHERE external_message_id <> '';

    CREATE TABLE IF NOT EXISTS ai_settings (
      id SERIAL PRIMARY KEY,
      setting_key TEXT NOT NULL UNIQUE,
      default_language TEXT NOT NULL DEFAULT 'auto',
      response_tone TEXT NOT NULL DEFAULT 'friendly',
      auto_reply_website INTEGER NOT NULL DEFAULT 1,
      auto_reply_messenger INTEGER NOT NULL DEFAULT 0,
      auto_reply_comments INTEGER NOT NULL DEFAULT 0,
      auto_reply_instagram INTEGER NOT NULL DEFAULT 0,
      auto_reply_whatsapp INTEGER NOT NULL DEFAULT 0,
      image_understanding_enabled INTEGER NOT NULL DEFAULT 1,
      voice_understanding_enabled INTEGER NOT NULL DEFAULT 1,
      allow_chat_ordering INTEGER NOT NULL DEFAULT 1,
      require_stock_recheck INTEGER NOT NULL DEFAULT 1,
      never_invent_prices INTEGER NOT NULL DEFAULT 1,
      handover_keywords_json TEXT NOT NULL DEFAULT '["human","agent","complaint","refund","fraud","manager"]',
      auto_courier_mode TEXT NOT NULL DEFAULT 'manual',
      default_courier_code TEXT NOT NULL DEFAULT 'steadfast',
      system_prompt_extra TEXT DEFAULT '',
      updated_by TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS automation_rules (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      trigger_type TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'all',
      condition_json TEXT NOT NULL DEFAULT '{}',
      action_type TEXT NOT NULL,
      action_json TEXT NOT NULL DEFAULT '{}',
      is_active INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 10,
      hit_count INTEGER NOT NULL DEFAULT 0,
      last_triggered_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS product_import_jobs (
      id SERIAL PRIMARY KEY,
      source_type TEXT NOT NULL DEFAULT 'facebook_graph',
      social_page_id INTEGER REFERENCES social_pages(id) ON DELETE SET NULL,
      page_name TEXT DEFAULT '',
      target_store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      total_found INTEGER NOT NULL DEFAULT 0,
      imported_count INTEGER NOT NULL DEFAULT 0,
      updated_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT DEFAULT '',
      started_by TEXT DEFAULT '',
      started_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      completed_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS product_import_logs (
      id SERIAL PRIMARY KEY,
      job_id INTEGER REFERENCES product_import_jobs(id) ON DELETE CASCADE,
      external_id TEXT DEFAULT '',
      product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
      product_name TEXT DEFAULT '',
      action TEXT NOT NULL,
      status TEXT NOT NULL,
      message TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );
    CREATE INDEX IF NOT EXISTS idx_import_logs_job ON product_import_logs(job_id, id);

    CREATE TABLE IF NOT EXISTS order_invoices (
      id SERIAL PRIMARY KEY,
      invoice_number TEXT NOT NULL UNIQUE,
      order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
      order_number TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      barcode_value TEXT DEFAULT '',
      issued_by TEXT DEFAULT 'System',
      download_count INTEGER NOT NULL DEFAULT 0,
      issued_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS courier_accounts (
      id SERIAL PRIMARY KEY,
      courier_code TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      api_base_url TEXT DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'configuration_required',
      encrypted_credentials TEXT DEFAULT '',
      credential_hint TEXT DEFAULT '',
      is_configured INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      priority INTEGER NOT NULL DEFAULT 10,
      supported_zones_json TEXT NOT NULL DEFAULT '["Dhaka","Outside Dhaka"]',
      auto_cod_enabled INTEGER NOT NULL DEFAULT 1,
      last_tested_at TEXT DEFAULT '',
      last_test_status TEXT DEFAULT '',
      last_test_message TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS shipment_tracking_events (
      id SERIAL PRIMARY KEY,
      shipment_id INTEGER NOT NULL REFERENCES courier_shipments(id) ON DELETE CASCADE,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      courier_code TEXT NOT NULL,
      status TEXT NOT NULL,
      location TEXT DEFAULT '',
      message TEXT DEFAULT '',
      event_source TEXT NOT NULL DEFAULT 'system',
      raw_payload TEXT DEFAULT '',
      occurred_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );
    CREATE INDEX IF NOT EXISTS idx_ship_events_ship ON shipment_tracking_events(shipment_id, id);
    CREATE INDEX IF NOT EXISTS idx_ship_events_order ON shipment_tracking_events(order_id, id);

    CREATE TABLE IF NOT EXISTS integration_logs (
      id SERIAL PRIMARY KEY,
      category TEXT NOT NULL,
      provider TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'info',
      event_type TEXT NOT NULL,
      reference_id TEXT DEFAULT '',
      message TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );
    CREATE INDEX IF NOT EXISTS idx_int_logs_cat ON integration_logs(category, created_at);

    CREATE TABLE IF NOT EXISTS customer_support_sessions (
      id SERIAL PRIMARY KEY,
      conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
      ai_conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      guest_session_id TEXT DEFAULT '',
      channel TEXT NOT NULL DEFAULT 'website_chat',
      language TEXT NOT NULL DEFAULT 'auto',
      status TEXT NOT NULL DEFAULT 'active',
      ai_paused INTEGER NOT NULL DEFAULT 0,
      linked_order_number TEXT DEFAULT '',
      last_activity_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS customer_followups (
      id SERIAL PRIMARY KEY,
      conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,
      customer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      customer_phone TEXT DEFAULT '',
      trigger_reason TEXT NOT NULL DEFAULT 'price_inquiry',
      message_text TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'website',
      status TEXT NOT NULL DEFAULT 'pending',
      scheduled_at TEXT NOT NULL,
      sent_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS notification_delivery_logs (
      id SERIAL PRIMARY KEY,
      order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
      order_number TEXT NOT NULL,
      courier_code TEXT NOT NULL DEFAULT 'steadfast',
      event_status TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'sms',
      message_text TEXT NOT NULL,
      dedup_hash TEXT NOT NULL UNIQUE,
      sent_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS facebook_comment_automations (
      id SERIAL PRIMARY KEY,
      social_page_id INTEGER REFERENCES social_pages(id) ON DELETE SET NULL,
      post_id TEXT NOT NULL,
      comment_id TEXT NOT NULL UNIQUE,
      customer_name TEXT DEFAULT '',
      customer_id TEXT DEFAULT '',
      comment_text TEXT NOT NULL,
      intent TEXT DEFAULT '',
      public_reply_text TEXT DEFAULT '',
      private_reply_text TEXT DEFAULT '',
      public_sent INTEGER NOT NULL DEFAULT 0,
      private_sent INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    -- ==================== 015: NEXORA MARKETPLACE UPGRADES ====================
    ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_status TEXT NOT NULL DEFAULT 'none';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_plan_id INTEGER;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_plan_name TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_expires_at TEXT DEFAULT '';

    ALTER TABLE stores ADD COLUMN IF NOT EXISTS seller_rank TEXT NOT NULL DEFAULT 'Bronze Seller';
    ALTER TABLE stores ADD COLUMN IF NOT EXISTS rank_updated_at TEXT DEFAULT '';

    ALTER TABLE notifications ADD COLUMN IF NOT EXISTS metadata_json TEXT NOT NULL DEFAULT '{}';

    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS ticket_code TEXT DEFAULT '';
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS account_type TEXT NOT NULL DEFAULT 'customer';
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS attachment_url TEXT DEFAULT '';

    DO $$ BEGIN
      ALTER TABLE support_tickets DROP CONSTRAINT IF EXISTS support_tickets_status_check;
      ALTER TABLE support_tickets ADD CONSTRAINT support_tickets_status_check CHECK(status IN ('open', 'in_progress', 'waiting_customer', 'resolved', 'closed'));
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;

    DO $$ BEGIN
      ALTER TABLE ai_conversations DROP CONSTRAINT IF EXISTS ai_conversations_mode_check;
      ALTER TABLE ai_conversations ADD CONSTRAINT ai_conversations_mode_check CHECK(mode IN ('customer', 'seller', 'admin'));
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;

    DO $$ BEGIN
      ALTER TABLE ai_messages DROP CONSTRAINT IF EXISTS ai_messages_sender_role_check;
      ALTER TABLE ai_messages ADD CONSTRAINT ai_messages_sender_role_check CHECK(sender_role IN ('customer', 'seller', 'ai', 'admin'));
    EXCEPTION WHEN OTHERS THEN NULL;
    END $$;

    CREATE TABLE IF NOT EXISTS support_ticket_messages (
      id SERIAL PRIMARY KEY,
      ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
      sender_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL CHECK(sender_role IN ('customer', 'seller', 'admin', 'system')),
      message TEXT NOT NULL,
      attachment_url TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );
    CREATE INDEX IF NOT EXISTS idx_ticket_msgs_ticket ON support_ticket_messages(ticket_id, id);

    CREATE TABLE IF NOT EXISTS premium_plans (
      id SERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      target_role TEXT NOT NULL CHECK(target_role IN ('customer', 'seller')),
      name TEXT NOT NULL,
      price_bdt INTEGER NOT NULL CHECK(price_bdt >= 0),
      duration_days INTEGER NOT NULL DEFAULT 30,
      benefits_json TEXT NOT NULL DEFAULT '[]',
      badge_label TEXT DEFAULT 'PREMIUM',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS premium_payment_requests (
      id SERIAL PRIMARY KEY,
      request_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_role TEXT NOT NULL CHECK(user_role IN ('customer', 'seller')),
      plan_id INTEGER NOT NULL REFERENCES premium_plans(id) ON DELETE RESTRICT,
      plan_name TEXT NOT NULL,
      amount_bdt INTEGER NOT NULL CHECK(amount_bdt > 0),
      payment_method TEXT NOT NULL CHECK(payment_method IN ('bkash', 'nagad', 'rocket')),
      sender_number TEXT NOT NULL,
      trx_id TEXT NOT NULL,
      trx_id_norm TEXT NOT NULL,
      screenshot_url TEXT DEFAULT '',
      note TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      rejection_reason TEXT DEFAULT '',
      reviewed_by TEXT DEFAULT '',
      reviewed_at TEXT DEFAULT '',
      expires_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );
    CREATE INDEX IF NOT EXISTS idx_prem_req_user ON premium_payment_requests(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_prem_req_status ON premium_payment_requests(status, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_premium_trx_unique ON premium_payment_requests(payment_method, trx_id_norm) WHERE trx_id_norm <> '' AND status IN ('pending', 'approved');

    CREATE TABLE IF NOT EXISTS seller_rank_history (
      id SERIAL PRIMARY KEY,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      previous_rank TEXT NOT NULL,
      new_rank TEXT NOT NULL,
      completed_sales_amount INTEGER NOT NULL DEFAULT 0,
      successful_orders_count INTEGER NOT NULL DEFAULT 0,
      avg_rating DOUBLE PRECISION NOT NULL DEFAULT 0,
      cancellation_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
      reason TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );
    CREATE INDEX IF NOT EXISTS idx_rank_hist_store ON seller_rank_history(store_id, id);

    CREATE TABLE IF NOT EXISTS mystery_box_rewards (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      reward_type TEXT NOT NULL DEFAULT 'mystery_box',
      trigger_type TEXT NOT NULL DEFAULT 'sales_milestone' CHECK(trigger_type IN ('sales_milestone', 'orders_milestone', 'rank_tier', 'manual_gift')),
      min_sales_bdt INTEGER NOT NULL DEFAULT 0,
      min_orders_count INTEGER NOT NULL DEFAULT 0,
      required_rank TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
    );

    CREATE TABLE IF NOT EXISTS seller_mystery_box_claims (
      id SERIAL PRIMARY KEY,
      reward_id INTEGER NOT NULL REFERENCES mystery_box_rewards(id) ON DELETE CASCADE,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assignment_source TEXT NOT NULL DEFAULT 'milestone' CHECK(assignment_source IN ('milestone', 'admin_direct')),
      status TEXT NOT NULL DEFAULT 'claimed' CHECK(status IN ('eligible', 'claimed', 'approved', 'distributed', 'rejected')),
      admin_note TEXT DEFAULT '',
      delivery_details TEXT DEFAULT '',
      claimed_at TEXT DEFAULT '',
      approved_at TEXT DEFAULT '',
      distributed_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
      UNIQUE(reward_id, store_id)
    );
    CREATE INDEX IF NOT EXISTS idx_mystery_claims_store ON seller_mystery_box_claims(store_id, status);
  `);

  const pgMigrations: Array<[string, string]> = [
    ['001_baseline_marketplace', 'Baseline multi-vendor marketplace schema'],
    ['002_five_manual_payments', 'Support bKash, Nagad, Rocket, Bank Transfer, and COD manual workflows'],
    ['003_ai_pro_voice_telemetry', 'Add AI PRO language gate, pause/handover, ticket assignment, and usage logs'],
    ['004_manual_payment_trxid_snapshot', 'Preserve receiving account snapshots on orders and payment submissions'],
    ['005_payment_review_refund_pending', 'Support under_review and refund_pending manual payment lifecycle statuses'],
    ['006_postgres_schema_fk_order_fix', 'Ensure orders precedes coupon_redemptions and idx_support_conv follows column migration'],
    ['007_user_profiles_and_avatars', 'Add profiles table, gender/DOB/address/avatar_url fields, and user.username support'],
    ['008_admin_security_and_roles', 'Add admin_roles and admin_security tables for 3-factor admin authentication and lockout'],
    ['009_facebook_product_sync', 'Add facebook_connections, facebook_sync_items, facebook_sync_logs, and products.fb_post_id'],
    ['010_central_product_manager', 'Add 6-state product lifecycle, rejection feedback, SEO fields, and manual Facebook publishing history'],
    ['011_ai_support_assistant', 'Add support_agents, ai_feedback, customer_ai_preferences, and enhanced AI conversation/ticket tracking columns'],
    ['012_manual_fb_import_page_name', 'Add products.fb_page_name and fb_post_url index for zero-budget Manual Facebook Product Import Center'],
    ['013_ai_commerce_hub', 'Add Unified Inbox, Social Pages, AI Settings, Automation Rules, Product Import Jobs/Logs, Order Invoices, 6 Courier Accounts, Shipment Tracking Events, Integration Logs, and Customer Support Sessions'],
    ['014_ai_sales_assistant_automation', 'Add customer_followups, notification_delivery_logs, and facebook_comment_automations tables'],
    ['015_nexora_marketplace_upgrades', 'Add premium memberships, support ticket threads, seller AI mode, seller 5-tier rank history, mystery box rewards, and notification metadata'],
  ];
  for (const [ver, desc] of pgMigrations) {
    await pool.query(
      'INSERT INTO schema_migrations (version, description) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING',
      [ver, desc]
    );
  }
}

async function initSqliteSchema(): Promise<void> {
  const sqlite = await getSqliteDb();
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      username TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('customer', 'seller', 'admin')),
      admin_label TEXT NOT NULL DEFAULT 'Super Admin',
      admin_permissions TEXT NOT NULL DEFAULT '["*"]',
      token_version INTEGER NOT NULL DEFAULT 1,
      loyalty_points INTEGER NOT NULL DEFAULT 0,
      referral_code TEXT DEFAULT '',
      referred_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      is_suspended INTEGER NOT NULL DEFAULT 0,
      division TEXT DEFAULT 'Dhaka',
      district TEXT DEFAULT 'Dhaka',
      premium_status TEXT NOT NULL DEFAULT 'none',
      premium_plan_id INTEGER,
      premium_plan_name TEXT DEFAULT '',
      premium_expires_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT DEFAULT '',
      gender TEXT DEFAULT '',
      date_of_birth TEXT DEFAULT '',
      address TEXT DEFAULT '',
      avatar_url TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      tagline TEXT DEFAULT '',
      banner_url TEXT DEFAULT '',
      logo_url TEXT DEFAULT '',
      verification_note TEXT DEFAULT '',
      business_doc_ref TEXT DEFAULT '',
      division TEXT DEFAULT 'Dhaka',
      district TEXT DEFAULT 'Dhaka',
      accent_color TEXT DEFAULT '#1746A2',
      verified INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('active', 'pending', 'suspended')),
      rating_avg REAL NOT NULL DEFAULT 0,
      seller_rank TEXT NOT NULL DEFAULT 'Bronze Seller',
      rank_updated_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      icon_name TEXT NOT NULL DEFAULT 'Package',
      image_url TEXT DEFAULT '',
      description TEXT DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_visible INTEGER NOT NULL DEFAULT 1,
      is_featured INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
      subcategory TEXT DEFAULT '',
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      brand TEXT NOT NULL DEFAULT 'Generic',
      description TEXT NOT NULL,
      specifications_json TEXT NOT NULL DEFAULT '{}',
      reference_price INTEGER NOT NULL CHECK(reference_price >= 0),
      selling_price INTEGER NOT NULL CHECK(selling_price >= 0),
      discount_percent INTEGER NOT NULL DEFAULT 0 CHECK(discount_percent >= 0 AND discount_percent <= 90),
      stock_qty INTEGER NOT NULL DEFAULT 0 CHECK(stock_qty >= 0),
      image_url TEXT DEFAULT '',
      gallery_json TEXT NOT NULL DEFAULT '[]',
      variants_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('draft', 'pending', 'pending_review', 'approved', 'rejected', 'published', 'archived')),
      rejection_reason TEXT DEFAULT '',
      reviewed_by TEXT DEFAULT '',
      reviewed_at TEXT DEFAULT '',
      published_at TEXT DEFAULT '',
      archived_at TEXT DEFAULT '',
      seo_title TEXT DEFAULT '',
      seo_description TEXT DEFAULT '',
      fb_caption_en TEXT DEFAULT '',
      fb_caption_bn TEXT DEFAULT '',
      fb_posted_at TEXT DEFAULT '',
      fb_post_url TEXT DEFAULT '',
      fb_page_name TEXT DEFAULT '',
      fb_post_count INTEGER NOT NULL DEFAULT 0,
      verification_status TEXT NOT NULL DEFAULT 'awaiting_verification' CHECK(verification_status IN ('verified_reference', 'awaiting_verification')),
      source_reference TEXT DEFAULT '',
      fb_post_id TEXT DEFAULT '',
      is_featured INTEGER NOT NULL DEFAULT 0,
      is_flash_sale INTEGER NOT NULL DEFAULT 0,
      is_trending INTEGER NOT NULL DEFAULT 0,
      is_best_seller INTEGER NOT NULL DEFAULT 0,
      is_new_arrival INTEGER NOT NULL DEFAULT 0,
      free_delivery INTEGER NOT NULL DEFAULT 0,
      condition TEXT NOT NULL DEFAULT 'new' CHECK(condition IN ('new', 'refurbished')),
      rating_avg REAL NOT NULL DEFAULT 0,
      review_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      guest_session_id TEXT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      variant_label TEXT NOT NULL DEFAULT 'Standard',
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wishlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS addresses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT 'Home',
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      division TEXT NOT NULL,
      district TEXT NOT NULL,
      upazila TEXT NOT NULL,
      full_address TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      discount_type TEXT NOT NULL CHECK(discount_type IN ('percent', 'fixed')),
      discount_value INTEGER NOT NULL CHECK(discount_value > 0),
      min_order_amount INTEGER NOT NULL DEFAULT 0,
      max_discount INTEGER NOT NULL DEFAULT 0,
      max_uses INTEGER NOT NULL DEFAULT 0,
      used_count INTEGER NOT NULL DEFAULT 0,
      per_user_limit INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS coupon_redemptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      coupon_id INTEGER NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      customer_phone TEXT DEFAULT '',
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      reset_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS delivery_zones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      division TEXT NOT NULL UNIQUE,
      standard_charge INTEGER NOT NULL,
      express_charge INTEGER NOT NULL,
      estimated_days TEXT NOT NULL,
      free_threshold INTEGER NOT NULL DEFAULT 5000
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      division TEXT NOT NULL,
      district TEXT NOT NULL,
      upazila TEXT NOT NULL,
      full_address TEXT NOT NULL,
      delivery_instructions TEXT DEFAULT '',
      payment_method TEXT NOT NULL CHECK(payment_method IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz')),
      bkash_tx_id TEXT DEFAULT '',
      bkash_sender_number TEXT DEFAULT '',
      payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending', 'under_review', 'verified', 'rejected', 'failed', 'refund_pending', 'refunded')),
      order_status TEXT NOT NULL DEFAULT 'pending' CHECK(order_status IN ('pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'returned')),
      subtotal INTEGER NOT NULL,
      delivery_charge INTEGER NOT NULL,
      discount_amount INTEGER NOT NULL DEFAULT 0,
      coupon_code TEXT DEFAULT '',
      loyalty_points_used INTEGER NOT NULL DEFAULT 0,
      loyalty_discount INTEGER NOT NULL DEFAULT 0,
      loyalty_points_earned INTEGER NOT NULL DEFAULT 0,
      gateway_session_id TEXT DEFAULT '',
      additional_fee INTEGER NOT NULL DEFAULT 0,
      total_amount INTEGER NOT NULL,
      tracking_number TEXT DEFAULT '',
      courier_name TEXT DEFAULT '',
      steadfast_consignment_id TEXT DEFAULT '',
      steadfast_tracking_code TEXT DEFAULT '',
      steadfast_status TEXT DEFAULT '',
      ai_order_id INTEGER DEFAULT NULL,
      payment_receipt_url TEXT DEFAULT '',
      payment_verified_at TEXT DEFAULT '',
      payment_rejection_reason TEXT DEFAULT '',
      cod_status TEXT NOT NULL DEFAULT 'none' CHECK(cod_status IN ('none', 'pending', 'collected', 'reconciled')),
      cod_collected_amount INTEGER NOT NULL DEFAULT 0,
      cod_collected_by TEXT DEFAULT '',
      cod_collected_at TEXT DEFAULT '',
      cod_reconciled_at TEXT DEFAULT '',
      cod_note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
      product_name TEXT NOT NULL,
      variant_label TEXT NOT NULL DEFAULT 'Standard',
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      unit_price INTEGER NOT NULL,
      line_total INTEGER NOT NULL,
      commission_rate REAL NOT NULL DEFAULT 0.10,
      commission_amount INTEGER NOT NULL,
      seller_earning INTEGER NOT NULL,
      fulfillment_status TEXT NOT NULL DEFAULT 'pending' CHECK(fulfillment_status IN ('pending', 'packed', 'shipped', 'delivered', 'cancelled', 'returned')),
      tracking_number TEXT DEFAULT '',
      courier_name TEXT DEFAULT '',
      fulfilled_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS payouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount INTEGER NOT NULL CHECK(amount > 0),
      method TEXT NOT NULL CHECK(method IN ('bkash', 'nagad', 'rocket', 'bank')),
      account_details TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'paid', 'rejected')),
      requested_at TEXT NOT NULL DEFAULT (datetime('now')),
      processed_at TEXT DEFAULT '',
      admin_note TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
      comment TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('approved', 'pending', 'hidden')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS return_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'refunded')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS banners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      badge_text TEXT DEFAULT '',
      cta_label TEXT NOT NULL DEFAULT 'Shop Now',
      cta_link TEXT NOT NULL DEFAULT 'catalog',
      image_url TEXT NOT NULL,
      theme_variant TEXT NOT NULL DEFAULT 'navy',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS site_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      role_target TEXT DEFAULT 'all',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT DEFAULT '',
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payment_methods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE CHECK(code IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz')),
      display_name TEXT NOT NULL,
      payment_type TEXT NOT NULL DEFAULT 'manual' CHECK(payment_type IN ('cod', 'manual', 'gateway_ready')),
      is_enabled INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 1,
      merchant_account TEXT DEFAULT '',
      account_type TEXT DEFAULT 'Personal',
      instructions TEXT DEFAULT '',
      verification_rules TEXT DEFAULT '',
      bank_details TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS faqs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL DEFAULT 'General',
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_code TEXT DEFAULT '',
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      account_type TEXT NOT NULL DEFAULT 'customer',
      customer_name TEXT NOT NULL,
      customer_email TEXT DEFAULT '',
      customer_phone TEXT DEFAULT '',
      category TEXT NOT NULL DEFAULT 'General Inquiry',
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      attachment_url TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'in_progress', 'waiting_customer', 'resolved', 'closed')),
      admin_reply TEXT DEFAULT '',
      replied_by TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      subtitle TEXT DEFAULT '',
      badge_text TEXT DEFAULT '',
      discount_label TEXT DEFAULT '',
      target_flag TEXT DEFAULT 'flash',
      start_at TEXT DEFAULT '',
      end_at TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER,
      actor_name TEXT NOT NULL,
      summary TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS loyalty_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
      points_delta INTEGER NOT NULL,
      balance_after INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS referrals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      referrer_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      referred_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      referral_code TEXT NOT NULL,
      bonus_points INTEGER NOT NULL DEFAULT 50,
      status TEXT NOT NULL DEFAULT 'credited' CHECK(status IN ('pending', 'credited')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fraud_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      phone TEXT DEFAULT '',
      risk_score INTEGER NOT NULL DEFAULT 0,
      severity TEXT NOT NULL DEFAULT 'low' CHECK(severity IN ('low', 'medium', 'high')),
      reason TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'resolved', 'dismissed', 'blocked')),
      resolved_by TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      resolved_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS payment_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      gateway_code TEXT NOT NULL CHECK(gateway_code IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz')),
      tx_type TEXT NOT NULL DEFAULT 'payment' CHECK(tx_type IN ('payment', 'refund')),
      amount INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'BDT',
      merchant_invoice TEXT NOT NULL,
      gateway_trx_id TEXT DEFAULT '',
      gateway_val_id TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'initiated' CHECK(status IN ('initiated', 'pending', 'verified', 'failed', 'refunded', 'reconciled')),
      raw_payload TEXT DEFAULT '',
      verified_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payment_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      order_number TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      payment_method TEXT NOT NULL CHECK(payment_method IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz')),
      expected_amount INTEGER NOT NULL,
      submitted_amount INTEGER NOT NULL DEFAULT 0,
      received_amount INTEGER NOT NULL DEFAULT 0,
      sender_number TEXT DEFAULT '',
      trx_id TEXT DEFAULT '',
      trx_id_norm TEXT DEFAULT '',
      sender_bank_name TEXT DEFAULT '',
      receipt_url TEXT DEFAULT '',
      note TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'under_review', 'verified', 'rejected', 'refund_pending', 'refunded')),
      rejection_reason TEXT DEFAULT '',
      verified_by TEXT DEFAULT '',
      verified_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payment_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      submission_id INTEGER REFERENCES payment_submissions(id) ON DELETE SET NULL,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      order_number TEXT NOT NULL,
      actor_id INTEGER,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      previous_status TEXT DEFAULT '',
      new_status TEXT DEFAULT '',
      amount INTEGER NOT NULL DEFAULT 0,
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS seller_wallets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL UNIQUE REFERENCES stores(id) ON DELETE CASCADE,
      seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      available_balance INTEGER NOT NULL DEFAULT 0,
      pending_escrow INTEGER NOT NULL DEFAULT 0,
      total_earned INTEGER NOT NULL DEFAULT 0,
      total_paid_out INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS seller_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
      payout_id INTEGER REFERENCES payouts(id) ON DELETE SET NULL,
      entry_type TEXT NOT NULL CHECK(entry_type IN ('escrow_hold', 'earning_credit', 'refund_debit', 'payout_debit', 'adjustment')),
      amount INTEGER NOT NULL,
      balance_after INTEGER NOT NULL DEFAULT 0,
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS courier_shipments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      order_number TEXT NOT NULL,
      store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
      courier_code TEXT NOT NULL DEFAULT 'steadfast',
      consignment_id TEXT DEFAULT '',
      tracking_code TEXT DEFAULT '',
      invoice TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      recipient_phone TEXT NOT NULL,
      recipient_address TEXT NOT NULL,
      cod_amount INTEGER NOT NULL DEFAULT 0,
      delivery_type INTEGER NOT NULL DEFAULT 0,
      courier_status TEXT NOT NULL DEFAULT 'in_review',
      note TEXT DEFAULT '',
      raw_payload TEXT DEFAULT '',
      last_synced_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS courier_webhook_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      courier_code TEXT NOT NULL DEFAULT 'steadfast',
      consignment_id TEXT DEFAULT '',
      invoice TEXT DEFAULT '',
      tracking_code TEXT DEFAULT '',
      event_status TEXT DEFAULT '',
      raw_payload TEXT DEFAULT '',
      processed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      guest_session_id TEXT DEFAULT '',
      language TEXT NOT NULL DEFAULT 'en' CHECK(language IN ('en', 'bn')),
      mode TEXT NOT NULL DEFAULT 'customer' CHECK(mode IN ('customer', 'seller', 'admin')),
      title TEXT DEFAULT '',
      escalated_ticket_id INTEGER REFERENCES support_tickets(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
      sender_role TEXT NOT NULL CHECK(sender_role IN ('customer', 'seller', 'ai', 'admin')),
      content TEXT NOT NULL,
      intent TEXT DEFAULT '',
      model_used TEXT DEFAULT '',
      metadata_json TEXT DEFAULT '{}',
      feedback TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_knowledge_base (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL DEFAULT 'Policy',
      language TEXT NOT NULL DEFAULT 'en' CHECK(language IN ('en', 'bn')),
      title TEXT NOT NULL,
      keywords TEXT DEFAULT '',
      content TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_order_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL,
      customer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      division TEXT NOT NULL DEFAULT 'Dhaka',
      district TEXT NOT NULL DEFAULT 'Dhaka',
      upazila TEXT NOT NULL DEFAULT 'Dhaka Metro',
      full_address TEXT NOT NULL,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      product_name TEXT NOT NULL,
      variant_label TEXT NOT NULL DEFAULT 'Standard',
      quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity > 0),
      unit_price INTEGER NOT NULL DEFAULT 0,
      delivery_charge INTEGER NOT NULL DEFAULT 0,
      total_amount INTEGER NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'cod' CHECK(payment_method IN ('cod', 'bkash', 'nagad', 'rocket', 'bank')),
      bkash_tx_id TEXT DEFAULT '',
      bkash_sender_number TEXT DEFAULT '',
      ai_summary TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending_admin_approval' CHECK(status IN ('pending_admin_approval', 'approved', 'rejected', 'converted')),
      reviewed_by TEXT DEFAULT '',
      admin_note TEXT DEFAULT '',
      converted_order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
      converted_order_number TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS ai_response_cache (
      cache_key TEXT PRIMARY KEY,
      language TEXT NOT NULL DEFAULT 'en',
      intent TEXT DEFAULT '',
      response_json TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_admin_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      module_name TEXT NOT NULL,
      prompt TEXT DEFAULT '',
      model_used TEXT DEFAULT '',
      result_summary TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL,
      channel TEXT NOT NULL DEFAULT 'text',
      intent TEXT DEFAULT '',
      language TEXT NOT NULL DEFAULT 'en',
      model_used TEXT DEFAULT '',
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      cache_hit INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ok',
      error_message TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_agents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      display_name TEXT NOT NULL,
      email TEXT DEFAULT '',
      specialty TEXT NOT NULL DEFAULT 'General Support',
      availability_status TEXT NOT NULL DEFAULT 'online' CHECK(availability_status IN ('online', 'busy', 'offline')),
      is_active INTEGER NOT NULL DEFAULT 1,
      max_concurrent_chats INTEGER NOT NULL DEFAULT 5,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL,
      message_id INTEGER REFERENCES ai_messages(id) ON DELETE SET NULL,
      ticket_id INTEGER REFERENCES support_tickets(id) ON DELETE SET NULL,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      rating INTEGER DEFAULT NULL,
      sentiment TEXT NOT NULL DEFAULT 'neutral' CHECK(sentiment IN ('up', 'down', 'neutral')),
      comment TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customer_ai_preferences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      guest_session_id TEXT DEFAULT '',
      personalization_consent INTEGER NOT NULL DEFAULT 1,
      recently_viewed_json TEXT NOT NULL DEFAULT '[]',
      preferred_language TEXT NOT NULL DEFAULT 'auto',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      role_name TEXT NOT NULL DEFAULT 'Super Admin',
      permissions_json TEXT NOT NULL DEFAULT '["*"]',
      is_active INTEGER NOT NULL DEFAULT 1,
      assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_security (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      passcode_hash TEXT NOT NULL DEFAULT '',
      passcode_source TEXT NOT NULL DEFAULT 'env' CHECK(passcode_source IN ('env', 'claim', 'rotated')),
      passcode_updated_at TEXT NOT NULL DEFAULT '',
      password_updated_at TEXT NOT NULL DEFAULT '',
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT NOT NULL DEFAULT '',
      last_login_at TEXT NOT NULL DEFAULT '',
      last_login_ip TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS facebook_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      page_id TEXT NOT NULL UNIQUE,
      page_name TEXT NOT NULL DEFAULT '',
      page_category TEXT DEFAULT '',
      page_picture_url TEXT DEFAULT '',
      page_link TEXT DEFAULT '',
      encrypted_access_token TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'connected' CHECK(status IN ('connected', 'token_expired', 'revoked', 'disconnected')),
      auto_sync_enabled INTEGER NOT NULL DEFAULT 1,
      webhook_subscribed INTEGER NOT NULL DEFAULT 0,
      default_store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
      last_checked_at TEXT DEFAULT '',
      last_synced_at TEXT DEFAULT '',
      last_error TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS facebook_sync_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      connection_id INTEGER REFERENCES facebook_connections(id) ON DELETE SET NULL,
      fb_page_id TEXT NOT NULL,
      fb_post_id TEXT NOT NULL UNIQUE,
      fb_post_url TEXT DEFAULT '',
      post_message TEXT DEFAULT '',
      post_images_json TEXT NOT NULL DEFAULT '[]',
      post_created_time TEXT DEFAULT '',
      extracted_name TEXT DEFAULT '',
      extracted_description TEXT DEFAULT '',
      extracted_price_bdt INTEGER DEFAULT NULL,
      extracted_category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      extracted_category_name TEXT DEFAULT '',
      extracted_brand TEXT DEFAULT '',
      extracted_stock_qty INTEGER DEFAULT NULL,
      ai_confidence TEXT NOT NULL DEFAULT 'medium' CHECK(ai_confidence IN ('high', 'medium', 'low')),
      ai_model_used TEXT DEFAULT '',
      missing_fields_json TEXT NOT NULL DEFAULT '[]',
      extraction_raw_json TEXT DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'failed')),
      rejection_reason TEXT DEFAULT '',
      last_error TEXT DEFAULT '',
      retry_count INTEGER NOT NULL DEFAULT 0,
      published_product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
      reviewed_by TEXT DEFAULT '',
      reviewed_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS facebook_sync_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      connection_id INTEGER REFERENCES facebook_connections(id) ON DELETE SET NULL,
      trigger_source TEXT NOT NULL DEFAULT 'manual',
      fb_post_id TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'success' CHECK(status IN ('success', 'partial', 'failed', 'skipped')),
      items_detected INTEGER NOT NULL DEFAULT 0,
      items_created INTEGER NOT NULL DEFAULT 0,
      items_skipped INTEGER NOT NULL DEFAULT 0,
      items_failed INTEGER NOT NULL DEFAULT 0,
      error_message TEXT DEFAULT '',
      raw_summary TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS facebook_manual_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      language TEXT NOT NULL DEFAULT 'en' CHECK(language IN ('en', 'bn', 'both')),
      caption_text TEXT NOT NULL DEFAULT '',
      product_url TEXT DEFAULT '',
      fb_post_url TEXT DEFAULT '',
      posted_by TEXT DEFAULT '',
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
    CREATE INDEX IF NOT EXISTS idx_products_store ON products(store_id);
    CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
    CREATE INDEX IF NOT EXISTS idx_products_status_cat ON products(status, category_id);
    CREATE INDEX IF NOT EXISTS idx_products_status_store ON products(status, store_id);
    CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
    CREATE INDEX IF NOT EXISTS idx_order_items_store ON order_items(store_id);
    CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id);
    CREATE INDEX IF NOT EXISTS idx_payouts_store ON payouts(store_id);
    CREATE INDEX IF NOT EXISTS idx_reviews_prod_status ON reviews(product_id, status);
    CREATE INDEX IF NOT EXISTS idx_reviews_product_user ON reviews(product_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_cart_user ON cart_items(user_id);
    CREATE INDEX IF NOT EXISTS idx_cart_guest ON cart_items(guest_session_id);
    CREATE INDEX IF NOT EXISTS idx_support_user ON support_tickets(user_id);
    CREATE INDEX IF NOT EXISTS idx_reset_tokens_user ON password_reset_tokens(user_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_role_created ON notifications(role_target, created_at);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON activity_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_lookup ON coupon_redemptions(coupon_id, user_id, customer_phone);
    CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at);
    CREATE INDEX IF NOT EXISTS idx_loyalty_user ON loyalty_transactions(user_id);
    CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_user_id);
    CREATE INDEX IF NOT EXISTS idx_fraud_status ON fraud_alerts(status, order_id);
    CREATE INDEX IF NOT EXISTS idx_pay_tx_order ON payment_transactions(order_id);
    CREATE INDEX IF NOT EXISTS idx_pay_tx_gw ON payment_transactions(gateway_trx_id);
    CREATE INDEX IF NOT EXISTS idx_pay_sub_order ON payment_submissions(order_id);
    CREATE INDEX IF NOT EXISTS idx_pay_sub_status ON payment_submissions(status, payment_method);
    CREATE INDEX IF NOT EXISTS idx_pay_sub_trx ON payment_submissions(trx_id_norm);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_pay_sub_unique_trx ON payment_submissions(payment_method, trx_id_norm) WHERE trx_id_norm <> '' AND status IN ('pending', 'under_review', 'verified', 'refund_pending');
    CREATE INDEX IF NOT EXISTS idx_pay_audit_order ON payment_audit_logs(order_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_seller_ledger_store ON seller_ledger(store_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_courier_shipments_order ON courier_shipments(order_id);
    CREATE INDEX IF NOT EXISTS idx_courier_shipments_cid ON courier_shipments(consignment_id);
    CREATE INDEX IF NOT EXISTS idx_ai_messages_conv ON ai_messages(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_order_requests_status ON ai_order_requests(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_created ON ai_usage_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_admin_roles_user ON admin_roles(user_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_admin_security_user ON admin_security(user_id);
    CREATE INDEX IF NOT EXISTS idx_fb_sync_items_status ON facebook_sync_items(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_fb_sync_items_page ON facebook_sync_items(fb_page_id, status);
    CREATE INDEX IF NOT EXISTS idx_fb_sync_logs_created ON facebook_sync_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_fb_manual_posts_product ON facebook_manual_posts(product_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_products_home_active ON products(status, is_featured, is_best_seller, rating_avg);
    CREATE INDEX IF NOT EXISTS idx_order_items_prod_qty ON order_items(product_id, order_id, quantity);
    CREATE INDEX IF NOT EXISTS idx_ai_conv_guest_mode ON ai_conversations(guest_session_id, mode, updated_at);
    CREATE INDEX IF NOT EXISTS idx_ai_conv_user_mode ON ai_conversations(user_id, mode, updated_at);
    CREATE INDEX IF NOT EXISTS idx_categories_visible_sort ON categories(is_visible, sort_order);
  `);

  const catCols = sqlite.prepare('PRAGMA table_info(categories)').all() as Array<{ name: string }>;
  const catColNames = new Set(catCols.map((c) => c.name));
  if (!catColNames.has('parent_id')) {
    sqlite.exec('ALTER TABLE categories ADD COLUMN parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL');
  }
  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS idx_categories_parent_id ON categories(parent_id);
    CREATE INDEX IF NOT EXISTS idx_categories_slug_lower ON categories(LOWER(slug));
  `);

  const cols = sqlite.prepare('PRAGMA table_info(products)').all() as Array<{ name: string }>;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('free_delivery')) {
    sqlite.exec('ALTER TABLE products ADD COLUMN free_delivery INTEGER NOT NULL DEFAULT 0');
    sqlite.exec('UPDATE products SET free_delivery = 1 WHERE selling_price >= 3000');
  }
  if (!colNames.has('condition')) {
    sqlite.exec("ALTER TABLE products ADD COLUMN condition TEXT NOT NULL DEFAULT 'new'");
  }
  if (!colNames.has('updated_at')) {
    sqlite.exec("ALTER TABLE products ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
    sqlite.exec("UPDATE products SET updated_at = created_at WHERE updated_at = ''");
  }
  if (!colNames.has('fb_post_id')) {
    sqlite.exec("ALTER TABLE products ADD COLUMN fb_post_id TEXT DEFAULT ''");
  }
  if (!colNames.has('rejection_reason')) sqlite.exec("ALTER TABLE products ADD COLUMN rejection_reason TEXT DEFAULT ''");
  if (!colNames.has('reviewed_by')) sqlite.exec("ALTER TABLE products ADD COLUMN reviewed_by TEXT DEFAULT ''");
  if (!colNames.has('reviewed_at')) sqlite.exec("ALTER TABLE products ADD COLUMN reviewed_at TEXT DEFAULT ''");
  if (!colNames.has('published_at')) sqlite.exec("ALTER TABLE products ADD COLUMN published_at TEXT DEFAULT ''");
  if (!colNames.has('archived_at')) sqlite.exec("ALTER TABLE products ADD COLUMN archived_at TEXT DEFAULT ''");
  if (!colNames.has('seo_title')) sqlite.exec("ALTER TABLE products ADD COLUMN seo_title TEXT DEFAULT ''");
  if (!colNames.has('seo_description')) sqlite.exec("ALTER TABLE products ADD COLUMN seo_description TEXT DEFAULT ''");
  if (!colNames.has('fb_caption_en')) sqlite.exec("ALTER TABLE products ADD COLUMN fb_caption_en TEXT DEFAULT ''");
  if (!colNames.has('fb_caption_bn')) sqlite.exec("ALTER TABLE products ADD COLUMN fb_caption_bn TEXT DEFAULT ''");
  if (!colNames.has('fb_posted_at')) sqlite.exec("ALTER TABLE products ADD COLUMN fb_posted_at TEXT DEFAULT ''");
  if (!colNames.has('fb_post_url')) sqlite.exec("ALTER TABLE products ADD COLUMN fb_post_url TEXT DEFAULT ''");
  if (!colNames.has('fb_page_name')) sqlite.exec("ALTER TABLE products ADD COLUMN fb_page_name TEXT DEFAULT ''");
  if (!colNames.has('fb_post_count')) sqlite.exec('ALTER TABLE products ADD COLUMN fb_post_count INTEGER NOT NULL DEFAULT 0');

  const prodSqlRow = sqlite
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'products'")
    .get() as { sql?: string } | undefined;
  if (prodSqlRow?.sql && (!prodSqlRow.sql.includes("'pending_review'") || !prodSqlRow.sql.includes("'published'"))) {
    const freshProdCols = new Set(
      (sqlite.prepare('PRAGMA table_info(products)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    const colOr = (name: string, fallback: string) => (freshProdCols.has(name) ? name : fallback);
    sqlite.pragma('foreign_keys = OFF');
    const migrateProducts = sqlite.transaction(() => {
      sqlite.exec(`
        CREATE TABLE products_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
          subcategory TEXT DEFAULT '',
          name TEXT NOT NULL,
          slug TEXT NOT NULL UNIQUE,
          brand TEXT NOT NULL DEFAULT 'Generic',
          description TEXT NOT NULL,
          specifications_json TEXT NOT NULL DEFAULT '{}',
          reference_price INTEGER NOT NULL CHECK(reference_price >= 0),
          selling_price INTEGER NOT NULL CHECK(selling_price >= 0),
          discount_percent INTEGER NOT NULL DEFAULT 0 CHECK(discount_percent >= 0 AND discount_percent <= 90),
          stock_qty INTEGER NOT NULL DEFAULT 0 CHECK(stock_qty >= 0),
          image_url TEXT DEFAULT '',
          gallery_json TEXT NOT NULL DEFAULT '[]',
          variants_json TEXT NOT NULL DEFAULT '[]',
          status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('draft', 'pending', 'pending_review', 'approved', 'rejected', 'published', 'archived')),
          rejection_reason TEXT DEFAULT '',
          reviewed_by TEXT DEFAULT '',
          reviewed_at TEXT DEFAULT '',
          published_at TEXT DEFAULT '',
          archived_at TEXT DEFAULT '',
          seo_title TEXT DEFAULT '',
          seo_description TEXT DEFAULT '',
          fb_caption_en TEXT DEFAULT '',
          fb_caption_bn TEXT DEFAULT '',
          fb_posted_at TEXT DEFAULT '',
          fb_post_url TEXT DEFAULT '',
          fb_page_name TEXT DEFAULT '',
          fb_post_count INTEGER NOT NULL DEFAULT 0,
          verification_status TEXT NOT NULL DEFAULT 'awaiting_verification' CHECK(verification_status IN ('verified_reference', 'awaiting_verification')),
          source_reference TEXT DEFAULT '',
          fb_post_id TEXT DEFAULT '',
          is_featured INTEGER NOT NULL DEFAULT 0,
          is_flash_sale INTEGER NOT NULL DEFAULT 0,
          is_trending INTEGER NOT NULL DEFAULT 0,
          is_best_seller INTEGER NOT NULL DEFAULT 0,
          is_new_arrival INTEGER NOT NULL DEFAULT 0,
          free_delivery INTEGER NOT NULL DEFAULT 0,
          condition TEXT NOT NULL DEFAULT 'new' CHECK(condition IN ('new', 'refurbished')),
          rating_avg REAL NOT NULL DEFAULT 0,
          review_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT ''
        );
        INSERT INTO products_migrated (
          id, seller_id, store_id, category_id, subcategory, name, slug, brand, description,
          specifications_json, reference_price, selling_price, discount_percent, stock_qty,
          image_url, gallery_json, variants_json, status,
          rejection_reason, reviewed_by, reviewed_at, published_at, archived_at,
          seo_title, seo_description, fb_caption_en, fb_caption_bn, fb_posted_at, fb_post_url, fb_page_name, fb_post_count,
          verification_status, source_reference, fb_post_id,
          is_featured, is_flash_sale, is_trending, is_best_seller, is_new_arrival,
          free_delivery, condition, rating_avg, review_count, created_at, updated_at
        )
        SELECT
          id, seller_id, store_id, category_id, subcategory, name, slug, brand, description,
          specifications_json, reference_price, selling_price, discount_percent, stock_qty,
          image_url, gallery_json, variants_json, status,
          ${colOr('rejection_reason', "''")}, ${colOr('reviewed_by', "''")}, ${colOr('reviewed_at', "''")},
          ${colOr('published_at', "''")}, ${colOr('archived_at', "''")},
          ${colOr('seo_title', "''")}, ${colOr('seo_description', "''")},
          ${colOr('fb_caption_en', "''")}, ${colOr('fb_caption_bn', "''")},
          ${colOr('fb_posted_at', "''")}, ${colOr('fb_post_url', "''")}, ${colOr('fb_page_name', "''")}, ${colOr('fb_post_count', '0')},
          verification_status, source_reference, ${colOr('fb_post_id', "''")},
          is_featured, is_flash_sale, is_trending, is_best_seller, is_new_arrival,
          ${colOr('free_delivery', '0')}, ${colOr('condition', "'new'")},
          rating_avg, review_count, created_at, ${colOr('updated_at', 'created_at')}
        FROM products;
        DROP TABLE products;
        ALTER TABLE products_migrated RENAME TO products;
        CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
        CREATE INDEX IF NOT EXISTS idx_products_store ON products(store_id);
        CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
        CREATE INDEX IF NOT EXISTS idx_products_status_cat ON products(status, category_id);
        CREATE INDEX IF NOT EXISTS idx_products_status_store ON products(status, store_id);
      `);
    });
    migrateProducts();
    sqlite.pragma('foreign_keys = ON');
  }
  sqlite.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_products_fb_post_id ON products(fb_post_id) WHERE fb_post_id <> ''");
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_products_status_store ON products(status, store_id)');

  const dzCols = sqlite.prepare('PRAGMA table_info(delivery_zones)').all() as Array<{ name: string }>;
  const dzColNames = new Set(dzCols.map((c) => c.name));
  if (!dzColNames.has('is_enabled')) sqlite.exec('ALTER TABLE delivery_zones ADD COLUMN is_enabled INTEGER NOT NULL DEFAULT 1');
  if (!dzColNames.has('courier_name')) sqlite.exec("ALTER TABLE delivery_zones ADD COLUMN courier_name TEXT NOT NULL DEFAULT 'NEXORA Express'");
  if (!dzColNames.has('courier_phone')) sqlite.exec("ALTER TABLE delivery_zones ADD COLUMN courier_phone TEXT NOT NULL DEFAULT ''");
  if (!dzColNames.has('city_area_rules')) sqlite.exec("ALTER TABLE delivery_zones ADD COLUMN city_area_rules TEXT NOT NULL DEFAULT ''");
  if (!dzColNames.has('return_policy')) sqlite.exec("ALTER TABLE delivery_zones ADD COLUMN return_policy TEXT NOT NULL DEFAULT ''");

  const couponCols = sqlite.prepare('PRAGMA table_info(coupons)').all() as Array<{ name: string }>;
  const couponColNames = new Set(couponCols.map((c) => c.name));
  if (!couponColNames.has('max_uses')) sqlite.exec('ALTER TABLE coupons ADD COLUMN max_uses INTEGER NOT NULL DEFAULT 0');
  if (!couponColNames.has('used_count')) sqlite.exec('ALTER TABLE coupons ADD COLUMN used_count INTEGER NOT NULL DEFAULT 0');
  if (!couponColNames.has('per_user_limit')) sqlite.exec('ALTER TABLE coupons ADD COLUMN per_user_limit INTEGER NOT NULL DEFAULT 0');

  const userCols = sqlite.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  const userColNames = new Set(userCols.map((c) => c.name));
  if (!userColNames.has('admin_label')) {
    sqlite.exec("ALTER TABLE users ADD COLUMN admin_label TEXT NOT NULL DEFAULT 'Super Admin'");
  }
  if (!userColNames.has('admin_permissions')) {
    sqlite.exec('ALTER TABLE users ADD COLUMN admin_permissions TEXT NOT NULL DEFAULT \'["*"]\'');
  }
  if (!userColNames.has('token_version')) {
    sqlite.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1');
  }
  if (!userColNames.has('loyalty_points')) {
    sqlite.exec('ALTER TABLE users ADD COLUMN loyalty_points INTEGER NOT NULL DEFAULT 0');
  }
  if (!userColNames.has('referral_code')) {
    sqlite.exec("ALTER TABLE users ADD COLUMN referral_code TEXT DEFAULT ''");
  }
  if (!userColNames.has('referred_by_user_id')) {
    sqlite.exec('ALTER TABLE users ADD COLUMN referred_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
  }
  if (!userColNames.has('is_suspended')) {
    sqlite.exec('ALTER TABLE users ADD COLUMN is_suspended INTEGER NOT NULL DEFAULT 0');
  }
  if (!userColNames.has('username')) {
    sqlite.exec("ALTER TABLE users ADD COLUMN username TEXT DEFAULT ''");
  }
  sqlite.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique ON users(LOWER(username)) WHERE username <> '';
    CREATE INDEX IF NOT EXISTS idx_profiles_user_id ON profiles(user_id);
    INSERT OR IGNORE INTO profiles (user_id, full_name, email, phone)
    SELECT id, name, email, COALESCE(phone, '') FROM users;
  `);

  const storeCols = sqlite.prepare('PRAGMA table_info(stores)').all() as Array<{ name: string }>;
  const storeColNames = new Set(storeCols.map((c) => c.name));
  if (!storeColNames.has('tagline')) sqlite.exec("ALTER TABLE stores ADD COLUMN tagline TEXT DEFAULT ''");
  if (!storeColNames.has('banner_url')) sqlite.exec("ALTER TABLE stores ADD COLUMN banner_url TEXT DEFAULT ''");
  if (!storeColNames.has('logo_url')) sqlite.exec("ALTER TABLE stores ADD COLUMN logo_url TEXT DEFAULT ''");
  if (!storeColNames.has('verification_note')) sqlite.exec("ALTER TABLE stores ADD COLUMN verification_note TEXT DEFAULT ''");
  if (!storeColNames.has('business_doc_ref')) sqlite.exec("ALTER TABLE stores ADD COLUMN business_doc_ref TEXT DEFAULT ''");

  const oiCols = sqlite.prepare('PRAGMA table_info(order_items)').all() as Array<{ name: string }>;
  const oiColNames = new Set(oiCols.map((c) => c.name));
  if (!oiColNames.has('fulfillment_status')) {
    sqlite.exec("ALTER TABLE order_items ADD COLUMN fulfillment_status TEXT NOT NULL DEFAULT 'pending'");
  }
  if (!oiColNames.has('tracking_number')) {
    sqlite.exec("ALTER TABLE order_items ADD COLUMN tracking_number TEXT DEFAULT ''");
  }
  if (!oiColNames.has('courier_name')) {
    sqlite.exec("ALTER TABLE order_items ADD COLUMN courier_name TEXT DEFAULT ''");
  }
  if (!oiColNames.has('fulfilled_at')) {
    sqlite.exec("ALTER TABLE order_items ADD COLUMN fulfilled_at TEXT DEFAULT ''");
  }

  const pmSqlRow = sqlite
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payment_methods'")
    .get() as { sql?: string } | undefined;
  const pmCols = sqlite.prepare('PRAGMA table_info(payment_methods)').all() as Array<{ name: string }>;
  const pmColNames = new Set(pmCols.map((c) => c.name));
  if (!pmColNames.has('bank_details')) {
    sqlite.exec("ALTER TABLE payment_methods ADD COLUMN bank_details TEXT DEFAULT ''");
  }
  if (pmSqlRow?.sql && !pmSqlRow.sql.includes("'sslcommerz'")) {
    sqlite.pragma('foreign_keys = OFF');
    const migratePm = sqlite.transaction(() => {
      sqlite.exec(`
        CREATE TABLE payment_methods_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT NOT NULL UNIQUE CHECK(code IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz')),
          display_name TEXT NOT NULL,
          payment_type TEXT NOT NULL DEFAULT 'manual' CHECK(payment_type IN ('cod', 'manual', 'gateway_ready')),
          is_enabled INTEGER NOT NULL DEFAULT 1,
          sort_order INTEGER NOT NULL DEFAULT 1,
          merchant_account TEXT DEFAULT '',
          account_type TEXT DEFAULT 'Personal',
          instructions TEXT DEFAULT '',
          verification_rules TEXT DEFAULT '',
          bank_details TEXT DEFAULT '',
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO payment_methods_migrated (id, code, display_name, payment_type, is_enabled, sort_order, merchant_account, account_type, instructions, verification_rules, bank_details, updated_at)
        SELECT id, code, display_name, payment_type, is_enabled, sort_order, merchant_account, account_type, instructions, verification_rules, ${pmColNames.has('bank_details') ? 'bank_details' : "''"}, updated_at FROM payment_methods;
        DROP TABLE payment_methods;
        ALTER TABLE payment_methods_migrated RENAME TO payment_methods;
      `);
    });
    migratePm();
    sqlite.pragma('foreign_keys = ON');
  }

  const payoutsSqlRow = sqlite
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payouts'")
    .get() as { sql?: string } | undefined;
  if (payoutsSqlRow?.sql && !payoutsSqlRow.sql.includes("'rocket'")) {
    sqlite.pragma('foreign_keys = OFF');
    const migratePayouts = sqlite.transaction(() => {
      sqlite.exec(`
        CREATE TABLE payouts_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          amount INTEGER NOT NULL CHECK(amount > 0),
          method TEXT NOT NULL CHECK(method IN ('bkash', 'nagad', 'rocket', 'bank')),
          account_details TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'paid', 'rejected')),
          requested_at TEXT NOT NULL DEFAULT (datetime('now')),
          processed_at TEXT DEFAULT '',
          admin_note TEXT DEFAULT ''
        );
        INSERT INTO payouts_migrated (id, store_id, seller_id, amount, method, account_details, status, requested_at, processed_at, admin_note)
        SELECT id, store_id, seller_id, amount, method, account_details, status, requested_at, processed_at, admin_note FROM payouts;
        DROP TABLE payouts;
        ALTER TABLE payouts_migrated RENAME TO payouts;
        CREATE INDEX IF NOT EXISTS idx_payouts_store ON payouts(store_id);
      `);
    });
    migratePayouts();
    sqlite.pragma('foreign_keys = ON');
  }

  const ordersSqlRow = sqlite
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orders'")
    .get() as { sql?: string } | undefined;
  const orderCols = sqlite.prepare('PRAGMA table_info(orders)').all() as Array<{ name: string }>;
  const orderColNames = new Set(orderCols.map((c) => c.name));

  if (
    ordersSqlRow?.sql &&
    (!ordersSqlRow.sql.includes('out_for_delivery') ||
      !ordersSqlRow.sql.includes("'nagad'") ||
      !ordersSqlRow.sql.includes("'sslcommerz'") ||
      !ordersSqlRow.sql.includes("'rejected'") ||
      !ordersSqlRow.sql.includes("'under_review'") ||
      !ordersSqlRow.sql.includes("'refund_pending'") ||
      !orderColNames.has('tracking_number') ||
      !orderColNames.has('loyalty_points_used') ||
      !orderColNames.has('payment_receipt_url') ||
      !orderColNames.has('cod_status'))
  ) {
    sqlite.pragma('foreign_keys = OFF');
    const migrateOrders = sqlite.transaction(() => {
      sqlite.exec(`
        CREATE TABLE orders_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_number TEXT NOT NULL UNIQUE,
          customer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          customer_name TEXT NOT NULL,
          phone TEXT NOT NULL,
          division TEXT NOT NULL,
          district TEXT NOT NULL,
          upazila TEXT NOT NULL,
          full_address TEXT NOT NULL,
          delivery_instructions TEXT DEFAULT '',
          payment_method TEXT NOT NULL CHECK(payment_method IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz')),
          bkash_tx_id TEXT DEFAULT '',
          bkash_sender_number TEXT DEFAULT '',
          payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending', 'under_review', 'verified', 'rejected', 'failed', 'refund_pending', 'refunded')),
          order_status TEXT NOT NULL DEFAULT 'pending' CHECK(order_status IN ('pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'returned')),
          subtotal INTEGER NOT NULL,
          delivery_charge INTEGER NOT NULL,
          discount_amount INTEGER NOT NULL DEFAULT 0,
          coupon_code TEXT DEFAULT '',
          loyalty_points_used INTEGER NOT NULL DEFAULT 0,
          loyalty_discount INTEGER NOT NULL DEFAULT 0,
          loyalty_points_earned INTEGER NOT NULL DEFAULT 0,
          gateway_session_id TEXT DEFAULT '',
          additional_fee INTEGER NOT NULL DEFAULT 0,
          total_amount INTEGER NOT NULL,
          tracking_number TEXT DEFAULT '',
          courier_name TEXT DEFAULT '',
          steadfast_consignment_id TEXT DEFAULT '',
          steadfast_tracking_code TEXT DEFAULT '',
          steadfast_status TEXT DEFAULT '',
          ai_order_id INTEGER DEFAULT NULL,
          payment_receipt_url TEXT DEFAULT '',
          payment_account_snapshot TEXT DEFAULT '',
          payment_verified_at TEXT DEFAULT '',
          payment_rejection_reason TEXT DEFAULT '',
          cod_status TEXT NOT NULL DEFAULT 'none' CHECK(cod_status IN ('none', 'pending', 'collected', 'reconciled')),
          cod_collected_amount INTEGER NOT NULL DEFAULT 0,
          cod_collected_by TEXT DEFAULT '',
          cod_collected_at TEXT DEFAULT '',
          cod_reconciled_at TEXT DEFAULT '',
          cod_note TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO orders_migrated (
          id, order_number, customer_id, customer_name, phone, division, district, upazila, full_address,
          delivery_instructions, payment_method, bkash_tx_id, bkash_sender_number, payment_status, order_status,
          subtotal, delivery_charge, discount_amount, coupon_code, loyalty_points_used, loyalty_discount,
          loyalty_points_earned, gateway_session_id, additional_fee, total_amount, tracking_number, courier_name,
          steadfast_consignment_id, steadfast_tracking_code, steadfast_status, ai_order_id,
          payment_receipt_url, payment_account_snapshot, payment_verified_at, payment_rejection_reason,
          cod_status, cod_collected_amount, cod_collected_by, cod_collected_at, cod_reconciled_at, cod_note, created_at
        )
        SELECT
          id, order_number, customer_id, customer_name, phone, division, district, upazila, full_address,
          delivery_instructions, payment_method, bkash_tx_id, bkash_sender_number, payment_status, order_status,
          subtotal, delivery_charge, discount_amount, coupon_code,
          ${orderColNames.has('loyalty_points_used') ? 'loyalty_points_used' : '0'},
          ${orderColNames.has('loyalty_discount') ? 'loyalty_discount' : '0'},
          ${orderColNames.has('loyalty_points_earned') ? 'loyalty_points_earned' : '0'},
          ${orderColNames.has('gateway_session_id') ? 'gateway_session_id' : "''"},
          additional_fee, total_amount,
          ${orderColNames.has('tracking_number') ? 'tracking_number' : "''"},
          ${orderColNames.has('courier_name') ? 'courier_name' : "''"},
          ${orderColNames.has('steadfast_consignment_id') ? 'steadfast_consignment_id' : "''"},
          ${orderColNames.has('steadfast_tracking_code') ? 'steadfast_tracking_code' : "''"},
          ${orderColNames.has('steadfast_status') ? 'steadfast_status' : "''"},
          ${orderColNames.has('ai_order_id') ? 'ai_order_id' : 'NULL'},
          ${orderColNames.has('payment_receipt_url') ? 'payment_receipt_url' : "''"},
          ${orderColNames.has('payment_account_snapshot') ? 'payment_account_snapshot' : "''"},
          ${orderColNames.has('payment_verified_at') ? 'payment_verified_at' : "''"},
          ${orderColNames.has('payment_rejection_reason') ? 'payment_rejection_reason' : "''"},
          ${orderColNames.has('cod_status') ? 'cod_status' : "CASE WHEN payment_method = 'cod' THEN CASE WHEN payment_status = 'verified' THEN 'reconciled' ELSE 'pending' END ELSE 'none' END"},
          ${orderColNames.has('cod_collected_amount') ? 'cod_collected_amount' : '0'},
          ${orderColNames.has('cod_collected_by') ? 'cod_collected_by' : "''"},
          ${orderColNames.has('cod_collected_at') ? 'cod_collected_at' : "''"},
          ${orderColNames.has('cod_reconciled_at') ? 'cod_reconciled_at' : "''"},
          ${orderColNames.has('cod_note') ? 'cod_note' : "''"},
          created_at
        FROM orders;
        DROP TABLE orders;
        ALTER TABLE orders_migrated RENAME TO orders;
        CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
        CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
      `);
    });
    migrateOrders();
    sqlite.pragma('foreign_keys = ON');
  }

  // Ensure new Steadfast Courier & AI Order columns exist on existing SQLite orders tables
  const freshOrderCols = sqlite.prepare('PRAGMA table_info(orders)').all() as Array<{ name: string }>;
  const freshOrderColNames = new Set(freshOrderCols.map((c) => c.name));
  if (!freshOrderColNames.has('steadfast_consignment_id')) {
    sqlite.exec("ALTER TABLE orders ADD COLUMN steadfast_consignment_id TEXT DEFAULT ''");
  }
  if (!freshOrderColNames.has('steadfast_tracking_code')) {
    sqlite.exec("ALTER TABLE orders ADD COLUMN steadfast_tracking_code TEXT DEFAULT ''");
  }
  if (!freshOrderColNames.has('steadfast_status')) {
    sqlite.exec("ALTER TABLE orders ADD COLUMN steadfast_status TEXT DEFAULT ''");
  }
  if (!freshOrderColNames.has('ai_order_id')) {
    sqlite.exec('ALTER TABLE orders ADD COLUMN ai_order_id INTEGER DEFAULT NULL');
  }

  // Additive AI PRO voice, handover & ticket columns on SQLite
  const aiConvCols = new Set((sqlite.prepare('PRAGMA table_info(ai_conversations)').all() as Array<{ name: string }>).map((c) => c.name));
  if (!aiConvCols.has('language_selected')) sqlite.exec('ALTER TABLE ai_conversations ADD COLUMN language_selected INTEGER NOT NULL DEFAULT 0');
  if (!aiConvCols.has('ai_paused')) sqlite.exec('ALTER TABLE ai_conversations ADD COLUMN ai_paused INTEGER NOT NULL DEFAULT 0');
  if (!aiConvCols.has('issue_category')) sqlite.exec("ALTER TABLE ai_conversations ADD COLUMN issue_category TEXT DEFAULT ''");
  if (!aiConvCols.has('urgency')) sqlite.exec("ALTER TABLE ai_conversations ADD COLUMN urgency TEXT DEFAULT 'low'");
  if (!aiConvCols.has('assigned_agent_id')) sqlite.exec('ALTER TABLE ai_conversations ADD COLUMN assigned_agent_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
  if (!aiConvCols.has('unanswered_flag')) sqlite.exec('ALTER TABLE ai_conversations ADD COLUMN unanswered_flag INTEGER NOT NULL DEFAULT 0');
  if (!aiConvCols.has('escalation_priority')) sqlite.exec("ALTER TABLE ai_conversations ADD COLUMN escalation_priority TEXT NOT NULL DEFAULT 'normal'");
  if (!aiConvCols.has('escalation_reason')) sqlite.exec("ALTER TABLE ai_conversations ADD COLUMN escalation_reason TEXT DEFAULT ''");
  if (!aiConvCols.has('resolved_by_ai')) sqlite.exec('ALTER TABLE ai_conversations ADD COLUMN resolved_by_ai INTEGER NOT NULL DEFAULT 0');
  if (!aiConvCols.has('status')) sqlite.exec("ALTER TABLE ai_conversations ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  if (!aiConvCols.has('detected_lang_style')) sqlite.exec("ALTER TABLE ai_conversations ADD COLUMN detected_lang_style TEXT NOT NULL DEFAULT 'en'");

  const aiMsgCols = new Set((sqlite.prepare('PRAGMA table_info(ai_messages)').all() as Array<{ name: string }>).map((c) => c.name));
  if (!aiMsgCols.has('input_mode')) sqlite.exec("ALTER TABLE ai_messages ADD COLUMN input_mode TEXT NOT NULL DEFAULT 'text'");
  if (!aiMsgCols.has('intent_secondary')) sqlite.exec("ALTER TABLE ai_messages ADD COLUMN intent_secondary TEXT DEFAULT ''");
  if (!aiMsgCols.has('urgency')) sqlite.exec("ALTER TABLE ai_messages ADD COLUMN urgency TEXT DEFAULT 'low'");
  if (!aiMsgCols.has('latency_ms')) sqlite.exec('ALTER TABLE ai_messages ADD COLUMN latency_ms INTEGER NOT NULL DEFAULT 0');
  if (!aiMsgCols.has('tokens_used')) sqlite.exec('ALTER TABLE ai_messages ADD COLUMN tokens_used INTEGER NOT NULL DEFAULT 0');
  if (!aiMsgCols.has('is_unanswered')) sqlite.exec('ALTER TABLE ai_messages ADD COLUMN is_unanswered INTEGER NOT NULL DEFAULT 0');
  if (!aiMsgCols.has('prompt_injection_flagged')) sqlite.exec('ALTER TABLE ai_messages ADD COLUMN prompt_injection_flagged INTEGER NOT NULL DEFAULT 0');
  if (!aiMsgCols.has('confidence')) sqlite.exec("ALTER TABLE ai_messages ADD COLUMN confidence TEXT NOT NULL DEFAULT 'high'");

  const stCols = new Set((sqlite.prepare('PRAGMA table_info(support_tickets)').all() as Array<{ name: string }>).map((c) => c.name));
  if (!stCols.has('conversation_id')) sqlite.exec('ALTER TABLE support_tickets ADD COLUMN conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL');
  if (!stCols.has('assigned_admin_id')) sqlite.exec('ALTER TABLE support_tickets ADD COLUMN assigned_admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
  if (!stCols.has('assigned_admin_name')) sqlite.exec("ALTER TABLE support_tickets ADD COLUMN assigned_admin_name TEXT DEFAULT ''");
  if (!stCols.has('ai_paused')) sqlite.exec('ALTER TABLE support_tickets ADD COLUMN ai_paused INTEGER NOT NULL DEFAULT 0');
  if (!stCols.has('internal_note')) sqlite.exec("ALTER TABLE support_tickets ADD COLUMN internal_note TEXT DEFAULT ''");
  if (!stCols.has('context_summary')) sqlite.exec("ALTER TABLE support_tickets ADD COLUMN context_summary TEXT DEFAULT ''");
  if (!stCols.has('resolution_rating')) sqlite.exec('ALTER TABLE support_tickets ADD COLUMN resolution_rating INTEGER DEFAULT NULL');
  if (!stCols.has('resolution_comment')) sqlite.exec("ALTER TABLE support_tickets ADD COLUMN resolution_comment TEXT DEFAULT ''");
  if (!stCols.has('priority')) sqlite.exec("ALTER TABLE support_tickets ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal'");
  if (!stCols.has('assigned_agent_id')) sqlite.exec('ALTER TABLE support_tickets ADD COLUMN assigned_agent_id INTEGER REFERENCES support_agents(id) ON DELETE SET NULL');
  if (!stCols.has('source_channel')) sqlite.exec("ALTER TABLE support_tickets ADD COLUMN source_channel TEXT NOT NULL DEFAULT 'web'");

  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_support_conv ON support_tickets(conversation_id)');
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_support_agents_status ON support_agents(is_active, availability_status)');
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_ai_feedback_conv ON ai_feedback(conversation_id, created_at)');
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_ai_prefs_guest ON customer_ai_preferences(guest_session_id)');

  // Safely migrate existing SQLite ai_order_requests CHECK constraint to support all 5 primary methods
  const aiReqMeta = sqlite
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ai_order_requests'")
    .get() as { sql?: string } | undefined;
  if (aiReqMeta?.sql && !aiReqMeta.sql.includes("'nagad'")) {
    sqlite.pragma('foreign_keys = OFF');
    const migrateAiOrderRequests = sqlite.transaction(() => {
      sqlite.exec(`
        CREATE TABLE ai_order_requests_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL,
          customer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          division TEXT NOT NULL DEFAULT 'Dhaka',
          district TEXT NOT NULL DEFAULT 'Dhaka',
          upazila TEXT NOT NULL DEFAULT 'Dhaka Metro',
          full_address TEXT NOT NULL,
          product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          product_name TEXT NOT NULL,
          variant_label TEXT NOT NULL DEFAULT 'Standard',
          quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity > 0),
          unit_price INTEGER NOT NULL DEFAULT 0,
          delivery_charge INTEGER NOT NULL DEFAULT 0,
          total_amount INTEGER NOT NULL DEFAULT 0,
          payment_method TEXT NOT NULL DEFAULT 'cod' CHECK(payment_method IN ('cod', 'bkash', 'nagad', 'rocket', 'bank')),
          bkash_tx_id TEXT DEFAULT '',
          bkash_sender_number TEXT DEFAULT '',
          ai_summary TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending_admin_approval' CHECK(status IN ('pending_admin_approval', 'approved', 'rejected', 'converted')),
          reviewed_by TEXT DEFAULT '',
          admin_note TEXT DEFAULT '',
          converted_order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
          converted_order_number TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          reviewed_at TEXT DEFAULT ''
        );
        INSERT INTO ai_order_requests_migrated (
          id, conversation_id, customer_id, customer_name, customer_phone, division, district, upazila, full_address,
          product_id, product_name, variant_label, quantity, unit_price, delivery_charge, total_amount,
          payment_method, bkash_tx_id, bkash_sender_number, ai_summary, status, reviewed_by, admin_note,
          converted_order_id, converted_order_number, created_at, reviewed_at
        )
        SELECT
          id, conversation_id, customer_id, customer_name, customer_phone, division, district, upazila, full_address,
          product_id, product_name, variant_label, quantity, unit_price, delivery_charge, total_amount,
          payment_method, bkash_tx_id, bkash_sender_number, ai_summary, status, reviewed_by, admin_note,
          converted_order_id, converted_order_number, created_at, reviewed_at
        FROM ai_order_requests;
        DROP TABLE ai_order_requests;
        ALTER TABLE ai_order_requests_migrated RENAME TO ai_order_requests;
        CREATE INDEX IF NOT EXISTS idx_ai_order_requests_status ON ai_order_requests(status, created_at);
      `);
    });
    migrateAiOrderRequests();
    sqlite.pragma('foreign_keys = ON');
  }

  if (!freshOrderColNames.has('payment_account_snapshot')) {
    sqlite.exec("ALTER TABLE orders ADD COLUMN payment_account_snapshot TEXT DEFAULT ''");
  }
  const psCols = new Set((sqlite.prepare('PRAGMA table_info(payment_submissions)').all() as Array<{ name: string }>).map((c) => c.name));
  if (!psCols.has('payment_account_snapshot')) {
    sqlite.exec("ALTER TABLE payment_submissions ADD COLUMN payment_account_snapshot TEXT DEFAULT ''");
  }

  const psSqlRow = sqlite
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payment_submissions'")
    .get() as { sql?: string } | undefined;
  if (psSqlRow?.sql && (!psSqlRow.sql.includes("'under_review'") || !psSqlRow.sql.includes("'refund_pending'"))) {
    const freshPsCols = new Set((sqlite.prepare('PRAGMA table_info(payment_submissions)').all() as Array<{ name: string }>).map((c) => c.name));
    sqlite.pragma('foreign_keys = OFF');
    const migratePaymentSubmissions = sqlite.transaction(() => {
      sqlite.exec(`
        CREATE TABLE payment_submissions_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          order_number TEXT NOT NULL,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          payment_method TEXT NOT NULL CHECK(payment_method IN ('cod', 'bkash', 'nagad', 'rocket', 'bank', 'sslcommerz')),
          expected_amount INTEGER NOT NULL,
          submitted_amount INTEGER NOT NULL DEFAULT 0,
          received_amount INTEGER NOT NULL DEFAULT 0,
          sender_number TEXT DEFAULT '',
          trx_id TEXT DEFAULT '',
          trx_id_norm TEXT DEFAULT '',
          sender_bank_name TEXT DEFAULT '',
          receipt_url TEXT DEFAULT '',
          payment_account_snapshot TEXT DEFAULT '',
          note TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'under_review', 'verified', 'rejected', 'refund_pending', 'refunded')),
          rejection_reason TEXT DEFAULT '',
          verified_by TEXT DEFAULT '',
          verified_at TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO payment_submissions_migrated (
          id, order_id, order_number, user_id, payment_method, expected_amount, submitted_amount, received_amount,
          sender_number, trx_id, trx_id_norm, sender_bank_name, receipt_url, payment_account_snapshot, note,
          status, rejection_reason, verified_by, verified_at, created_at, updated_at
        )
        SELECT
          id, order_id, order_number, user_id, payment_method, expected_amount, submitted_amount, received_amount,
          sender_number, trx_id, trx_id_norm, sender_bank_name, receipt_url,
          ${freshPsCols.has('payment_account_snapshot') ? 'payment_account_snapshot' : "''"},
          note, status, rejection_reason, verified_by, verified_at, created_at, updated_at
        FROM payment_submissions;
        DROP TABLE payment_submissions;
        ALTER TABLE payment_submissions_migrated RENAME TO payment_submissions;
        CREATE INDEX IF NOT EXISTS idx_pay_sub_order ON payment_submissions(order_id);
        CREATE INDEX IF NOT EXISTS idx_pay_sub_status ON payment_submissions(status, payment_method);
        CREATE INDEX IF NOT EXISTS idx_pay_sub_trx ON payment_submissions(trx_id_norm);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_pay_sub_unique_trx ON payment_submissions(payment_method, trx_id_norm) WHERE trx_id_norm <> '' AND status IN ('pending', 'under_review', 'verified', 'refund_pending');
      `);
    });
    migratePaymentSubmissions();
    sqlite.pragma('foreign_keys = ON');
  } else {
    const idxRow = sqlite
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_pay_sub_unique_trx'")
      .get() as { sql?: string } | undefined;
    if (idxRow?.sql && !idxRow.sql.includes("'under_review'")) {
      sqlite.exec(`
        DROP INDEX IF EXISTS idx_pay_sub_unique_trx;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_pay_sub_unique_trx ON payment_submissions(payment_method, trx_id_norm) WHERE trx_id_norm <> '' AND status IN ('pending', 'under_review', 'verified', 'refund_pending');
      `);
    }
  }

  sqlite.exec(`
    INSERT OR IGNORE INTO admin_roles (user_id, role_name, permissions_json, is_active)
    SELECT id, COALESCE(NULLIF(admin_label, ''), 'Super Admin'), COALESCE(NULLIF(admin_permissions, ''), '["*"]'),
           CASE WHEN COALESCE(is_suspended, 0) = 0 THEN 1 ELSE 0 END
    FROM users
    WHERE role = 'admin';
    INSERT OR IGNORE INTO admin_security (user_id, passcode_hash, passcode_source)
    SELECT id, '', 'env'
    FROM users
    WHERE role = 'admin';
  `);

  // Track SQLite migration versions idempotently
  const insertMig = sqlite.prepare('INSERT OR IGNORE INTO schema_migrations (version, description) VALUES (?, ?)');
  insertMig.run('001_baseline_marketplace', 'Baseline multi-vendor marketplace schema');
  insertMig.run('002_five_manual_payments', 'Support bKash, Nagad, Rocket, Bank Transfer, and COD manual workflows');
  insertMig.run('003_ai_pro_voice_telemetry', 'Add AI PRO language gate, pause/handover, ticket assignment, and usage logs');
  insertMig.run('004_manual_payment_trxid_snapshot', 'Preserve receiving account snapshots on orders and payment submissions');
  insertMig.run('005_payment_review_refund_pending', 'Support under_review and refund_pending manual payment lifecycle statuses');
  insertMig.run('006_postgres_schema_fk_order_fix', 'Ensure orders precedes coupon_redemptions and idx_support_conv follows column migration');
  insertMig.run('007_user_profiles_and_avatars', 'Add profiles table, gender/DOB/address/avatar_url fields, and user.username support');
  insertMig.run('008_admin_security_and_roles', 'Add admin_roles and admin_security tables for 3-factor admin authentication and lockout');
  insertMig.run('009_facebook_product_sync', 'Add facebook_connections, facebook_sync_items, facebook_sync_logs, and products.fb_post_id');
  insertMig.run('010_central_product_manager', 'Add 6-state product lifecycle, rejection feedback, SEO fields, and manual Facebook publishing history');
  insertMig.run('011_ai_support_assistant', 'Add support_agents, ai_feedback, customer_ai_preferences, and enhanced AI conversation/ticket tracking columns');
  insertMig.run('012_manual_fb_import_page_name', 'Add products.fb_page_name and fb_post_url index for zero-budget Manual Facebook Product Import Center');

  // ==================== 013: NEXORA AI COMMERCE HUB (SQLite) ====================
  const orderCols013 = new Set((sqlite.pragma('table_info(orders)') as Array<{ name: string }>).map((c) => c.name));
  if (!orderCols013.has('internal_admin_note')) {
    sqlite.exec("ALTER TABLE orders ADD COLUMN internal_admin_note TEXT DEFAULT ''");
  }
  const shipCols013 = new Set((sqlite.pragma('table_info(courier_shipments)') as Array<{ name: string }>).map((c) => c.name));
  if (!shipCols013.has('courier_account_id')) {
    sqlite.exec('ALTER TABLE courier_shipments ADD COLUMN courier_account_id INTEGER');
  }
  if (!shipCols013.has('booking_status')) {
    sqlite.exec("ALTER TABLE courier_shipments ADD COLUMN booking_status TEXT NOT NULL DEFAULT 'manual'");
  }
  if (!shipCols013.has('is_return')) {
    sqlite.exec('ALTER TABLE courier_shipments ADD COLUMN is_return INTEGER NOT NULL DEFAULT 0');
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS connected_channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_key TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      platform TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'configuration_required',
      account_id TEXT DEFAULT '',
      account_name TEXT DEFAULT '',
      webhook_url TEXT DEFAULT '',
      webhook_verified INTEGER NOT NULL DEFAULT 0,
      encrypted_access_token TEXT DEFAULT '',
      encrypted_app_secret TEXT DEFAULT '',
      token_hint TEXT DEFAULT '',
      permissions_json TEXT NOT NULL DEFAULT '[]',
      ai_auto_reply INTEGER NOT NULL DEFAULT 1,
      last_event_at TEXT DEFAULT '',
      last_checked_at TEXT DEFAULT '',
      last_error TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS social_pages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id INTEGER REFERENCES connected_channels(id) ON DELETE SET NULL,
      platform TEXT NOT NULL,
      external_page_id TEXT NOT NULL,
      page_name TEXT NOT NULL,
      page_url TEXT DEFAULT '',
      instagram_account_id TEXT DEFAULT '',
      whatsapp_phone_number_id TEXT DEFAULT '',
      default_store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'configuration_required',
      webhook_subscribed INTEGER NOT NULL DEFAULT 0,
      auto_sync_enabled INTEGER NOT NULL DEFAULT 0,
      last_synced_at TEXT DEFAULT '',
      last_error TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(platform, external_page_id)
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL,
      external_thread_id TEXT NOT NULL,
      social_page_id INTEGER REFERENCES social_pages(id) ON DELETE SET NULL,
      linked_ai_conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL,
      customer_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL DEFAULT 'Customer',
      customer_handle TEXT DEFAULT '',
      customer_avatar TEXT DEFAULT '',
      customer_phone TEXT DEFAULT '',
      assigned_agent_id INTEGER REFERENCES support_agents(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'open',
      priority TEXT NOT NULL DEFAULT 'normal',
      ai_enabled INTEGER NOT NULL DEFAULT 1,
      unread_count INTEGER NOT NULL DEFAULT 0,
      tags_json TEXT NOT NULL DEFAULT '[]',
      last_message_preview TEXT DEFAULT '',
      last_message_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(channel, external_thread_id)
    );
    CREATE INDEX IF NOT EXISTS idx_hub_conv_status ON conversations(status, last_message_at);
    CREATE INDEX IF NOT EXISTS idx_hub_conv_channel ON conversations(channel, last_message_at);

    CREATE TABLE IF NOT EXISTS conversation_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      channel TEXT NOT NULL,
      external_message_id TEXT DEFAULT '',
      sender_type TEXT NOT NULL,
      sender_name TEXT DEFAULT '',
      message_type TEXT NOT NULL DEFAULT 'text',
      body TEXT NOT NULL DEFAULT '',
      media_url TEXT DEFAULT '',
      transcript TEXT DEFAULT '',
      detected_language TEXT DEFAULT '',
      delivery_status TEXT NOT NULL DEFAULT 'received',
      error_message TEXT DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_hub_msg_conv ON conversation_messages(conversation_id, id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_hub_msg_dedup ON conversation_messages(channel, external_message_id) WHERE external_message_id <> '';

    CREATE TABLE IF NOT EXISTS ai_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      setting_key TEXT NOT NULL UNIQUE,
      default_language TEXT NOT NULL DEFAULT 'auto',
      response_tone TEXT NOT NULL DEFAULT 'friendly',
      auto_reply_website INTEGER NOT NULL DEFAULT 1,
      auto_reply_messenger INTEGER NOT NULL DEFAULT 0,
      auto_reply_comments INTEGER NOT NULL DEFAULT 0,
      auto_reply_instagram INTEGER NOT NULL DEFAULT 0,
      auto_reply_whatsapp INTEGER NOT NULL DEFAULT 0,
      image_understanding_enabled INTEGER NOT NULL DEFAULT 1,
      voice_understanding_enabled INTEGER NOT NULL DEFAULT 1,
      allow_chat_ordering INTEGER NOT NULL DEFAULT 1,
      require_stock_recheck INTEGER NOT NULL DEFAULT 1,
      never_invent_prices INTEGER NOT NULL DEFAULT 1,
      handover_keywords_json TEXT NOT NULL DEFAULT '["human","agent","complaint","refund","fraud","manager"]',
      auto_courier_mode TEXT NOT NULL DEFAULT 'manual',
      default_courier_code TEXT NOT NULL DEFAULT 'steadfast',
      system_prompt_extra TEXT DEFAULT '',
      updated_by TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS automation_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      trigger_type TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'all',
      condition_json TEXT NOT NULL DEFAULT '{}',
      action_type TEXT NOT NULL,
      action_json TEXT NOT NULL DEFAULT '{}',
      is_active INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 10,
      hit_count INTEGER NOT NULL DEFAULT 0,
      last_triggered_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS product_import_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_type TEXT NOT NULL DEFAULT 'facebook_graph',
      social_page_id INTEGER REFERENCES social_pages(id) ON DELETE SET NULL,
      page_name TEXT DEFAULT '',
      target_store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      total_found INTEGER NOT NULL DEFAULT 0,
      imported_count INTEGER NOT NULL DEFAULT 0,
      updated_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT DEFAULT '',
      started_by TEXT DEFAULT '',
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS product_import_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER REFERENCES product_import_jobs(id) ON DELETE CASCADE,
      external_id TEXT DEFAULT '',
      product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
      product_name TEXT DEFAULT '',
      action TEXT NOT NULL,
      status TEXT NOT NULL,
      message TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_import_logs_job ON product_import_logs(job_id, id);

    CREATE TABLE IF NOT EXISTS order_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
      order_number TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      barcode_value TEXT DEFAULT '',
      issued_by TEXT DEFAULT 'System',
      download_count INTEGER NOT NULL DEFAULT 0,
      issued_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS courier_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      courier_code TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      api_base_url TEXT DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'configuration_required',
      encrypted_credentials TEXT DEFAULT '',
      credential_hint TEXT DEFAULT '',
      is_configured INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      priority INTEGER NOT NULL DEFAULT 10,
      supported_zones_json TEXT NOT NULL DEFAULT '["Dhaka","Outside Dhaka"]',
      auto_cod_enabled INTEGER NOT NULL DEFAULT 1,
      last_tested_at TEXT DEFAULT '',
      last_test_status TEXT DEFAULT '',
      last_test_message TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS shipment_tracking_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shipment_id INTEGER NOT NULL REFERENCES courier_shipments(id) ON DELETE CASCADE,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      courier_code TEXT NOT NULL,
      status TEXT NOT NULL,
      location TEXT DEFAULT '',
      message TEXT DEFAULT '',
      event_source TEXT NOT NULL DEFAULT 'system',
      raw_payload TEXT DEFAULT '',
      occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ship_events_ship ON shipment_tracking_events(shipment_id, id);
    CREATE INDEX IF NOT EXISTS idx_ship_events_order ON shipment_tracking_events(order_id, id);

    CREATE TABLE IF NOT EXISTS integration_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      provider TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'info',
      event_type TEXT NOT NULL,
      reference_id TEXT DEFAULT '',
      message TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_int_logs_cat ON integration_logs(category, created_at);

    CREATE TABLE IF NOT EXISTS customer_support_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
      ai_conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      guest_session_id TEXT DEFAULT '',
      channel TEXT NOT NULL DEFAULT 'website_chat',
      language TEXT NOT NULL DEFAULT 'auto',
      status TEXT NOT NULL DEFAULT 'active',
      ai_paused INTEGER NOT NULL DEFAULT 0,
      linked_order_number TEXT DEFAULT '',
      last_activity_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customer_followups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,
      customer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      customer_phone TEXT DEFAULT '',
      trigger_reason TEXT NOT NULL DEFAULT 'price_inquiry',
      message_text TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'website',
      status TEXT NOT NULL DEFAULT 'pending',
      scheduled_at TEXT NOT NULL,
      sent_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notification_delivery_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
      order_number TEXT NOT NULL,
      courier_code TEXT NOT NULL DEFAULT 'steadfast',
      event_status TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'sms',
      message_text TEXT NOT NULL,
      dedup_hash TEXT NOT NULL UNIQUE,
      sent_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS facebook_comment_automations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      social_page_id INTEGER REFERENCES social_pages(id) ON DELETE SET NULL,
      post_id TEXT NOT NULL,
      comment_id TEXT NOT NULL UNIQUE,
      customer_name TEXT DEFAULT '',
      customer_id TEXT DEFAULT '',
      comment_text TEXT NOT NULL,
      intent TEXT DEFAULT '',
      public_reply_text TEXT DEFAULT '',
      private_reply_text TEXT DEFAULT '',
      public_sent INTEGER NOT NULL DEFAULT 0,
      private_sent INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  insertMig.run('013_ai_commerce_hub', 'Add Unified Inbox, Social Pages, AI Settings, Automation Rules, Product Import Jobs/Logs, Order Invoices, 6 Courier Accounts, Shipment Tracking Events, Integration Logs, and Customer Support Sessions');
  insertMig.run('014_ai_sales_assistant_automation', 'Add customer_followups, notification_delivery_logs, and facebook_comment_automations tables');

  // ==================== 015: NEXORA MARKETPLACE UPGRADES (SQLite) ====================
  const userCols015 = new Set((sqlite.pragma('table_info(users)') as Array<{ name: string }>).map((c) => c.name));
  if (!userCols015.has('premium_status')) sqlite.exec("ALTER TABLE users ADD COLUMN premium_status TEXT NOT NULL DEFAULT 'none'");
  if (!userCols015.has('premium_plan_id')) sqlite.exec('ALTER TABLE users ADD COLUMN premium_plan_id INTEGER');
  if (!userCols015.has('premium_plan_name')) sqlite.exec("ALTER TABLE users ADD COLUMN premium_plan_name TEXT DEFAULT ''");
  if (!userCols015.has('premium_expires_at')) sqlite.exec("ALTER TABLE users ADD COLUMN premium_expires_at TEXT DEFAULT ''");

  const storeCols015 = new Set((sqlite.pragma('table_info(stores)') as Array<{ name: string }>).map((c) => c.name));
  if (!storeCols015.has('seller_rank')) sqlite.exec("ALTER TABLE stores ADD COLUMN seller_rank TEXT NOT NULL DEFAULT 'Bronze Seller'");
  if (!storeCols015.has('rank_updated_at')) sqlite.exec("ALTER TABLE stores ADD COLUMN rank_updated_at TEXT DEFAULT ''");

  const notifCols015 = new Set((sqlite.pragma('table_info(notifications)') as Array<{ name: string }>).map((c) => c.name));
  if (!notifCols015.has('metadata_json')) sqlite.exec("ALTER TABLE notifications ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}'");

  const stCols015 = new Set((sqlite.pragma('table_info(support_tickets)') as Array<{ name: string }>).map((c) => c.name));
  if (!stCols015.has('ticket_code')) sqlite.exec("ALTER TABLE support_tickets ADD COLUMN ticket_code TEXT DEFAULT ''");
  if (!stCols015.has('account_type')) sqlite.exec("ALTER TABLE support_tickets ADD COLUMN account_type TEXT NOT NULL DEFAULT 'customer'");
  if (!stCols015.has('attachment_url')) sqlite.exec("ALTER TABLE support_tickets ADD COLUMN attachment_url TEXT DEFAULT ''");

  const stSqlRow = sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'support_tickets'").get() as { sql?: string } | undefined;
  if (stSqlRow?.sql && !stSqlRow.sql.includes("'waiting_customer'")) {
    const freshStCols = new Set((sqlite.pragma('table_info(support_tickets)') as Array<{ name: string }>).map((c) => c.name));
    const stColOr = (name: string, fallback: string) => (freshStCols.has(name) ? name : fallback);
    sqlite.pragma('foreign_keys = OFF');
    const migrateSupportTickets = sqlite.transaction(() => {
      sqlite.exec(`
        CREATE TABLE support_tickets_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ticket_code TEXT DEFAULT '',
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          account_type TEXT NOT NULL DEFAULT 'customer',
          customer_name TEXT NOT NULL,
          customer_email TEXT DEFAULT '',
          customer_phone TEXT DEFAULT '',
          category TEXT NOT NULL DEFAULT 'General Inquiry',
          subject TEXT NOT NULL,
          message TEXT NOT NULL,
          attachment_url TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'in_progress', 'waiting_customer', 'resolved', 'closed')),
          admin_reply TEXT DEFAULT '',
          replied_by TEXT DEFAULT '',
          conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE SET NULL,
          assigned_admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          assigned_admin_name TEXT DEFAULT '',
          ai_paused INTEGER NOT NULL DEFAULT 0,
          internal_note TEXT DEFAULT '',
          context_summary TEXT DEFAULT '',
          resolution_rating INTEGER DEFAULT NULL,
          resolution_comment TEXT DEFAULT '',
          priority TEXT NOT NULL DEFAULT 'normal',
          assigned_agent_id INTEGER REFERENCES support_agents(id) ON DELETE SET NULL,
          source_channel TEXT NOT NULL DEFAULT 'web',
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO support_tickets_migrated (
          id, ticket_code, user_id, account_type, customer_name, customer_email, customer_phone,
          category, subject, message, attachment_url, status, admin_reply, replied_by,
          conversation_id, assigned_admin_id, assigned_admin_name, ai_paused, internal_note,
          context_summary, resolution_rating, resolution_comment, priority, assigned_agent_id,
          source_channel, updated_at, created_at
        )
        SELECT
          id, ${stColOr('ticket_code', "''")}, user_id, ${stColOr('account_type', "'customer'")}, customer_name, customer_email, customer_phone,
          category, subject, message, ${stColOr('attachment_url', "''")}, status, admin_reply, replied_by,
          ${stColOr('conversation_id', 'NULL')}, ${stColOr('assigned_admin_id', 'NULL')}, ${stColOr('assigned_admin_name', "''")}, ${stColOr('ai_paused', '0')}, ${stColOr('internal_note', "''")},
          ${stColOr('context_summary', "''")}, ${stColOr('resolution_rating', 'NULL')}, ${stColOr('resolution_comment', "''")}, ${stColOr('priority', "'normal'")}, ${stColOr('assigned_agent_id', 'NULL')},
          ${stColOr('source_channel', "'web'")}, updated_at, created_at
        FROM support_tickets;
        DROP TABLE support_tickets;
        ALTER TABLE support_tickets_migrated RENAME TO support_tickets;
        CREATE INDEX IF NOT EXISTS idx_support_conv ON support_tickets(conversation_id);
      `);
    });
    migrateSupportTickets();
    sqlite.pragma('foreign_keys = ON');
  }

  const aiConvSqlRow = sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ai_conversations'").get() as { sql?: string } | undefined;
  if (aiConvSqlRow?.sql && !aiConvSqlRow.sql.includes("'seller'")) {
    const freshAcCols = new Set((sqlite.pragma('table_info(ai_conversations)') as Array<{ name: string }>).map((c) => c.name));
    const acColOr = (name: string, fallback: string) => (freshAcCols.has(name) ? name : fallback);
    sqlite.pragma('foreign_keys = OFF');
    const migrateAiConv = sqlite.transaction(() => {
      sqlite.exec(`
        CREATE TABLE ai_conversations_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          guest_session_id TEXT DEFAULT '',
          language TEXT NOT NULL DEFAULT 'en' CHECK(language IN ('en', 'bn')),
          mode TEXT NOT NULL DEFAULT 'customer' CHECK(mode IN ('customer', 'seller', 'admin')),
          title TEXT DEFAULT '',
          escalated_ticket_id INTEGER REFERENCES support_tickets(id) ON DELETE SET NULL,
          language_selected INTEGER NOT NULL DEFAULT 0,
          ai_paused INTEGER NOT NULL DEFAULT 0,
          issue_category TEXT DEFAULT '',
          urgency TEXT DEFAULT 'low',
          assigned_agent_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          unanswered_flag INTEGER NOT NULL DEFAULT 0,
          escalation_priority TEXT NOT NULL DEFAULT 'normal',
          escalation_reason TEXT DEFAULT '',
          resolved_by_ai INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'active',
          detected_lang_style TEXT NOT NULL DEFAULT 'en',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO ai_conversations_migrated (
          id, user_id, guest_session_id, language, mode, title, escalated_ticket_id,
          language_selected, ai_paused, issue_category, urgency, assigned_agent_id,
          unanswered_flag, escalation_priority, escalation_reason, resolved_by_ai, status, detected_lang_style,
          created_at, updated_at
        )
        SELECT
          id, user_id, guest_session_id, language, mode, title, escalated_ticket_id,
          ${acColOr('language_selected', '0')}, ${acColOr('ai_paused', '0')}, ${acColOr('issue_category', "''")}, ${acColOr('urgency', "'low'")}, ${acColOr('assigned_agent_id', 'NULL')},
          ${acColOr('unanswered_flag', '0')}, ${acColOr('escalation_priority', "'normal'")}, ${acColOr('escalation_reason', "''")}, ${acColOr('resolved_by_ai', '0')}, ${acColOr('status', "'active'")}, ${acColOr('detected_lang_style', "'en'")},
          created_at, updated_at
        FROM ai_conversations;
        DROP TABLE ai_conversations;
        ALTER TABLE ai_conversations_migrated RENAME TO ai_conversations;
        CREATE INDEX IF NOT EXISTS idx_ai_conv_guest_mode ON ai_conversations(guest_session_id, mode, updated_at);
        CREATE INDEX IF NOT EXISTS idx_ai_conv_user_mode ON ai_conversations(user_id, mode, updated_at);
      `);
    });
    migrateAiConv();
    sqlite.pragma('foreign_keys = ON');
  }

  const aiMsgSqlRow = sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ai_messages'").get() as { sql?: string } | undefined;
  if (aiMsgSqlRow?.sql && !aiMsgSqlRow.sql.includes("'seller'")) {
    const freshAmCols = new Set((sqlite.pragma('table_info(ai_messages)') as Array<{ name: string }>).map((c) => c.name));
    const amColOr = (name: string, fallback: string) => (freshAmCols.has(name) ? name : fallback);
    sqlite.pragma('foreign_keys = OFF');
    const migrateAiMsg = sqlite.transaction(() => {
      sqlite.exec(`
        CREATE TABLE ai_messages_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
          sender_role TEXT NOT NULL CHECK(sender_role IN ('customer', 'seller', 'ai', 'admin')),
          content TEXT NOT NULL,
          intent TEXT DEFAULT '',
          model_used TEXT DEFAULT '',
          metadata_json TEXT DEFAULT '{}',
          feedback TEXT DEFAULT NULL,
          input_mode TEXT NOT NULL DEFAULT 'text',
          intent_secondary TEXT DEFAULT '',
          urgency TEXT DEFAULT 'low',
          latency_ms INTEGER NOT NULL DEFAULT 0,
          tokens_used INTEGER NOT NULL DEFAULT 0,
          is_unanswered INTEGER NOT NULL DEFAULT 0,
          prompt_injection_flagged INTEGER NOT NULL DEFAULT 0,
          confidence TEXT NOT NULL DEFAULT 'high',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO ai_messages_migrated (
          id, conversation_id, sender_role, content, intent, model_used, metadata_json, feedback,
          input_mode, intent_secondary, urgency, latency_ms, tokens_used,
          is_unanswered, prompt_injection_flagged, confidence, created_at
        )
        SELECT
          id, conversation_id, sender_role, content, intent, model_used, metadata_json, feedback,
          ${amColOr('input_mode', "'text'")}, ${amColOr('intent_secondary', "''")}, ${amColOr('urgency', "'low'")}, ${amColOr('latency_ms', '0')}, ${amColOr('tokens_used', '0')},
          ${amColOr('is_unanswered', '0')}, ${amColOr('prompt_injection_flagged', '0')}, ${amColOr('confidence', "'high'")}, created_at
        FROM ai_messages;
        DROP TABLE ai_messages;
        ALTER TABLE ai_messages_migrated RENAME TO ai_messages;
        CREATE INDEX IF NOT EXISTS idx_ai_msg_conv ON ai_messages(conversation_id, created_at);
      `);
    });
    migrateAiMsg();
    sqlite.pragma('foreign_keys = ON');
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS support_ticket_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
      sender_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL CHECK(sender_role IN ('customer', 'seller', 'admin', 'system')),
      message TEXT NOT NULL,
      attachment_url TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ticket_msgs_ticket ON support_ticket_messages(ticket_id, id);

    CREATE TABLE IF NOT EXISTS premium_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      target_role TEXT NOT NULL CHECK(target_role IN ('customer', 'seller')),
      name TEXT NOT NULL,
      price_bdt INTEGER NOT NULL CHECK(price_bdt >= 0),
      duration_days INTEGER NOT NULL DEFAULT 30,
      benefits_json TEXT NOT NULL DEFAULT '[]',
      badge_label TEXT DEFAULT 'PREMIUM',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS premium_payment_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_role TEXT NOT NULL CHECK(user_role IN ('customer', 'seller')),
      plan_id INTEGER NOT NULL REFERENCES premium_plans(id) ON DELETE RESTRICT,
      plan_name TEXT NOT NULL,
      amount_bdt INTEGER NOT NULL CHECK(amount_bdt > 0),
      payment_method TEXT NOT NULL CHECK(payment_method IN ('bkash', 'nagad', 'rocket')),
      sender_number TEXT NOT NULL,
      trx_id TEXT NOT NULL,
      trx_id_norm TEXT NOT NULL,
      screenshot_url TEXT DEFAULT '',
      note TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      rejection_reason TEXT DEFAULT '',
      reviewed_by TEXT DEFAULT '',
      reviewed_at TEXT DEFAULT '',
      expires_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_prem_req_user ON premium_payment_requests(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_prem_req_status ON premium_payment_requests(status, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_premium_trx_unique ON premium_payment_requests(payment_method, trx_id_norm) WHERE trx_id_norm <> '' AND status IN ('pending', 'approved');

    CREATE TABLE IF NOT EXISTS seller_rank_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      previous_rank TEXT NOT NULL,
      new_rank TEXT NOT NULL,
      completed_sales_amount INTEGER NOT NULL DEFAULT 0,
      successful_orders_count INTEGER NOT NULL DEFAULT 0,
      avg_rating REAL NOT NULL DEFAULT 0,
      cancellation_rate REAL NOT NULL DEFAULT 0,
      reason TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_rank_hist_store ON seller_rank_history(store_id, id);

    CREATE TABLE IF NOT EXISTS mystery_box_rewards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      reward_type TEXT NOT NULL DEFAULT 'mystery_box',
      trigger_type TEXT NOT NULL DEFAULT 'sales_milestone' CHECK(trigger_type IN ('sales_milestone', 'orders_milestone', 'rank_tier', 'manual_gift')),
      min_sales_bdt INTEGER NOT NULL DEFAULT 0,
      min_orders_count INTEGER NOT NULL DEFAULT 0,
      required_rank TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS seller_mystery_box_claims (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reward_id INTEGER NOT NULL REFERENCES mystery_box_rewards(id) ON DELETE CASCADE,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assignment_source TEXT NOT NULL DEFAULT 'milestone' CHECK(assignment_source IN ('milestone', 'admin_direct')),
      status TEXT NOT NULL DEFAULT 'claimed' CHECK(status IN ('eligible', 'claimed', 'approved', 'distributed', 'rejected')),
      admin_note TEXT DEFAULT '',
      delivery_details TEXT DEFAULT '',
      claimed_at TEXT DEFAULT '',
      approved_at TEXT DEFAULT '',
      distributed_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(reward_id, store_id)
    );
    CREATE INDEX IF NOT EXISTS idx_mystery_claims_store ON seller_mystery_box_claims(store_id, status);
  `);
  insertMig.run('015_nexora_marketplace_upgrades', 'Add premium memberships, support ticket threads, seller AI mode, seller 5-tier rank history, mystery box rewards, and notification metadata');
}

let schemaInitialized = false;
let lastDatabaseError: string | null = null;

export function sanitizeDatabaseErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Database connection failed');
  const pgCode = err && typeof err === 'object' ? String((err as { code?: unknown }).code || '') : '';
  const redacted = raw.replace(/postgres(?:ql)?:\/\/\S+/gi, '[DATABASE_URL]');
  if (pgCode === '28P01' || /password authentication failed/i.test(redacted)) {
    const hints: string[] = [];
    const { databaseUrl } = getAppConfig();
    if (databaseUrl) {
      try {
        const parsed = parsePostgresConnectionConfig(databaseUrl);
        if (parsed.hasLiteralPlaceholderPassword) {
          hints.push('The password still appears to be a placeholder (e.g. YOUR-PASSWORD).');
        } else if (parsed.hasBracketWrappedPassword) {
          hints.push('The password is wrapped in square brackets [ ] — remove the brackets.');
        }
        if (parsed.hasPasswordWhitespace) {
          hints.push('The password has leading or trailing whitespace — remove any extra space after the colon (:) or before @.');
        }
        if (parsed.isSupabasePooler && !parsed.user.includes('.')) {
          hints.push('Supabase pooler username must use format postgres.<project-ref>.');
        }
        if (parsed.hasEncodedPassword) {
          hints.push('Both URL-decoded and raw password values were tested and rejected by PostgreSQL.');
        }
      } catch {
        hints.push('DATABASE_URL could not be parsed cleanly.');
      }
    }
    const hintText = hints.length > 0 ? ` ${hints.join(' ')}` : '';
    return `PostgreSQL authentication failed (password rejected).${hintText} Reset or copy the exact password from Supabase Dashboard → Project Settings → Database and update DATABASE_URL.`;
  }
  if (/Tenant or user not found/i.test(redacted)) {
    return 'PostgreSQL pooler rejected tenant/user. For Supabase pooler URLs, use username format postgres.<project-ref>.';
  }
  if (pgCode === 'ENOTFOUND' || pgCode === 'EAI_AGAIN' || /ENOTFOUND|EAI_AGAIN/i.test(redacted)) {
    return 'PostgreSQL host could not be resolved. Please verify the DATABASE_URL hostname.';
  }
  if (/ECONNREFUSED|ETIMEDOUT|Connection terminated unexpectedly/i.test(redacted)) {
    return 'PostgreSQL server is unreachable or timed out. Verify the database is active and reachable.';
  }
  return redacted;
}

export function isSchemaReady(): boolean {
  return schemaInitialized;
}

export function getLastDatabaseError(): string | null {
  return lastDatabaseError;
}

export async function checkDatabaseHealth(): Promise<{
  ok: boolean;
  dialect: 'postgres' | 'sqlite' | 'unconfigured';
  latencyMs: number;
  migrationVersion: string;
  error?: string;
}> {
  const dialect = getDatabaseDialect();
  if (dialect === 'unconfigured') {
    return {
      ok: false,
      dialect,
      latencyMs: 0,
      migrationVersion: 'none',
      error: 'DATABASE_URL is required in production/serverless mode.',
    };
  }
  if (!schemaInitialized && lastDatabaseError) {
    return {
      ok: false,
      dialect,
      latencyMs: 0,
      migrationVersion: 'uninitialized',
      error: lastDatabaseError,
    };
  }
  const start = Date.now();
  try {
    await db.get('SELECT 1 as ping');
    const latest = await db.get<{ version: string }>('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1').catch(() => undefined);
    return {
      ok: true,
      dialect,
      latencyMs: Date.now() - start,
      migrationVersion: latest?.version || 'untracked',
    };
  } catch (err) {
    return {
      ok: false,
      dialect,
      latencyMs: Date.now() - start,
      migrationVersion: 'unknown',
      error: sanitizeDatabaseErrorMessage(err),
    };
  }
}

async function seedUpgradeDefaults(): Promise<void> {
  try {
    const planCountRow = await db.get<{ c: number }>('SELECT COUNT(*) as c FROM premium_plans');
    if (Number(planCountRow?.c || 0) === 0) {
      const defaultPlans = [
        {
          code: 'cust-plus-monthly',
          target_role: 'customer',
          name: 'NEXORA Plus (Monthly)',
          price_bdt: 199,
          duration_days: 30,
          benefits: [
            'Free delivery voucher on 3 orders/month',
            'Priority 24/7 customer support & AI fast-track',
            'Early access to Flash Sales & Eid campaigns',
            '2x Loyalty Points on verified orders',
          ],
          badge_label: 'NEXORA PLUS',
          sort_order: 1,
        },
        {
          code: 'cust-vip-annual',
          target_role: 'customer',
          name: 'NEXORA VIP Shield (Annual)',
          price_bdt: 1499,
          duration_days: 365,
          benefits: [
            'Unlimited priority support & instant ticket routing',
            'Exclusive VIP coupon drops every month',
            'Extended 14-day hassle-free return support',
            '3x Loyalty Points + VIP Profile Badge',
          ],
          badge_label: 'VIP MEMBER',
          sort_order: 2,
        },
        {
          code: 'seller-growth-monthly',
          target_role: 'seller',
          name: 'Seller Pro Growth (Monthly)',
          price_bdt: 499,
          duration_days: 30,
          benefits: [
            'Verified Premium Seller Badge on Storefront & Products',
            'Priority catalog approval & featured category boost',
            'Dedicated Seller AI Support Assistant & Sales Insights',
            'Priority payout review queue',
          ],
          badge_label: 'PRO SELLER',
          sort_order: 1,
        },
        {
          code: 'seller-enterprise-annual',
          target_role: 'seller',
          name: 'Seller Elite Flagship (Annual)',
          price_bdt: 4499,
          duration_days: 365,
          benefits: [
            'Top search & homepage spotlight eligibility',
            'Reduced promotional campaign fee priority',
            'Priority Seller Support & Mystery Box Bonus Eligibility',
            'Elite Flagship Storefront Badge for 365 days',
          ],
          badge_label: 'ELITE SELLER',
          sort_order: 2,
        },
      ];
      for (const p of defaultPlans) {
        await db.run(
          `INSERT INTO premium_plans (code, target_role, name, price_bdt, duration_days, benefits_json, badge_label, is_active, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT(code) DO NOTHING`,
          p.code,
          p.target_role,
          p.name,
          p.price_bdt,
          p.duration_days,
          JSON.stringify(p.benefits),
          p.badge_label,
          p.sort_order
        );
      }
    }

    const boxCountRow = await db.get<{ c: number }>('SELECT COUNT(*) as c FROM mystery_box_rewards');
    if (Number(boxCountRow?.c || 0) === 0) {
      const defaultBoxes = [
        {
          title: 'Rising Star Seller Welcome Kit',
          description: 'Unlocked upon completing 10 verified delivered orders with zero fraud flags. Includes NEXORA Official Packaging Kit & Store Spotlight Voucher.',
          reward_type: 'mystery_box',
          trigger_type: 'orders_milestone',
          min_sales_bdt: 0,
          min_orders_count: 10,
          required_rank: '',
        },
        {
          title: 'Silver Tier Milestone Mystery Box',
          description: 'Celebrate reaching Silver Seller status or ৳50,000 in verified delivered sales with exclusive NEXORA Seller Merchandise & Fee Credit.',
          reward_type: 'mystery_box',
          trigger_type: 'sales_milestone',
          min_sales_bdt: 50000,
          min_orders_count: 0,
          required_rank: 'Silver Seller',
        },
        {
          title: 'Gold Seller Champions Box',
          description: 'Premium courier kit, homepage banner credit & surprise tech/lifestyle gift for Gold Sellers.',
          reward_type: 'mystery_box',
          trigger_type: 'rank_tier',
          min_sales_bdt: 150000,
          min_orders_count: 50,
          required_rank: 'Gold Seller',
        },
        {
          title: 'Diamond Elite Trophy & Surprise Box',
          description: 'NEXORA Diamond Seller crystal plaque, zero-fee promo week, and curated executive mystery box.',
          reward_type: 'mystery_box',
          trigger_type: 'rank_tier',
          min_sales_bdt: 500000,
          min_orders_count: 150,
          required_rank: 'Diamond Seller',
        },
      ];
      for (const b of defaultBoxes) {
        await db.run(
          `INSERT INTO mystery_box_rewards (title, description, image_url, reward_type, trigger_type, min_sales_bdt, min_orders_count, required_rank, is_active, created_by)
           VALUES (?, ?, '', ?, ?, ?, ?, ?, 1, 'System')`,
          b.title,
          b.description,
          b.reward_type,
          b.trigger_type,
          b.min_sales_bdt,
          b.min_orders_count,
          b.required_rank
        );
      }
    }
  } catch (err) {
    console.warn('[NEXORA DB] Non-fatal warning seeding upgrade defaults:', err instanceof Error ? err.message : err);
  }
}

export async function initSchema(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      if (hasDatabaseUrl()) {
        await initPostgresSchema();
      } else {
        await initSqliteSchema();
      }
      await seedUpgradeDefaults();
      schemaInitialized = true;
      lastDatabaseError = null;
    })().catch((err) => {
      schemaInitialized = false;
      lastDatabaseError = sanitizeDatabaseErrorMessage(err);
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

export function resetSchemaInitializationForTest(): void {
  schemaPromise = null;
  schemaInitialized = false;
  lastDatabaseError = null;
}

export async function closeDatabaseConnectionsForTest(): Promise<void> {
  schemaPromise = null;
  schemaInitialized = false;
  lastDatabaseError = null;
  if (sqliteInstance) {
    try {
      sqliteInstance.close();
    } catch {
      // ignore close errors in test teardown
    }
    sqliteInstance = null;
  }
  if (pgPool) {
    try {
      await pgPool.end();
    } catch {
      // ignore pool shutdown errors
    }
    pgPool = null;
  }
}

export function createRandomAdminSecretFallback(): string {
  return crypto.randomBytes(32).toString('hex');
}

export const BACKUP_TABLES = [
  'users',
  'profiles',
  'stores',
  'categories',
  'products',
  'banners',
  'coupons',
  'delivery_zones',
  'payment_methods',
  'faqs',
  'campaigns',
  'site_settings',
  'addresses',
  'wishlists',
  'orders',
  'order_items',
  'coupon_redemptions',
  'payment_submissions',
  'payment_transactions',
  'payment_audit_logs',
  'payouts',
  'seller_wallets',
  'seller_ledger',
  'reviews',
  'return_requests',
  'support_tickets',
  'loyalty_transactions',
  'referrals',
  'fraud_alerts',
  'notifications',
  'activity_logs',
  'settings_history',
  'courier_shipments',
  'courier_webhook_logs',
  'ai_knowledge_base',
  'ai_conversations',
  'ai_messages',
  'ai_order_requests',
  'ai_admin_logs',
  'ai_usage_logs',
  'support_agents',
  'ai_feedback',
  'customer_ai_preferences',
  'facebook_manual_posts',
  'support_ticket_messages',
  'premium_plans',
  'premium_payment_requests',
  'seller_rank_history',
  'mystery_box_rewards',
  'seller_mystery_box_claims',
] as const;

export interface DatabaseBackupSnapshot {
  format: 'nexora-backup-v1';
  exportedAt: string;
  dialect: 'postgres' | 'sqlite' | 'unconfigured';
  tables: Record<string, Array<Record<string, unknown>>>;
}

export async function exportDatabaseBackupSnapshot(): Promise<DatabaseBackupSnapshot> {
  const tables: Record<string, Array<Record<string, unknown>>> = {};
  for (const table of BACKUP_TABLES) {
    const rows = (await db.all(`SELECT * FROM ${table}`)) as Array<Record<string, unknown>>;
    if (table === 'users') {
      tables[table] = rows.map((r) => ({ ...r, password_hash: '[REDACTED]' }));
    } else if (table === 'site_settings') {
      tables[table] = rows.filter((r) => r.key !== '__internal_session_secret');
    } else {
      tables[table] = rows;
    }
  }
  return {
    format: 'nexora-backup-v1',
    exportedAt: new Date().toISOString(),
    dialect: db.dialect,
    tables,
  };
}

export async function restoreDatabaseBackupSnapshot(snapshot: unknown): Promise<{ restoredTables: number; restoredRows: number }> {
  if (!snapshot || typeof snapshot !== 'object') {
    throw new Error('Invalid backup payload.');
  }
  const parsed = snapshot as Partial<DatabaseBackupSnapshot>;
  if (parsed.format !== 'nexora-backup-v1' || !parsed.tables || typeof parsed.tables !== 'object') {
    throw new Error('Unsupported backup format. Expected nexora-backup-v1.');
  }

  let restoredTables = 0;
  let restoredRows = 0;

  // Preserve existing user password hashes & internal session secret when redacted
  const existingUsers = (await db.all('SELECT id, email, password_hash FROM users')) as Array<{
    id: number;
    email: string;
    password_hash: string;
  }>;
  const hashById = new Map(existingUsers.map((u) => [Number(u.id), u.password_hash]));
  const hashByEmail = new Map(existingUsers.map((u) => [u.email.toLowerCase(), u.password_hash]));
  const existingSecretRow = await db.get<{ value: string }>(
    "SELECT value FROM site_settings WHERE key = '__internal_session_secret'"
  );

  const sqlite = !hasDatabaseUrl() ? await getSqliteDb() : null;
  if (sqlite) sqlite.pragma('foreign_keys = OFF');

  try {
    await db.transaction(async (tx) => {
      // Clear tables in reverse dependency order
      for (const table of [...BACKUP_TABLES].reverse()) {
        if (Array.isArray(parsed.tables![table])) {
          await tx.run(`DELETE FROM ${table}`);
        }
      }

      for (const table of BACKUP_TABLES) {
        const rows = parsed.tables![table];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        restoredTables++;

        for (const rawRow of rows) {
          if (!rawRow || typeof rawRow !== 'object') continue;
          const row = { ...(rawRow as Record<string, unknown>) };
          if (table === 'users') {
            const curHash = String(row.password_hash || '');
            if (!curHash || curHash === '[REDACTED]') {
              const recovered =
                hashById.get(Number(row.id)) ||
                hashByEmail.get(String(row.email || '').toLowerCase());
              if (recovered) {
                row.password_hash = recovered;
              } else {
                const randSalt = crypto.randomBytes(16).toString('hex');
                const randPass = crypto.randomBytes(32).toString('hex');
                row.password_hash = `${randSalt}:${crypto.scryptSync(randPass, randSalt, 64).toString('hex')}`;
              }
            }
          }
          if (table === 'site_settings' && row.key === '__internal_session_secret') {
            continue;
          }

          const cols = Object.keys(row).filter((k) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k));
          if (cols.length === 0) continue;
          const placeholders = cols.map(() => '?').join(', ');
          const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`;
          await tx.run(sql, ...cols.map((c) => row[c] === undefined ? null : row[c]));
          restoredRows++;
        }

        if (TABLES_WITH_ID.has(table) && hasDatabaseUrl()) {
          await tx.run(
            `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 1), (SELECT COUNT(*) > 0 FROM ${table}))`
          );
        }
      }

      if (existingSecretRow?.value) {
        await tx.run(
          "INSERT INTO site_settings (key, value) VALUES ('__internal_session_secret', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          existingSecretRow.value
        );
      }
    });
  } finally {
    if (sqlite) sqlite.pragma('foreign_keys = ON');
  }

  return { restoredTables, restoredRows };
}
