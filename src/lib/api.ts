import type { User } from '../types.ts';
import { networkMonitor } from './networkMonitor.ts';
import { realtimeClient } from './realtime.ts';

let authToken: string | null = null;

// Ephemeral in-memory guest session ID (no localStorage token leakage)
const guestSessionId =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `guest-${crypto.randomUUID()}`
    : `guest-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function setAuthToken(token: string | null): void {
  authToken = token;
  realtimeClient.updateAuth(token);
}

export function getAuthToken(): string | null {
  return authToken;
}

export function getGuestSessionId(): string {
  return guestSessionId;
}

export interface ApiFetchOptions extends RequestInit {
  cacheMode?: RequestCache;
  timeoutMs?: number;
}

const PUBLIC_CACHEABLE_PREFIXES = ['/api/bootstrap', '/api/products', '/api/categories'];
const PUBLIC_CACHE_TTL_MS = 15_000;
const inflightGetMap = new Map<string, Promise<unknown>>();
const publicGetCache = new Map<string, { data: unknown; expiresAt: number }>();

export function invalidateApiCache(): void {
  publicGetCache.clear();
}

const BOOT_CACHE_KEY = 'nexora_boot_swr_v1';
const BOOT_CACHE_MAX_AGE_MS = 5 * 60_000;
const CAT_CACHE_KEY = 'nexora_categories_swr_v1';
const CAT_CACHE_MAX_AGE_MS = 15 * 60_000;

export interface CachedCategoriesPayload<T = unknown> {
  categories: T[];
  popularCategories?: T[];
}

export function readCachedCategories<T = unknown>(): CachedCategoriesPayload<T> | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(CAT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts?: number; data?: CachedCategoriesPayload<T> };
    if (!parsed || typeof parsed.ts !== 'number' || !parsed.data || !Array.isArray(parsed.data.categories)) return null;
    if (Date.now() - parsed.ts > CAT_CACHE_MAX_AGE_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export function writeCachedCategories<T = unknown>(data: CachedCategoriesPayload<T>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage || !data || !Array.isArray(data.categories)) return;
    const sanitized: CachedCategoriesPayload<T> = {
      categories: data.categories,
      ...(Array.isArray(data.popularCategories) ? { popularCategories: data.popularCategories } : {}),
    };
    window.localStorage.setItem(CAT_CACHE_KEY, JSON.stringify({ ts: Date.now(), data: sanitized }));
  } catch {
    // ignore storage quota errors
  }
}

export function invalidateCategoriesCache(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(CAT_CACHE_KEY);
    }
  } catch {
    // ignore
  }
}

export function readCachedBootstrap<T = unknown>(): T | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(BOOT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts?: number; data?: T };
    if (!parsed || typeof parsed.ts !== 'number' || !parsed.data) return null;
    if (Date.now() - parsed.ts > BOOT_CACHE_MAX_AGE_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export function writeCachedBootstrap(data: unknown): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage || !data || typeof data !== 'object') return;
    const d = data as Record<string, unknown>;
    const sanitized = {
      categories: Array.isArray(d.categories) ? d.categories : [],
      popularCategories: Array.isArray(d.popularCategories) ? d.popularCategories : undefined,
      banners: Array.isArray(d.banners) ? d.banners : [],
      stores: Array.isArray(d.stores) ? d.stores : [],
      deliveryZones: Array.isArray(d.deliveryZones) ? d.deliveryZones : [],
      paymentMethods: Array.isArray(d.paymentMethods) ? d.paymentMethods : [],
      faqs: Array.isArray(d.faqs) ? d.faqs : [],
      campaigns: Array.isArray(d.campaigns) ? d.campaigns : [],
      settings: d.settings || {},
      stats: d.stats || { total_products: 0, verified_count: 0, awaiting_count: 0 },
      recentReviews: Array.isArray(d.recentReviews) ? d.recentReviews : [],
      homeProducts: Array.isArray(d.homeProducts) ? d.homeProducts.slice(0, 32) : undefined,
    };
    window.localStorage.setItem(BOOT_CACHE_KEY, JSON.stringify({ ts: Date.now(), data: sanitized }));
    if (sanitized.categories.length > 0) {
      writeCachedCategories({
        categories: sanitized.categories,
        popularCategories: sanitized.popularCategories,
      });
    }
  } catch {
    // ignore storage quota errors
  }
}

export type ApiErrorCode = 'TIMEOUT' | 'ABORTED' | 'NETWORK' | 'HTTP';

export class ApiError extends Error {
  readonly status?: number;
  readonly code: ApiErrorCode;
  readonly isRetryable: boolean;

  constructor(
    message: string,
    opts: { status?: number; code: ApiErrorCode; isRetryable?: boolean; cause?: unknown }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = opts.status;
    this.code = opts.code;
    this.isRetryable = Boolean(opts.isRetryable);
    if (opts.cause !== undefined) {
      (this as { cause?: unknown }).cause = opts.cause;
    }
  }
}

export function isAbortError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof ApiError) return err.code === 'ABORTED';
  if (typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') {
    return true;
  }
  return false;
}

export function isAuthStatusError(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 401 || err.status === 403);
}

function createAbortReason(label: string, name: 'TimeoutError' | 'AbortError'): Error {
  try {
    if (typeof DOMException === 'function') {
      return new DOMException(label, name);
    }
  } catch {
    // fallback below
  }
  const err = new Error(label);
  err.name = name;
  return err;
}

function normalizeFetchFailure(err: unknown, timedOut: boolean, callerAborted: boolean): ApiError {
  if (err instanceof ApiError) return err;
  const errName = err instanceof Error ? err.name : '';
  const errMsg = err instanceof Error ? err.message : String(err || '');

  if (timedOut || errName === 'TimeoutError') {
    return new ApiError(
      'Request timed out. The server or your connection took too long to respond. Please try again.',
      { code: 'TIMEOUT', isRetryable: true, cause: err }
    );
  }
  if (callerAborted) {
    return new ApiError('Request was cancelled.', { code: 'ABORTED', isRetryable: false, cause: err });
  }
  if (errName === 'AbortError' || /signal is aborted|aborted without reason/i.test(errMsg)) {
    return new ApiError(
      'The connection was interrupted before the server responded. Please try again.',
      { code: 'TIMEOUT', isRetryable: true, cause: err }
    );
  }
  if (
    err instanceof TypeError ||
    /failed to fetch|networkerror|load failed|fetch failed|network request failed/i.test(errMsg)
  ) {
    return new ApiError(
      'Network error. Please check your internet connection and try again.',
      { code: 'NETWORK', isRetryable: true, cause: err }
    );
  }
  return new ApiError(errMsg || 'Unable to complete request. Please try again.', {
    code: 'NETWORK',
    isRetryable: false,
    cause: err,
  });
}

export async function apiFetch<T = unknown>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const { cacheMode = 'no-store', timeoutMs = 20_000, ...fetchOptions } = options;
  const method = String(fetchOptions.method || 'GET').toUpperCase();

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const fullPath = normalizedPath.startsWith('/api/') || normalizedPath === '/api'
    ? normalizedPath
    : `/api${normalizedPath}`;

  if (method !== 'GET' && method !== 'HEAD') {
    publicGetCache.clear();
  }

  const isPublicGet =
    method === 'GET' &&
    cacheMode !== 'no-store' &&
    PUBLIC_CACHEABLE_PREFIXES.some((p) => fullPath.startsWith(p));

  if (isPublicGet) {
    const cached = publicGetCache.get(fullPath);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data as T;
    }
  }

  const dedupeKey = method === 'GET' && !fetchOptions.signal ? `${authToken ? 'u' : 'g'}:${fullPath}` : '';
  if (dedupeKey && cacheMode !== 'no-store') {
    const inflight = inflightGetMap.get(dedupeKey);
    if (inflight) return inflight as Promise<T>;
  }

  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    'x-guest-session': guestSessionId,
    ...(method !== 'GET' && method !== 'HEAD' ? { 'Content-Type': 'application/json' } : {}),
    ...(cacheMode === 'no-store' ? { 'Cache-Control': 'no-cache' } : {}),
    ...((fetchOptions.headers as Record<string, string>) || {}),
  };

  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  const runFetch = async (): Promise<T> => {
    const ctrl = new AbortController();
    let timedOut = false;
    let callerAborted = false;

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            ctrl.abort(createAbortReason('Request timed out', 'TimeoutError'));
          }, timeoutMs)
        : null;

    const callerSignal = fetchOptions.signal;
    const onCallerAbort = () => {
      callerAborted = true;
      const reason =
        callerSignal && 'reason' in callerSignal && callerSignal.reason !== undefined
          ? callerSignal.reason
          : createAbortReason('Request cancelled by caller', 'AbortError');
      ctrl.abort(reason);
    };

    if (callerSignal) {
      if (callerSignal.aborted) {
        onCallerAbort();
        if (timer) clearTimeout(timer);
        if (dedupeKey) inflightGetMap.delete(dedupeKey);
        throw new ApiError('Request was cancelled.', { code: 'ABORTED', isRetryable: false });
      }
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }

    try {
      const res = await fetch(fullPath, {
        cache: cacheMode,
        credentials: 'include',
        ...fetchOptions,
        signal: ctrl.signal,
        headers,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message =
          (data as { error?: string }).error || `Request failed (${res.status}) for ${fullPath}`;
        throw new ApiError(message, {
          status: res.status,
          code: 'HTTP',
          isRetryable: res.status >= 502 && res.status <= 504,
        });
      }
      if (isPublicGet) {
        if (publicGetCache.size > 40) {
          const oldest = publicGetCache.keys().next().value;
          if (oldest) publicGetCache.delete(oldest);
        }
        publicGetCache.set(fullPath, { data, expiresAt: Date.now() + PUBLIC_CACHE_TTL_MS });
      }
      networkMonitor.reportRequestSuccess(fullPath);
      return data as T;
    } catch (err) {
      const normalized = normalizeFetchFailure(err, timedOut, callerAborted);
      networkMonitor.reportRequestFailure(fullPath, {
        code: normalized.code,
        status: normalized.status,
      });
      throw normalized;
    } finally {
      if (timer) clearTimeout(timer);
      if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort);
      if (dedupeKey) inflightGetMap.delete(dedupeKey);
    }
  };

  const promise = runFetch();
  if (dedupeKey) {
    inflightGetMap.set(dedupeKey, promise);
  }
  return promise;
}

export async function uploadPaymentReceipt(file: File): Promise<{ url: string; previewUrl: string; fileName: string }> {
  const form = new FormData();
  form.append('receipt', file);
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    'x-guest-session': guestSessionId,
  };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }
  const res = await fetch('/api/payments/upload-receipt', {
    method: 'POST',
    headers,
    body: form,
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Receipt upload failed (${res.status})`);
  }
  return data as { url: string; previewUrl: string; fileName: string };
}

