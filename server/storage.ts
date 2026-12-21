import fs from 'fs';
import path from 'path';
import { getStore } from '@netlify/blobs';
import { isServerlessRuntime } from './db.ts';
import { getConfiguredSupabaseStorage, isVercelEnv } from './env.ts';

export class StorageNotConfiguredError extends Error {
  public readonly statusCode = 503;
  constructor(
    message = isVercelEnv()
      ? 'Persistent media storage is not configured for Vercel. Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and optional SUPABASE_STORAGE_BUCKET (default: nexora-uploads) in Vercel environment variables.'
      : 'Persistent media storage is not configured in this serverless deployment. Configure Supabase Storage (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY) or Netlify Blobs.'
  ) {
    super(message);
    this.name = 'StorageNotConfiguredError';
  }
}

export type StorageBackendName = 'supabase-storage' | 'netlify-blobs' | 'local-disk' | 'unconfigured';

function canUseNetlifyBlobs(): boolean {
  return Boolean(
    process.env.NETLIFY ||
      process.env.NETLIFY_BLOBS_CONTEXT ||
      (globalThis as Record<string, unknown>).netlifyBlobsContext
  );
}

function canUseSupabaseStorage(): boolean {
  return Boolean(getConfiguredSupabaseStorage());
}

export function getStorageBackendName(): StorageBackendName {
  const explicit = String(process.env.STORAGE_PROVIDER || '').trim().toLowerCase();
  if (explicit === 'supabase-storage') {
    return canUseSupabaseStorage() ? 'supabase-storage' : 'unconfigured';
  }
  if (explicit === 'netlify-blobs') {
    return canUseNetlifyBlobs() ? 'netlify-blobs' : 'unconfigured';
  }
  if (explicit === 'local-disk') {
    return isServerlessRuntime() ? 'unconfigured' : 'local-disk';
  }

  if (canUseSupabaseStorage()) return 'supabase-storage';
  if (canUseNetlifyBlobs()) return 'netlify-blobs';
  if (isServerlessRuntime()) return 'unconfigured';
  return 'local-disk';
}

