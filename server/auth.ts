import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';
import { getConfiguredSessionSecret } from './env.ts';

const INTERNAL_SESSION_SECRET_KEY = '__internal_session_secret';
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
let cachedDbSessionSecret: string | null = null;
let sessionSecretPromise: Promise<string> | null = null;

export const SESSION_COOKIE_NAME = 'nexora_session';
export const GUEST_COOKIE_NAME = 'nexora_guest';

export async function getSessionSecret(): Promise<string> {
  const envSecret = getConfiguredSessionSecret();
  if (envSecret) return envSecret;
  if (cachedDbSessionSecret) return cachedDbSessionSecret;

  if (!sessionSecretPromise) {
    sessionSecretPromise = (async () => {
      try {
        const existing = await db.get<{ value: string }>(
          'SELECT value FROM site_settings WHERE key = ?',
          INTERNAL_SESSION_SECRET_KEY
        );
        if (existing?.value && existing.value.trim().length >= 32) {
          cachedDbSessionSecret = existing.value.trim();
          return cachedDbSessionSecret;
        }
        const generated = crypto.randomBytes(32).toString('hex');
        await db.run(
          'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING',
          INTERNAL_SESSION_SECRET_KEY,
          generated
        );
        const persisted = await db.get<{ value: string }>(
          'SELECT value FROM site_settings WHERE key = ?',
          INTERNAL_SESSION_SECRET_KEY
        );
        cachedDbSessionSecret = persisted?.value?.trim() || generated;
        return cachedDbSessionSecret;
      } catch {
        return EPHEMERAL_FALLBACK_SECRET;
      } finally {
        sessionSecretPromise = null;
      }
    })();
  }
  return sessionSecretPromise;
}

export const ADMIN_PERMISSION_KEYS = [
  'orders',
  'products',
  'categories',
  'sellers',
  'customers',
  'payouts',
  'commissions',
  'delivery',
  'coupons',
  'reviews',
  'payments',
  'fraud',
  'reports',
  'audit',
  'content',
  'settings',
  'admins',
  'support',
  'ai_pro',
] as const;

export type AdminPermissionKey = (typeof ADMIN_PERMISSION_KEYS)[number];

export const ADMIN_ROLE_PRESETS: Record<string, string[]> = {
  'Super Admin': ['*'],
  'Operations Admin': ['orders', 'products', 'categories', 'sellers', 'customers', 'delivery', 'reviews', 'support', 'fraud', 'ai_pro'],
  'Finance Admin': ['orders', 'payouts', 'commissions', 'payments', 'reports', 'coupons'],
  'Moderator': ['products', 'reviews', 'sellers', 'customers', 'fraud', 'support', 'ai_pro'],
  'Content Admin': ['content', 'categories', 'coupons'],
};

export function parseAdminPermissions(raw: unknown, adminLabel?: string): string[] {
  if (Array.isArray(raw)) {
    const clean = raw.map((x) => String(x || '').trim()).filter(Boolean);
    if (clean.length > 0) return clean;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((x) => String(x || '').trim()).filter(Boolean);
      }
    } catch {
      // fallback to preset
    }
  }
  if (adminLabel && ADMIN_ROLE_PRESETS[adminLabel]) {
    return [...ADMIN_ROLE_PRESETS[adminLabel]];
  }
  return ['*'];
}