export function uploadProfileAvatar(
  file: File,
  onProgress?: (percent: number) => void
): Promise<{ ok: boolean; avatarUrl: string; user: User }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/profile/avatar', true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    xhr.setRequestHeader('x-guest-session', guestSessionId);
    if (authToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        onProgress?.(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading profile picture.'));
    };

    xhr.onload = () => {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
      } catch {
        payload = {};
      }
      if (xhr.status >= 200 && xhr.status < 300 && payload.user) {
        onProgress?.(100);
        resolve(payload as { ok: boolean; avatarUrl: string; user: User });
      } else {
        reject(new Error(String(payload.error || `Profile photo upload failed (${xhr.status})`)));
      }
    };

    const form = new FormData();
    form.append('avatar', file);
    xhr.send(form);
  });
}

export async function removeProfileAvatar(): Promise<{ ok: boolean; avatarUrl: string; user: User }> {
  return apiFetch<{ ok: boolean; avatarUrl: string; user: User }>('/profile/avatar', {
    method: 'DELETE',
  });
}

export async function fetchAuthorizedBlobUrl(url: string): Promise<{ objectUrl: string; mimeType: string }> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    'x-guest-session': guestSessionId,
  };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }
  const res = await fetch(url, {
    headers,
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) {
    const errPayload = await res.json().catch(() => ({}));
    throw new Error((errPayload as { error?: string }).error || `Unable to load resource (${res.status})`);
  }
  const blob = await res.blob();
  return { objectUrl: URL.createObjectURL(blob), mimeType: blob.type || 'application/octet-stream' };
}