function encodeStoragePath(relativeKey: string): string {
  return relativeKey
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export type UploadFolder = 'products' | 'assets' | 'receipts' | 'profile-images';

function resolveSupabaseBucket(folder: UploadFolder, defaultBucket: string): string {
  if (folder === 'profile-images') {
    return String(process.env.SUPABASE_PROFILE_BUCKET || '').trim() || 'profile-images';
  }
  return defaultBucket;
}

function buildSupabaseObjectKey(folder: UploadFolder, safeName: string): string {
  if (folder === 'profile-images') return safeName;
  if (folder === 'products') return `products/${safeName}`;
  if (folder === 'receipts') return `receipts/${safeName}`;
  return safeName;
}

async function ensureSupabaseBucket(url: string, serviceRoleKey: string, bucket: string): Promise<void> {
  await fetch(`${url}/storage/v1/bucket`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${serviceRoleKey}`,
      apikey: serviceRoleKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      id: bucket,
      name: bucket,
      public: false,
      file_size_limit: 5 * 1024 * 1024,
      allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'],
    }),
  }).catch(() => {});
}

function sanitizeKeySegment(seg: string): string | null {
  const clean = seg.trim();
  if (!clean || clean === '.' || clean === '..' || clean.includes('/') || clean.includes('\\')) {
    return null;
  }
  return /^[a-zA-Z0-9._-]+$/.test(clean) ? clean : null;
}

export function sanitizeReceiptFilename(raw: string): string | null {
  return sanitizeKeySegment(raw);
}

export function validateImageMagicBytes(
  buf: Buffer,
  options?: { allowIco?: boolean }
): { ext: 'jpg' | 'png' | 'webp' | 'avif' | 'ico'; mime: string } | null {
  if (!Buffer.isBuffer(buf) || buf.byteLength < 6) return null;
  if (buf.byteLength >= 12) {
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { ext: 'jpg', mime: 'image/jpeg' };
    }
    if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return { ext: 'png', mime: 'image/png' };
    }
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
      return { ext: 'webp', mime: 'image/webp' };
    }
    if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
      const ftypWindow = buf.subarray(8, Math.min(buf.byteLength, 32)).toString('ascii');
      if (ftypWindow.includes('avif') || ftypWindow.includes('avis')) {
        return { ext: 'avif', mime: 'image/avif' };
      }
    }
  }
  if (options?.allowIco && buf.byteLength >= 6 && buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) {
    return { ext: 'ico', mime: 'image/x-icon' };
  }
  return null;
}

export function extractImageDimensions(
  buf: Buffer,
  ext: 'jpg' | 'png' | 'webp' | 'avif' | 'ico'
): { width: number; height: number } | null {
  try {
    if (ext === 'png' && buf.byteLength >= 24) {
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (ext === 'webp' && buf.byteLength >= 30) {
      const chunk = buf.subarray(12, 16).toString('ascii');
      if (chunk === 'VP8 ' && buf.byteLength >= 30) {
        const width = buf.readUInt16LE(26) & 0x3fff;
        const height = buf.readUInt16LE(28) & 0x3fff;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (chunk === 'VP8L' && buf.byteLength >= 25) {
        const bits = buf.readUInt32LE(21);
        const width = (bits & 0x3fff) + 1;
        const height = ((bits >> 14) & 0x3fff) + 1;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (chunk === 'VP8X' && buf.byteLength >= 30) {
        const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return width > 0 && height > 0 ? { width, height } : null;
      }
    }
    if (ext === 'jpg') {
      let offset = 2;
      while (offset + 9 < buf.byteLength) {
        if (buf[offset] !== 0xff) {
          offset++;
          continue;
        }
        const marker = buf[offset + 1];
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 2;
          continue;
        }
        if (offset + 3 >= buf.byteLength) break;
        const segLen = buf.readUInt16BE(offset + 2);
        if (segLen < 2) break;
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          if (offset + 8 < buf.byteLength) {
            const height = buf.readUInt16BE(offset + 5);
            const width = buf.readUInt16BE(offset + 7);
            return width > 0 && height > 0 ? { width, height } : null;
          }
          break;
        }
        offset += 2 + segLen;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function validateImageDimensionsLimit(
  buf: Buffer,
  ext: 'jpg' | 'png' | 'webp' | 'avif' | 'ico',
  maxDimension = 4096
): { ok: true; width?: number; height?: number } | { ok: false; error: string } {
  if (ext === 'jpg' || ext === 'png' || ext === 'webp') {
    const dims = extractImageDimensions(buf, ext);
    if (!dims) {
      return { ok: false, error: 'Image file appears corrupted or lacks valid pixel dimensions.' };
    }
    if (dims.width > maxDimension || dims.height > maxDimension) {
      return {
        ok: false,
        error: `Image dimensions (${dims.width}x${dims.height}px) exceed the maximum ${maxDimension}x${maxDimension}px limit.`,
      };
    }
    return { ok: true, width: dims.width, height: dims.height };
  }
  return { ok: true };
}

function inferMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  return 'application/octet-stream';
}

function resolveLocalDirectory(folder: UploadFolder): string {
  if (folder === 'receipts') {
    return path.resolve(process.cwd(), 'data', 'private', 'receipts');
  }
  const baseUploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
  if (folder === 'products') return path.join(baseUploadsDir, 'products');
  if (folder === 'profile-images') return path.join(baseUploadsDir, 'profile-images');
  return baseUploadsDir;
}

function buildRelativeStorageKey(folder: UploadFolder, safeName: string): string {
  if (folder === 'products') return `products/${safeName}`;
  if (folder === 'receipts') return `receipts/${safeName}`;
  if (folder === 'profile-images') return `profile-images/${safeName}`;
  return safeName;
}

export interface SaveUploadInput {
  folder: UploadFolder;
  fileName: string;
  buffer: Buffer;
  mimeType: string;
}

export async function saveUploadedFile(input: SaveUploadInput): Promise<string> {
  const safeName = sanitizeKeySegment(input.fileName);
  if (!safeName) {
    throw new Error('Invalid upload file name.');
  }
  const relativeKey = buildRelativeStorageKey(input.folder, safeName);
  const backend = getStorageBackendName();

  if (backend === 'supabase-storage') {
    const cfg = getConfiguredSupabaseStorage();
    if (!cfg) throw new StorageNotConfiguredError();
    const bucket = resolveSupabaseBucket(input.folder, cfg.bucket);
    const objectKey = buildSupabaseObjectKey(input.folder, safeName);
    const encodedKey = encodeStoragePath(objectKey);
    const endpoint = `${cfg.url}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedKey}`;
    const doUpload = () =>
      fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
          apikey: cfg.serviceRoleKey,
          'Content-Type': input.mimeType,
          'x-upsert': 'true',
        },
        body: new Uint8Array(input.buffer),
      });
    let res = await doUpload();
    if (!res.ok && (res.status === 400 || res.status === 404)) {
      await ensureSupabaseBucket(cfg.url, cfg.serviceRoleKey, bucket);
      res = await doUpload();
    }
    if (!res.ok) {
      throw new Error(`Supabase Storage upload failed (HTTP ${res.status}). Confirm bucket "${bucket}" exists.`);
    }
    return input.folder === 'receipts' ? `/api/payments/receipts/${safeName}` : `/uploads/${relativeKey}`;
  }

  if (backend === 'netlify-blobs') {
    const store = getStore({ name: 'nexora-uploads', consistency: 'strong' });
    const ab = new ArrayBuffer(input.buffer.byteLength);
    new Uint8Array(ab).set(input.buffer);
    await store.set(relativeKey, ab, {
      metadata: {
        mimeType: input.mimeType,
        uploadedAt: new Date().toISOString(),
        visibility: input.folder === 'receipts' ? 'private' : 'public',
      },
    });
    return input.folder === 'receipts' ? `/api/payments/receipts/${safeName}` : `/uploads/${relativeKey}`;
  }

  if (backend === 'local-disk') {
    const targetDir = resolveLocalDirectory(input.folder);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    const resolvedFile = path.resolve(targetDir, safeName);
    if (!resolvedFile.startsWith(targetDir + path.sep)) {
      throw new Error('Unsafe local upload path.');
    }
    fs.writeFileSync(resolvedFile, input.buffer);
    return input.folder === 'receipts' ? `/api/payments/receipts/${safeName}` : `/uploads/${relativeKey}`;
  }

  throw new StorageNotConfiguredError();
}

export async function readUploadedFile(folder: UploadFolder, fileName: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const safeName = sanitizeKeySegment(fileName);
  if (!safeName) return null;
  const relativeKey = buildRelativeStorageKey(folder, safeName);
  const backend = getStorageBackendName();

  if (backend === 'supabase-storage') {
    const cfg = getConfiguredSupabaseStorage();
    if (!cfg) return null;
    const bucket = resolveSupabaseBucket(folder, cfg.bucket);
    const objectKey = buildSupabaseObjectKey(folder, safeName);
    const encodedKey = encodeStoragePath(objectKey);
    const endpoint = `${cfg.url}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedKey}`;
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.serviceRoleKey}`,
        apikey: cfg.serviceRoleKey,
      },
    });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    const contentType = res.headers.get('content-type')?.split(';')[0]?.trim() || inferMimeType(safeName);
    return {
      buffer: Buffer.from(arr),
      mimeType: contentType,
    };
  }

  if (backend === 'netlify-blobs') {
    const store = getStore({ name: 'nexora-uploads', consistency: 'strong' });
    const entry = await store.getWithMetadata(relativeKey, { type: 'arrayBuffer' });
    if (!entry || !entry.data) return null;
    const metaMime =
      entry.metadata && typeof entry.metadata.mimeType === 'string' && entry.metadata.mimeType
        ? entry.metadata.mimeType
        : inferMimeType(safeName);
    return {
      buffer: Buffer.from(entry.data),
      mimeType: metaMime,
    };
  }

  if (backend === 'local-disk') {
    const targetDir = resolveLocalDirectory(folder);
    const resolvedFile = path.resolve(targetDir, safeName);
    if (!resolvedFile.startsWith(targetDir + path.sep) || !fs.existsSync(resolvedFile)) {
      return null;
    }
    return {
      buffer: fs.readFileSync(resolvedFile),
      mimeType: inferMimeType(safeName),
    };
  }

  return null;
}

