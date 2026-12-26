import express from 'express';
import { DatabaseNotConfiguredError, initSchema, sanitizeDatabaseErrorMessage } from './db.ts';
import { createApiRouter } from './routes.ts';
import { seedDatabaseIfEmpty } from './seed.ts';
import {
  buildRobotsTxt,
  buildSitemapXml,
  injectSeoIntoHtml,
  readSpaHtmlTemplate,
  resolveEffectiveOrigin,
  resolvePageSeo,
} from './seo.ts';
import { readUploadedFile, StorageNotConfiguredError } from './storage.ts';
import { createGzipCompressionMiddleware, perfRequestMiddleware } from './perfMonitor.ts';

let readyPromise: Promise<void> | null = null;

async function ensureDatabaseReady(): Promise<void> {
  if (!readyPromise) {
    readyPromise = (async () => {
      await initSchema();
      await seedDatabaseIfEmpty();
    })().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

const serveUpload =
  (folder: 'products' | 'assets' | 'profile-images'): express.RequestHandler =>
  async (req, res, next) => {
    try {
      const filename = String(req.params.filename || '').trim();
      const file = await readUploadedFile(folder, filename);
      if (!file) {
        res.status(404).json({ error: 'Uploaded asset not found.' });
        return;
      }
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.status(200).send(file.buffer);
    } catch (err) {
      next(err);
    }
  };

export function createServerlessApp(platformLabel = 'Serverless'): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(createGzipCompressionMiddleware(512));
  app.use(perfRequestMiddleware);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' https://www.aipraktor.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' https: data: blob:; media-src 'self' blob: data:; connect-src 'self' ws: wss: https:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    );

    const origin = String(req.headers.origin || '').trim();
    if (origin) {
      let allowedOrigin = false;
      try {
        const parsedOrigin = new URL(origin);
        const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
          .split(',')[0]
          .trim()
          .toLowerCase();
        const configuredAppUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
        if (host && parsedOrigin.host.toLowerCase() === host) {
          allowedOrigin = true;
        } else if (configuredAppUrl && origin.replace(/\/+$/, '').toLowerCase() === configuredAppUrl.toLowerCase()) {
          allowedOrigin = true;
        }
      } catch {
        allowedOrigin = false;
      }
      if (allowedOrigin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-Requested-With, x-guest-session, Cache-Control'
        );
      }
      if (req.method === 'OPTIONS') {
        res.status(allowedOrigin ? 204 : 403).end();
        return;
      }
    }
    next();
  });

  app.use((req, _res, next) => {
    if (req.url.startsWith('/.netlify/functions/api')) {
      const stripped = req.url.slice('/.netlify/functions/api'.length);
      req.url = stripped || '/';
    }
    next();
  });

  app.use(
    express.json({
      limit: '6mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.get('/robots.txt', async (_req, res) => {
    try {
      await ensureDatabaseReady().catch(() => {});
      const origin = await resolveEffectiveOrigin();
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.status(200).send(buildRobotsTxt(origin));
    } catch {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.status(200).send(buildRobotsTxt());
    }
  });

  // Serve persisted public product & site assets (receipts remain private via /api/payments/receipts/:filename)
  app.all(['/uploads/receipts/*', '/api/uploads/receipts/*'], (_req, res) => {
    res.status(403).json({ error: 'Receipt images require authenticated access.' });
  });
  app.get('/uploads/products/:filename', serveUpload('products'));
  app.get('/uploads/profile-images/:filename', serveUpload('profile-images'));
  app.get('/uploads/:filename', serveUpload('assets'));
  app.get('/api/uploads/products/:filename', serveUpload('products'));
  app.get('/api/uploads/profile-images/:filename', serveUpload('profile-images'));
  app.get('/api/uploads/:filename', serveUpload('assets'));

  app.get('/sitemap.xml', async (_req, res) => {
    try {
      const xml = await buildSitemapXml({ ensureReady: ensureDatabaseReady });
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.status(200).send(xml);
    } catch (err) {
      console.error(`${platformLabel} sitemap error:`, sanitizeDatabaseErrorMessage(err));
      const fallbackXml = await buildSitemapXml();
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.status(200).send(fallbackXml);
    }
  });

  // Server-side SEO metadata, JSON-LD, noscript content, and genuine 404 status for HTML document requests
  app.use(async (req, res, next) => {
    if (
      req.method !== 'GET' ||
      req.path.startsWith('/api') ||
      req.path.startsWith('/uploads') ||
      req.path === '/health' ||
      req.path === '/sitemap.xml' ||
      req.path === '/robots.txt' ||
      req.path === '/favicon.ico' ||
      /\.[a-z0-9]+$/i.test(req.path)
    ) {
      next();
      return;
    }
    const accept = String(req.headers.accept || '');
    const explicitHtml = accept.includes('text/html');
    // Preserve JSON API mirror routes (e.g. GET /products) for non-HTML clients sending Accept: */*
    const isApiMirrorPath =
      req.path === '/products' ||
      req.path === '/categories' ||
      req.path === '/stores' ||
      req.path === '/bootstrap' ||
      req.path === '/cart' ||
      req.path === '/wishlist' ||
      req.path === '/orders' ||
      req.path.startsWith('/auth/');
    if ((isApiMirrorPath && !explicitHtml) || (accept && !explicitHtml && !accept.includes('*/*'))) {
      next();
      return;
    }
    try {
      const template = readSpaHtmlTemplate();
      const seo = await resolvePageSeo(req.originalUrl || req.url, { ensureReady: ensureDatabaseReady });
      const html = injectSeoIntoHtml(template, seo);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader(
        'Cache-Control',
        seo.robots === 'index, follow'
          ? 'public, max-age=60, s-maxage=300, stale-while-revalidate=600'
          : 'no-cache, no-store, must-revalidate'
      );
      res.status(seo.status).send(html);
    } catch (err) {
      next(err);
    }
  });

  // Lazy DB schema & seed initialization for every non-health API request
  app.use(async (req, _res, next) => {
    if (
      req.method === 'OPTIONS' ||
      req.path === '/health' ||
      req.path === '/api/health' ||
      req.path === '/sitemap.xml' ||
      req.path === '/robots.txt'
    ) {
      next();
      return;
    }
    try {
      await ensureDatabaseReady();
      next();
    } catch (err) {
      next(err);
    }
  });

  const apiRouter = createApiRouter();
  app.use('/api', apiRouter);
  app.use('/', apiRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (res.headersSent) return;
    if (err instanceof DatabaseNotConfiguredError || err instanceof StorageNotConfiguredError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    if (err instanceof SyntaxError && 'status' in err && Number((err as { status?: unknown }).status) === 400) {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    const pgCode = err && typeof err === 'object' ? String((err as { code?: unknown }).code || '') : '';
    const errMsg = err instanceof Error ? err.message : String(err || '');
    if (
      pgCode === '28P01' ||
      pgCode === 'ENOTFOUND' ||
      pgCode === 'EAI_AGAIN' ||
      pgCode === 'ECONNREFUSED' ||
      pgCode === 'ETIMEDOUT' ||
      /password authentication failed|Tenant or user not found|Connection terminated unexpectedly/i.test(errMsg)
    ) {
      const safeMsg = sanitizeDatabaseErrorMessage(err);
      console.error(`${platformLabel} database error:`, safeMsg);
      res.status(503).json({ error: safeMsg });
      return;
    }
    console.error(`${platformLabel} function error:`, sanitizeDatabaseErrorMessage(err));
    res.status(500).json({ error: 'Internal server error. Please try again.' });
  });

  return app;
}
