import http from 'http';
import zlib from 'zlib';
import express from 'express';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import { initSchema, isSchemaReady, getLastDatabaseError, sanitizeDatabaseErrorMessage } from './server/db.ts';
import { seedDatabaseIfEmpty } from './server/seed.ts';
import { buildRobotsTxt, buildSitemapXml, injectSeoIntoHtml, readSpaHtmlTemplate, resolvePageSeo } from './server/seo.ts';
import { createApiRouter } from './server/routes.ts';
import { initRealtimeServer } from './server/realtime.ts';
import { allowSqliteInProduction, getEnvValidationReport } from './server/env.ts';

dotenv.config();

const rawPort = Number(process.env.PORT);
const nginxPort = Number(process.env.NGINX_PORT);
const defaultAppPort = Number(process.env.DEFAULT_APP_PORT) || 3000;
const PORT =
  Number.isFinite(rawPort) && rawPort > 0 && (!nginxPort || rawPort !== nginxPort)
    ? rawPort
    : defaultAppPort;
const COMPRESSIBLE_RE = /^(text\/|application\/(json|javascript|xml|xhtml\+xml)|image\/svg\+xml)/i;

function compressionMiddleware(): express.RequestHandler {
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
      return COMPRESSIBLE_RE.test(ct);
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
        if (len >= 1024 && shouldCompress()) {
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

async function startServer() {
  const envReport = getEnvValidationReport();
  for (const w of envReport.warnings) {
    console.warn(`[NEXORA ENV WARNING] ${w}`);
  }
  if (!envReport.ok) {
    for (const e of envReport.errors) {
      console.error(`[NEXORA ENV ERROR] ${e}`);
    }
    if (envReport.isProduction) {
      throw new Error(`Startup aborted due to invalid production configuration: ${envReport.errors.join(' | ')}`);
    }
  }

  let dbSeeded = false;
  let lastDbRetryAt = 0;
  let dbEnsurePromise: Promise<void> | null = null;

  const ensureDatabaseAndSeed = async (): Promise<void> => {
    if (isSchemaReady() && dbSeeded) return;
    if (!dbEnsurePromise) {
      lastDbRetryAt = Date.now();
      dbEnsurePromise = (async () => {
        await initSchema();
        await seedDatabaseIfEmpty();
        dbSeeded = true;
      })().finally(() => {
        dbEnsurePromise = null;
      });
    }
    return dbEnsurePromise;
  };

  try {
    await ensureDatabaseAndSeed();
  } catch (dbErr) {
    const safeMsg = sanitizeDatabaseErrorMessage(dbErr);
    if (envReport.isProduction && !allowSqliteInProduction()) {
      throw new Error(safeMsg);
    }
    console.error(`[NEXORA DB ERROR] ${safeMsg}`);
    console.warn(`[NEXORA SERVER] Starting dev preview on port ${PORT} with database error diagnostics until DATABASE_URL is reachable.`);
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const isProdRuntime = process.env.NODE_ENV === 'production';
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; script-src 'self'${isProdRuntime ? '' : " 'unsafe-inline'"}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' https: data: blob:; media-src 'self' blob: data:; connect-src 'self' ws: wss: https:; object-src 'none'; base-uri 'self'`
    );
    next();
  });

  app.use(compressionMiddleware());
  app.use(
    express.json({
      limit: '6mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  app.use('/uploads/receipts', (_req, res) => {
    res.status(403).json({ error: 'Receipt images require authenticated access.' });
  });
  app.use('/uploads', express.static(uploadsDir, { maxAge: '365d', immutable: true }));
  app.use('/uploads', (_req, res) => {
    res.status(404).json({ error: 'Uploaded file not found.' });
  });

  app.get('/sitemap.xml', async (_req, res) => {
    try {
      const xml = await buildSitemapXml({ ensureReady: ensureDatabaseAndSeed });
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.status(200).send(xml);
    } catch {
      const fallbackXml = await buildSitemapXml();
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.status(200).send(fallbackXml);
    }
  });

  app.get('/robots.txt', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).send(buildRobotsTxt());
  });

  app.use('/api', async (req, res, next) => {
    if (req.path === '/health' || (isSchemaReady() && dbSeeded)) {
      next();
      return;
    }
    if (Date.now() - lastDbRetryAt < 5000 && getLastDatabaseError()) {
      res.status(503).json({ error: getLastDatabaseError() });
      return;
    }
    try {
      await ensureDatabaseAndSeed();
      next();
    } catch (err) {
      res.status(503).json({ error: sanitizeDatabaseErrorMessage(err) });
    }
  });
  app.use('/api', createApiRouter());
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });
  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof SyntaxError && 'status' in err && Number((err as { status?: unknown }).status) === 400) {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    console.error('API middleware error:', err);
    res.status(500).json({ error: 'Internal server error. Please try again.' });
  });

  const server = http.createServer(app);
  initRealtimeServer(server);

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);
    app.get('*', async (req, res, next) => {
      if (
        req.path.startsWith('/api') ||
        req.path.startsWith('/uploads') ||
        req.path.startsWith('/ws') ||
        req.path === '/sitemap.xml' ||
        req.path === '/robots.txt' ||
        /\.[a-z0-9]+$/i.test(req.path)
      ) {
        next();
        return;
      }
      try {
        const rawTemplate = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
        const seo = await resolvePageSeo(req.originalUrl, { ensureReady: ensureDatabaseAndSeed });
        const html = injectSeoIntoHtml(transformed, seo);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.status(seo.status).send(html);
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', async (req, res, next) => {
      try {
        const template = readSpaHtmlTemplate();
        const seo = await resolvePageSeo(req.originalUrl, { ensureReady: ensureDatabaseAndSeed });
        const html = injectSeoIntoHtml(template, seo);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.status(seo.status).send(html);
      } catch (err) {
        next(err);
      }
    });
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '0.0.0.0', () => {
      server.removeListener('error', reject);
      console.log(`NEXORA marketplace server running on http://0.0.0.0:${PORT}`);
      resolve();
    });
  });
}

startServer().catch((err) => {
  console.error('Failed to start NEXORA server:', err);
  process.exit(1);
});