export function formatBDT(amount: number): string {
  const num = Math.round(Number(amount) || 0);
  return `৳${num.toLocaleString('en-US')}`;
}

export function getEffectivePrice(sellingPrice: number, discountPercent = 0): number {
  if (!discountPercent || discountPercent <= 0) return sellingPrice;
  return Math.max(1, Math.round(sellingPrice * (1 - discountPercent / 100)));
}

export const BD_DIVISIONS = [
  'Dhaka',
  'Chattogram',
  'Sylhet',
  'Rajshahi',
  'Khulna',
  'Gazipur',
  'Rangpur',
  'Barishal',
  'Mymensingh',
];

export const BD_DISTRICTS_BY_DIVISION: Record<string, string[]> = {
  Dhaka: [
    'Dhaka',
    'Faridpur',
    'Gazipur',
    'Gopalganj',
    'Kishoreganj',
    'Madaripur',
    'Manikganj',
    'Munshiganj',
    'Narayanganj',
    'Narsingdi',
    'Rajbari',
    'Shariatpur',
    'Tangail',
  ],
  Chattogram: [
    'Bandarban',
    'Brahmanbaria',
    'Chandpur',
    'Chattogram',
    'Cox\'s Bazar',
    'Cumilla',
    'Feni',
    'Khagrachhari',
    'Lakshmipur',
    'Noakhali',
    'Rangamati',
  ],
  Rajshahi: [
    'Bogura',
    'Chapainawabganj',
    'Joypurhat',
    'Naogaon',
    'Natore',
    'Pabna',
    'Rajshahi',
    'Sirajganj',
  ],
  Khulna: [
    'Bagerhat',
    'Chuadanga',
    'Jashore',
    'Jhenaidah',
    'Khulna',
    'Kushtia',
    'Magura',
    'Meherpur',
    'Narail',
    'Satkhira',
  ],
  Barishal: [
    'Barguna',
    'Barishal',
    'Bhola',
    'Jhalokathi',
    'Patuakhali',
    'Pirojpur',
  ],
  Sylhet: [
    'Habiganj',
    'Moulvibazar',
    'Sunamganj',
    'Sylhet',
  ],
  Rangpur: [
    'Dinajpur',
    'Gaibandha',
    'Kurigram',
    'Lalmonirhat',
    'Nilphamari',
    'Panchagarh',
    'Rangpur',
    'Thakurgaon',
  ],
  Mymensingh: [
    'Jamalpur',
    'Mymensingh',
    'Netrokona',
    'Sherpur',
  ],
  Gazipur: [
    'Gazipur',
    'Dhaka',
    'Tangail',
    'Narsingdi',
    'Manikganj',
  ],
};

