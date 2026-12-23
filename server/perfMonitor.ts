import zlib from 'zlib';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

const MAX_TIMING_SAMPLES = 250;
const MAX_ENDPOINT_KEYS = 80;
const MAX_SLOW_QUERY_ENTRIES = 12;
const MAX_VITALS_SAMPLES = 250;
const COMPRESSIBLE_MIME_RE = /^(text\/|application\/(json|javascript|xml|xhtml\+xml)|image\/svg\+xml)/i;

export function createGzipCompressionMiddleware(minBytes = 512): RequestHandler {
  return (req, res, next) => {
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (req.method === 'HEAD' || req.headers.range || !/\bgzip\b/i.test(acceptEnc)) {
      next();
      return;
    }

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    let gzipStream: zlib.Gzip | null = null;
    let decided = false;

    const shouldCompress = () => {
      if (decided) return Boolean(gzipStream);
      decided = true;
      if (res.headersSent) return false;
      if (res.statusCode < 200 || res.statusCode >= 300 || res.statusCode === 204) return false;
      if (res.getHeader('Content-Encoding')) return false;
      const ct = String(res.getHeader('Content-Type') || '');
      const reqAccept = String(req.headers.accept || '');
      if (/text\/event-stream/i.test(ct) || /text\/event-stream/i.test(reqAccept)) return false;
      return COMPRESSIBLE_MIME_RE.test(ct);
    };

    const startGzip = () => {
      res.removeHeader('Content-Length');
      res.setHeader('Content-Encoding', 'gzip');
      const vary = String(res.getHeader('Vary') || '');
      if (!vary.toLowerCase().includes('accept-encoding')) {
        res.setHeader('Vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding');
      }
      gzipStream = zlib.createGzip({ level: 6 });
      gzipStream.on('data', (chunk) => origWrite(chunk));
      gzipStream.on('end', () => origEnd());
    };

    res.write = ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
      if (!decided && shouldCompress()) {
        startGzip();
      }
      if (gzipStream) {
        return gzipStream.write(chunk as string | Uint8Array, encoding as BufferEncoding, cb as (err?: Error | null) => void);
      }
      return origWrite(chunk as string | Uint8Array, encoding as BufferEncoding, cb as (err?: Error | null) => void);
    }) as typeof res.write;

    res.end = ((chunk?: unknown, encoding?: unknown, cb?: unknown) => {
      if (!decided) {
        const len = chunk
          ? Buffer.isBuffer(chunk)
            ? chunk.length
            : Buffer.byteLength(String(chunk), typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8')
          : 0;
        if (len >= minBytes && shouldCompress()) {
          startGzip();
        } else {
          decided = true;
        }
      }
      if (gzipStream) {
        let doneCb = cb;
        let enc = encoding;
        if (typeof encoding === 'function') {
          doneCb = encoding;
          enc = undefined;
        }
        if (typeof doneCb === 'function') {
          res.once('finish', doneCb as () => void);
        }
        if (chunk) gzipStream.write(chunk as string | Uint8Array, enc as BufferEncoding);
        gzipStream.end();
        return res;
      }
      return origEnd(chunk as string | Uint8Array, encoding as BufferEncoding, cb as () => void);
    }) as typeof res.end;

    next();
  };
}

export interface EndpointMetricEntry {
  key: string;
  method: string;
  path: string;
  count: number;
  errorCount: number;
  totalMs: number;
  maxMs: number;
  samples: number[];
}

export interface SlowQueryEntry {
  fingerprint: string;
  count: number;
  avgMs: number;
  maxMs: number;
}

export interface WebVitalSample {
  fcpMs?: number;
  lcpMs?: number;
  ttfbMs?: number;
  inpMs?: number;
  cls?: number;
  pageLoadMs?: number;
  effectiveType?: string;
  at: number;
}

const startedAtMs = Date.now();
const apiSamples: number[] = [];
let apiTotalCount = 0;
let apiErrorCount = 0;
const endpointMap = new Map<string, EndpointMetricEntry>();

const dbSamples: number[] = [];
let dbTotalQueries = 0;
let dbErrorCount = 0;
let dbSlowCount = 0;
const slowQueryMap = new Map<string, { count: number; totalMs: number; maxMs: number }>();

const aiFirstTokenSamples: number[] = [];
const aiTotalSamples: number[] = [];
let aiTotalCount = 0;
let aiCacheHits = 0;
let aiErrors = 0;
let aiTotalTokens = 0;

const webVitalSamples: WebVitalSample[] = [];