export async function deleteUploadedFile(publicUrl: string): Promise<void> {
  const cleanUrl = String(publicUrl || '').trim();
  if (!cleanUrl) return;

  const backend = getStorageBackendName();

  let relativeKey = '';
  let targetFolder: UploadFolder = 'assets';
  let targetFileName = '';
  let isPrivateReceipt = false;
  if (cleanUrl.startsWith('/api/payments/receipts/')) {
    const rawName = cleanUrl.slice('/api/payments/receipts/'.length).split('?')[0];
    const safe = sanitizeKeySegment(rawName);
    if (!safe) return;
    relativeKey = `receipts/${safe}`;
    targetFolder = 'receipts';
    targetFileName = safe;
    isPrivateReceipt = true;
  } else if (cleanUrl.startsWith('/uploads/profile-images/')) {
    const rawName = cleanUrl.slice('/uploads/profile-images/'.length).split('?')[0];
    const safe = sanitizeKeySegment(rawName);
    if (!safe) return;
    relativeKey = `profile-images/${safe}`;
    targetFolder = 'profile-images';
    targetFileName = safe;
  } else if (cleanUrl.startsWith('/uploads/')) {
    relativeKey = cleanUrl.slice('/uploads/'.length).split('?')[0];
    const parts = relativeKey.split('/');
    if (parts.some((p) => !sanitizeKeySegment(p))) return;
    targetFolder = parts[0] === 'products' ? 'products' : 'assets';
    targetFileName = parts[parts.length - 1];
  } else {
    return;
  }

  if (backend === 'supabase-storage') {
    const cfg = getConfiguredSupabaseStorage();
    if (!cfg) return;
    try {
      const bucket = resolveSupabaseBucket(targetFolder, cfg.bucket);
      const objectKey = buildSupabaseObjectKey(targetFolder, targetFileName);
      const encodedKey = encodeStoragePath(objectKey);
      const endpoint = `${cfg.url}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedKey}`;
      await fetch(endpoint, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
          apikey: cfg.serviceRoleKey,
        },
      });
    } catch {
      // non-fatal cleanup error
    }
    return;
  }

  if (backend === 'netlify-blobs') {
    try {
      const store = getStore({ name: 'nexora-uploads' });
      await store.delete(relativeKey);
    } catch {
      // non-fatal cleanup error
    }
    return;
  }

  if (backend === 'local-disk') {
    const baseDir = isPrivateReceipt
      ? path.resolve(process.cwd(), 'data', 'private')
      : path.resolve(process.cwd(), 'data', 'uploads');
    const resolved = path.resolve(baseDir, relativeKey);
    if (resolved.startsWith(baseDir + path.sep) && fs.existsSync(resolved)) {
      try {
        fs.unlinkSync(resolved);
      } catch {
        // non-fatal cleanup error
      }
    }
  }
}