export function getDistrictsForDivision(division: string): string[] {
  const key = String(division || '').trim();
  if (key && BD_DISTRICTS_BY_DIVISION[key]) {
    return BD_DISTRICTS_BY_DIVISION[key];
  }
  return Array.from(
    new Set(
      Object.entries(BD_DISTRICTS_BY_DIVISION)
        .filter(([div]) => div !== 'Gazipur')
        .flatMap(([, list]) => list)
    )
  ).sort();
}

const PLACEHOLDER_ACCOUNT_RE = /configure|placeholder|example\.com|your[\s_-]?account|enter[\s_-]?number|01xxxxxxxxx|1234567890/i;

export function normalizeBdPhoneInput(raw: string): string {
  let digits = String(raw || '').trim().replace(/[\s()-]/g, '');
  if (digits.startsWith('+880')) digits = `0${digits.slice(4)}`;
  else if (digits.startsWith('880')) digits = `0${digits.slice(3)}`;
  return digits;
}

export const MANUAL_MFS_CODES = new Set(['bkash', 'nagad', 'rocket']);

export function isManualPaymentConfigured(
  method?: {
    code: string;
    payment_type: string;
    merchant_account?: string;
    bank_details?: string;
  } | null,
  legacyBkashNumber?: string
): boolean {
  if (!method) return false;
  if (method.payment_type === 'cod' || method.code === 'cod') return true;
  if (method.payment_type !== 'manual') return true;

  if (MANUAL_MFS_CODES.has(method.code)) {
    const raw = String(method.merchant_account || (method.code === 'bkash' ? legacyBkashNumber : '') || '').trim();
    if (!raw || PLACEHOLDER_ACCOUNT_RE.test(raw)) return false;
    return /^01[3-9]\d{8}$/.test(normalizeBdPhoneInput(raw));
  }

  if (method.code === 'bank') {
    if (method.bank_details && String(method.bank_details).trim()) {
      try {
        const parsed = JSON.parse(String(method.bank_details)) as Record<string, unknown>;
        const acctNum = String(parsed.accountNumber || '').trim();
        const bankName = String(parsed.bankName || '').trim();
        if (acctNum && bankName && !PLACEHOLDER_ACCOUNT_RE.test(acctNum) && !PLACEHOLDER_ACCOUNT_RE.test(bankName)) {
          return true;
        }
      } catch {
        // Fall through to merchant_account check
      }
    }
    const raw = String(method.merchant_account || '').trim();
    return Boolean(raw && !PLACEHOLDER_ACCOUNT_RE.test(raw));
  }

  const raw = String(method.merchant_account || '').trim();
  return Boolean(raw && !PLACEHOLDER_ACCOUNT_RE.test(raw));
}

export function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const trimmed = str.replace(/^[\t\r\n ]+/, '');
  const safe = /^[=+\-@]/.test(trimmed) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function spaLinkHandler(callback: () => void) {
  return (e: {
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    button: number;
    defaultPrevented: boolean;
    preventDefault: () => void;
  }) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    e.preventDefault();
    callback();
  };
}