function pushBounded(arr: number[], value: number, limit = MAX_TIMING_SAMPLES): void {
  if (!Number.isFinite(value) || value < 0) return;
  arr.push(value);
  if (arr.length > limit) arr.shift();
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function avgOf(arr: number[]): number {
  if (arr.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return round1(sum / arr.length);
}

function percentileOf(arr: number[], p: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return round1(sorted[idx]);
}

function sanitizeRoutePath(rawUrl: string): string {
  const pathOnly = String(rawUrl || '/').split('?')[0] || '/';
  return pathOnly
    .replace(/\/[0-9]+(?=\/|$)/g, '/:id')
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}(?=\/|$)/gi, '/:uuid')
    .slice(0, 96);
}

function sanitizeSqlFingerprint(rawSql: string): string {
  return String(rawSql || '')
    .replace(/'[^']*'/g, '?')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110);
}

export function recordApiRequestPerf(method: string, rawUrl: string, durationMs: number, statusCode: number): void {
  const cleanMethod = String(method || 'GET').toUpperCase().slice(0, 10);
  const cleanPath = sanitizeRoutePath(rawUrl);
  // Skip telemetry beacon itself from skewing marketplace API stats
  if (cleanPath === '/api/perf/vitals' || cleanPath === '/perf/vitals') return;

  const ms = Math.max(0, durationMs);
  apiTotalCount += 1;
  if (statusCode >= 500) apiErrorCount += 1;
  pushBounded(apiSamples, ms);

  const key = `${cleanMethod} ${cleanPath}`;
  let entry = endpointMap.get(key);
  if (!entry) {
    if (endpointMap.size >= MAX_ENDPOINT_KEYS) {
      const oldestKey = endpointMap.keys().next().value;
      if (oldestKey) endpointMap.delete(oldestKey);
    }
    entry = {
      key,
      method: cleanMethod,
      path: cleanPath,
      count: 0,
      errorCount: 0,
      totalMs: 0,
      maxMs: 0,
      samples: [],
    };
    endpointMap.set(key, entry);
  }
  entry.count += 1;
  if (statusCode >= 400) entry.errorCount += 1;
  entry.totalMs += ms;
  if (ms > entry.maxMs) entry.maxMs = ms;
  pushBounded(entry.samples, ms, 80);
}

export function perfRequestMiddleware(req: Request, res: Response, next: NextFunction): void {
  const url = req.originalUrl || req.url || '/';
  if (!url.startsWith('/api')) {
    next();
    return;
  }
  const t0 = performance.now();
  res.on('finish', () => {
    const dt = performance.now() - t0;
    recordApiRequestPerf(req.method, url, dt, res.statusCode);
  });
  next();
}

export function recordDbQueryPerf(sql: string, durationMs: number, ok = true): void {
  const ms = Math.max(0, durationMs);
  dbTotalQueries += 1;
  if (!ok) dbErrorCount += 1;
  pushBounded(dbSamples, ms);

  if (ms >= 25) {
    dbSlowCount += 1;
    const fp = sanitizeSqlFingerprint(sql);
    const existing = slowQueryMap.get(fp);
    if (existing) {
      existing.count += 1;
      existing.totalMs += ms;
      if (ms > existing.maxMs) existing.maxMs = ms;
    } else {
      if (slowQueryMap.size >= MAX_SLOW_QUERY_ENTRIES) {
        const oldest = slowQueryMap.keys().next().value;
        if (oldest) slowQueryMap.delete(oldest);
      }
      slowQueryMap.set(fp, { count: 1, totalMs: ms, maxMs: ms });
    }
  }
}

export function recordAiPerf(entry: {
  firstTokenMs?: number;
  totalMs: number;
  cached?: boolean;
  tokensUsed?: number;
  success?: boolean;
}): void {
  aiTotalCount += 1;
  if (entry.cached) aiCacheHits += 1;
  if (entry.success === false) aiErrors += 1;
  if (Number.isFinite(entry.tokensUsed) && (entry.tokensUsed || 0) > 0) {
    aiTotalTokens += Number(entry.tokensUsed);
  }
  pushBounded(aiTotalSamples, Math.max(0, entry.totalMs));
  if (Number.isFinite(entry.firstTokenMs) && (entry.firstTokenMs || 0) >= 0) {
    pushBounded(aiFirstTokenSamples, Math.max(0, Number(entry.firstTokenMs)));
  }
}

function clampFinite(val: unknown, min: number, max: number): number | undefined {
  const n = Number(val);
  if (!Number.isFinite(n) || n < min || n > max) return undefined;
  return round1(n);
}