export function hasAdminPermission(user: AuthUser | null | undefined, perm: AdminPermissionKey): boolean {
  if (!user || user.role !== 'admin') return false;
  if (user.admin_label === 'Super Admin') return true;
  const perms = user.admin_permissions || ['*'];
  return perms.includes('*') || perms.includes(perm);
}

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  username?: string;
  phone: string;
  role: 'customer' | 'seller' | 'admin';
  division: string;
  district: string;
  gender?: string;
  date_of_birth?: string;
  address?: string;
  avatar_url?: string;
  updated_at?: string;
  storeId?: number | null;
  storeStatus?: 'active' | 'pending' | 'suspended' | null;
  admin_label?: string;
  admin_permissions?: string[];
  loyalty_points?: number;
  referral_code?: string;
  premium_status?: string;
  premium_plan_id?: number | null;
  premium_plan_name?: string;
  premium_expires_at?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser | null;
      authViaCookie?: boolean;
    }
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function scryptAsync(password: string, salt: string, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export async function hashPasswordAsync(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex || !/^[0-9a-f]+$/i.test(keyHex)) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (keyBuf.length !== 64) return false;
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export async function verifyPasswordAsync(password: string, storedHash: string): Promise<boolean> {
  if (!password || !storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex || !/^[0-9a-f]+$/i.test(keyHex)) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (keyBuf.length !== 64) return false;
  const derivedBuf = await scryptAsync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

interface TokenPayload {
  uid: number;
  role: 'customer' | 'seller' | 'admin';
  tv?: number;
  exp: number;
}

export async function signToken(
  userId: number,
  role: 'customer' | 'seller' | 'admin',
  expiresInHours = 168,
  tokenVersion = 1
): Promise<string> {
  const secret = await getSessionSecret();
  const safeHours = Math.min(168, Math.max(1, Number(expiresInHours) || 168));
  const payload: TokenPayload = {
    uid: userId,
    role,
    tv: Math.max(1, Number(tokenVersion) || 1),
    exp: Date.now() + safeHours * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export async function verifyToken(token: string): Promise<TokenPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const secret = await getSessionSecret();
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.uid || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const protoHeader = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || protoHeader === 'https';
}

function appendSetCookie(res: Response, cookieStr: string): void {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) {
    res.setHeader('Set-Cookie', cookieStr);
  } else if (Array.isArray(prev)) {
    res.setHeader('Set-Cookie', [...prev.map(String), cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(prev), cookieStr]);
  }
}

export function setSessionCookie(
  req: Request,
  res: Response,
  token: string,
  expiresInHours = 168,
  options?: { isSessionCookie?: boolean }
): void {
  const safeHours = Math.min(168, Math.max(1, Number(expiresInHours) || 168));
  const maxAge = Math.floor(safeHours * 3600);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
  ];
  if (!options?.isSessionCookie) {
    parts.push(`Max-Age=${maxAge}`);
  }
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  appendSetCookie(res, parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  appendSetCookie(res, parts.join('; '));
}

export function setGuestCookie(req: Request, res: Response, guestSessionId: string): void {
  const maxAge = 30 * 24 * 3600;
  const parts = [
    `${GUEST_COOKIE_NAME}=${encodeURIComponent(guestSessionId)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${maxAge}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  appendSetCookie(res, parts.join('; '));
}

export async function loadUserById(userId: number, expectedTokenVersion?: number): Promise<AuthUser | null> {
  const row = await db.get<
    Omit<AuthUser, 'storeId' | 'admin_permissions'> & {
      token_version?: number;
      admin_permissions?: string;
      is_suspended?: number;
    }
  >(
    `SELECT u.id,
            COALESCE(NULLIF(pr.full_name, ''), u.name) as name,
            COALESCE(NULLIF(pr.email, ''), u.email) as email,
            COALESCE(u.username, '') as username,
            COALESCE(NULLIF(pr.phone, ''), u.phone) as phone,
            u.role,
            u.division,
            u.district,
            COALESCE(pr.gender, '') as gender,
            COALESCE(pr.date_of_birth, '') as date_of_birth,
            COALESCE(pr.address, '') as address,
            COALESCE(pr.avatar_url, '') as avatar_url,
            COALESCE(pr.updated_at, u.created_at) as updated_at,
            u.token_version,
            u.admin_label,
            u.admin_permissions,
            u.loyalty_points,
            u.referral_code,
            u.is_suspended,
            u.premium_status,
            u.premium_plan_id,
            u.premium_plan_name,
            u.premium_expires_at
     FROM users u
     LEFT JOIN profiles pr ON pr.user_id = u.id
     WHERE u.id = ?`,
    userId
  );
  if (!row) return null;
  if (Number(row.is_suspended || 0) === 1) {
    return null;
  }
  if (
    expectedTokenVersion !== undefined &&
    Number(row.token_version ?? 1) !== Number(expectedTokenVersion || 1)
  ) {
    return null;
  }
  const { token_version: _tv, admin_permissions: rawPerms, is_suspended: _susp, ...userFields } = row;
  let storeId: number | null = null;
  let storeStatus: 'active' | 'pending' | 'suspended' | null = null;
  if (userFields.role === 'seller') {
    const store = await db.get<{ id: number; status: 'active' | 'pending' | 'suspended' }>('SELECT id, status FROM stores WHERE owner_user_id = ?', userFields.id);
    storeId = store?.id ?? null;
    storeStatus = store?.status ?? null;
  }
  let adminPermissions =
    userFields.role === 'admin' ? parseAdminPermissions(rawPerms, userFields.admin_label) : undefined;
  let adminLabel = userFields.admin_label;
  if (userFields.role === 'admin') {
    const roleRow = await db.get<{ is_active?: number; role_name?: string; permissions_json?: string }>(
      'SELECT is_active, role_name, permissions_json FROM admin_roles WHERE user_id = ? LIMIT 1',
      userFields.id
    );
    if (roleRow && Number(roleRow.is_active ?? 1) === 0) {
      return null;
    }
    if (roleRow) {
      adminLabel = roleRow.role_name?.trim() || adminLabel;
      adminPermissions = parseAdminPermissions(roleRow.permissions_json || rawPerms, adminLabel);
    }
  }
  let premiumStatus = String(userFields.premium_status || 'none');
  const premiumExpiresAt = String(userFields.premium_expires_at || '');
  if (premiumStatus === 'active' && premiumExpiresAt && new Date(premiumExpiresAt).getTime() < Date.now()) {
    premiumStatus = 'expired';
    await db.run("UPDATE users SET premium_status = 'expired' WHERE id = ?", userFields.id).catch(() => {});
  }
  return {
    ...userFields,
    admin_label: adminLabel,
    username: userFields.username || '',
    gender: userFields.gender || '',
    date_of_birth: userFields.date_of_birth || '',
    address: userFields.address || '',
    avatar_url: userFields.avatar_url || '',
    updated_at: userFields.updated_at || '',
    loyalty_points: Number(userFields.loyalty_points || 0),
    referral_code: userFields.referral_code || '',
    premium_status: premiumStatus,
    premium_plan_id: userFields.premium_plan_id ? Number(userFields.premium_plan_id) : null,
    premium_plan_name: userFields.premium_plan_name || '',
    premium_expires_at: premiumExpiresAt,
    admin_permissions: adminPermissions,
    storeId,
    storeStatus,
  };
}

function isSameOriginOrXhr(req: Request): boolean {
  if (String(req.headers['x-requested-with'] || '').toLowerCase() === 'xmlhttprequest') {
    return true;
  }
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (origin && host) {
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }
  return false;
}

export async function attachUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    let token = '';
    let viaCookie = false;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else {
      const cookies = parseCookies(req.headers.cookie);
      if (cookies[SESSION_COOKIE_NAME]) {
        token = cookies[SESSION_COOKIE_NAME];
        viaCookie = true;
      }
    }

    if (token) {
      const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
      if (viaCookie && isMutating && !isSameOriginOrXhr(req)) {
        res.status(403).json({ error: 'Cross-site request rejected.' });
        return;
      }
      const payload = await verifyToken(token);
      if (payload) {
        req.user = await loadUserById(payload.uid, payload.tv ?? 1);
        req.authViaCookie = viaCookie;
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: 'Admin privileges required' });
    return;
  }
  next();
}

export function requireAdminPermission(permission: AdminPermissionKey) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || req.user.role !== 'admin') {
      res.status(403).json({ error: 'Admin privileges required' });
      return;
    }
    if (!hasAdminPermission(req.user, permission)) {
      res.status(403).json({ error: `Missing required admin permission: ${permission}` });
      return;
    }
    next();
  };
}

export function requireSeller(req: Request, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'seller' || !req.user.storeId) {
    res.status(403).json({ error: 'Verified seller store account required' });
    return;
  }
  next();
}

export function isSafeAssetOrHttpUrl(url: string): boolean {
  if (!url) return true;
  if (
    url === '/favicon.ico' ||
    url.startsWith('/uploads/') ||
    url.startsWith('/src/assets/') ||
    url.startsWith('/assets/') ||
    url.startsWith('illustration:')
  ) {
    return true;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function logActivity(
  actorId: number | null,
  actorName: string,
  actorRole: string,
  action: string,
  targetType: string,
  targetId = '',
  details = ''
): Promise<void> {
  try {
    await db.run(
      'INSERT INTO activity_logs (actor_id, actor_name, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)',
      actorId,
      actorName,
      actorRole,
      action,
      targetType,
      targetId,
      details
    );
  } catch {
    // non-fatal audit log failure
  }
}