export function recordWebVitals(input: Record<string, unknown>): WebVitalSample | null {
  const sample: WebVitalSample = {
    fcpMs: clampFinite(input.fcpMs, 0, 120_000),
    lcpMs: clampFinite(input.lcpMs, 0, 120_000),
    ttfbMs: clampFinite(input.ttfbMs, 0, 60_000),
    inpMs: clampFinite(input.inpMs, 0, 30_000),
    cls: clampFinite(input.cls, 0, 25),
    pageLoadMs: clampFinite(input.pageLoadMs, 0, 120_000),
    effectiveType: ['4g', '3g', '2g', 'slow-2g'].includes(String(input.effectiveType || '').toLowerCase())
      ? String(input.effectiveType).toLowerCase()
      : 'unknown',
    at: Date.now(),
  };

  const hasAny =
    sample.fcpMs !== undefined ||
    sample.lcpMs !== undefined ||
    sample.ttfbMs !== undefined ||
    sample.inpMs !== undefined ||
    sample.cls !== undefined ||
    sample.pageLoadMs !== undefined;
  if (!hasAny) return null;

  webVitalSamples.push(sample);
  if (webVitalSamples.length > MAX_VITALS_SAMPLES) {
    webVitalSamples.shift();
  }
  return sample;
}

export function getPerformanceSnapshot() {
  const slowEndpoints = Array.from(endpointMap.values())
    .map((e) => ({
      method: e.method,
      path: e.path,
      count: e.count,
      errors: e.errorCount,
      avgMs: round1(e.totalMs / Math.max(1, e.count)),
      p95Ms: percentileOf(e.samples, 95),
      maxMs: round1(e.maxMs),
    }))
    .sort((a, b) => b.p95Ms - a.p95Ms || b.avgMs - a.avgMs)
    .slice(0, 12);

  const slowQueries: SlowQueryEntry[] = Array.from(slowQueryMap.entries())
    .map(([fingerprint, s]) => ({
      fingerprint,
      count: s.count,
      avgMs: round1(s.totalMs / Math.max(1, s.count)),
      maxMs: round1(s.maxMs),
    }))
    .sort((a, b) => b.avgMs - a.avgMs)
    .slice(0, 8);

  const collectVital = (pick: (s: WebVitalSample) => number | undefined) =>
    webVitalSamples.map(pick).filter((v): v is number => v !== undefined);

  const fcpArr = collectVital((s) => s.fcpMs);
  const lcpArr = collectVital((s) => s.lcpMs);
  const ttfbArr = collectVital((s) => s.ttfbMs);
  const inpArr = collectVital((s) => s.inpMs);
  const clsArr = collectVital((s) => s.cls);
  const loadArr = collectVital((s) => s.pageLoadMs);

  const networkBreakdown: Record<string, number> = {};
  for (const s of webVitalSamples) {
    const key = s.effectiveType || 'unknown';
    networkBreakdown[key] = (networkBreakdown[key] || 0) + 1;
  }

  return {
    uptimeSec: Math.round((Date.now() - startedAtMs) / 1000),
    capturedAt: new Date().toISOString(),
    api: {
      totalRequests: apiTotalCount,
      failedRequests: apiErrorCount,
      avgLatencyMs: avgOf(apiSamples),
      p95LatencyMs: percentileOf(apiSamples, 95),
      maxLatencyMs: apiSamples.length > 0 ? round1(Math.max(...apiSamples)) : 0,
    },
    database: {
      totalQueries: dbTotalQueries,
      failedQueries: dbErrorCount,
      slowQueriesCount: dbSlowCount,
      avgQueryMs: avgOf(dbSamples),
      p95QueryMs: percentileOf(dbSamples, 95),
      slowQueries,
    },
    ai: {
      totalTurns: aiTotalCount,
      cacheHits: aiCacheHits,
      cacheHitRatePct: aiTotalCount > 0 ? round1((aiCacheHits / aiTotalCount) * 100) : 0,
      failedTurns: aiErrors,
      avgFirstTokenMs: avgOf(aiFirstTokenSamples),
      p95FirstTokenMs: percentileOf(aiFirstTokenSamples, 95),
      avgTotalMs: avgOf(aiTotalSamples),
      p95TotalMs: percentileOf(aiTotalSamples, 95),
      avgTokensPerTurn: aiTotalCount > aiCacheHits ? Math.round(aiTotalTokens / Math.max(1, aiTotalCount - aiCacheHits)) : 0,
    },
    webVitals: {
      sampleCount: webVitalSamples.length,
      fcpMs: avgOf(fcpArr),
      lcpMs: avgOf(lcpArr),
      lcpP75Ms: percentileOf(lcpArr, 75),
      ttfbMs: avgOf(ttfbArr),
      inpMs: avgOf(inpArr),
      inpP75Ms: percentileOf(inpArr, 75),
      cls: clsArr.length > 0 ? Math.round((clsArr.reduce((a, b) => a + b, 0) / clsArr.length) * 1000) / 1000 : 0,
      pageLoadMs: avgOf(loadArr),
      networkBreakdown,
    },
    slowEndpoints,
  };
}
