import fs from 'fs';
import path from 'path';
import { db } from './db.ts';

export const CANONICAL_PRODUCTION_URL = 'https://nexora-multi-vendor-marketplace-1-1.vercel.app';
export const GOOGLE_SITE_VERIFICATION_META =
  '<meta name="google-site-verification" content="98b5tniFPFQAqwuPakgKydOEMr87i5Y1Nun7z7Z4OQI" />';

export interface SitemapEntry {
  loc: string;
  changefreq: 'daily' | 'weekly' | 'monthly';
  priority: string;
}

export interface PageSeoPayload {
  status: number;
  title: string;
  description: string;
  robots: 'index, follow' | 'noindex, follow' | 'noindex, nofollow';
  canonicalUrl: string;
  ogType: 'website' | 'product';
  ogImage?: string;
  siteName?: string;
  keywords?: string;
  ldJson: Record<string, unknown>;
  noscriptHtml: string;
}

function isDisallowedCanonicalHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.run.app') ||
    host.includes('-git-')
  );
}

export function resolveCanonicalOrigin(): string {
  // Keep the Vercel deployment URL as the only primary canonical origin until explicitly changed.
  return CANONICAL_PRODUCTION_URL;
}

function parseSeoSettingValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

interface SeoSettingOverrides {
  origin: string;
  siteName: string;
  seoMetaTitle: string;
  seoMetaDescription: string;
  seoKeywords: string;
  seoOgImageRaw: string;
  seoRobotsIndex: boolean;
}

async function loadSeoSettingOverrides(): Promise<SeoSettingOverrides> {
  const defaults: SeoSettingOverrides = {
    origin: CANONICAL_PRODUCTION_URL,
    siteName: 'NEXORA',
    seoMetaTitle: '',
    seoMetaDescription: '',
    seoKeywords: '',
    seoOgImageRaw: '',
    seoRobotsIndex: true,
  };
  try {
    const rows = await db.all<{ key: string; value: string }>(
      `SELECT key, value FROM site_settings WHERE key IN (
        'canonical_base_url', 'site_name', 'seo_meta_title', 'seo_meta_description',
        'seo_keywords', 'seo_og_image_url', 'seo_robots_index'
      )`
    );
    const map: Record<string, unknown> = {};
    for (const r of rows) {
      map[r.key] = parseSeoSettingValue(r.value);
    }
    const rawCanonical = String(map.canonical_base_url || '').trim().replace(/\/+$/, '');
    if (rawCanonical) {
      try {
        const parsed = new URL(rawCanonical);
        if (parsed.protocol === 'https:' && !isDisallowedCanonicalHost(parsed.hostname)) {
          defaults.origin = parsed.origin;
        }
      } catch {
        // ignore invalid configured canonical_base_url
      }
    }
    const configuredSiteName = String(map.site_name || '').trim();
    if (configuredSiteName) defaults.siteName = configuredSiteName;
    defaults.seoMetaTitle = String(map.seo_meta_title || '').trim();
    defaults.seoMetaDescription = String(map.seo_meta_description || '').trim();
    defaults.seoKeywords = String(map.seo_keywords || '').trim();
    defaults.seoOgImageRaw = String(map.seo_og_image_url || '').trim();
    if (map.seo_robots_index === false) defaults.seoRobotsIndex = false;
  } catch {
    // Serve defaults cleanly when DB is unavailable
  }
  return defaults;
}

export async function resolveEffectiveOrigin(): Promise<string> {
  const overrides = await loadSeoSettingOverrides();
  return overrides.origin;
}

export function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

function cleanDescription(raw: string, fallback: string): string {
  const text = String(raw || fallback || '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 165 ? `${text.slice(0, 162).trimEnd()}...` : text;
}

function getEffectivePrice(sellingPrice: number, discountPercent: number): number {
  const price = Math.max(0, Number(sellingPrice) || 0);
  const disc = Math.min(90, Math.max(0, Number(discountPercent) || 0));
  return Math.round(price * (1 - disc / 100));
}

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return String(raw || '').trim();
  }
}

function toAbsoluteImageUrl(origin: string, rawUrl?: string): string | undefined {
  const clean = String(rawUrl || '').trim();
  if (!clean || clean.startsWith('illustration:') || clean.startsWith('data:')) return undefined;
  if (/^https:\/\//i.test(clean)) return clean;
  if (clean.startsWith('/')) return `${origin}${clean}`;
  return undefined;
}

export function buildRobotsTxt(customOrigin?: string): string {
  const origin = customOrigin || resolveCanonicalOrigin();
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /uploads/receipts/',
    'Disallow: /admin',
    'Disallow: /seller',
    'Disallow: /checkout',
    'Disallow: /cart',
    'Disallow: /wishlist',
    'Disallow: /account',
    'Disallow: /login',
    'Disallow: /register',
    'Disallow: /seller-login',
    'Disallow: /seller-apply',
    'Disallow: /admin-login',
    'Disallow: /forgot-password',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
}

export async function buildSitemapEntries(options?: {
  ensureReady?: () => Promise<void>;
}): Promise<SitemapEntry[]> {
  if (options?.ensureReady) {
    try {
      await options.ensureReady();
    } catch {
      // fallback gracefully
    }
  }
  const origin = await resolveEffectiveOrigin();
  const seen = new Set<string>();
  const entries: SitemapEntry[] = [];

  const pushEntry = (pathOrUrl: string, changefreq: SitemapEntry['changefreq'], priority: string) => {
    const normalizedPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
    const absoluteUrl = normalizedPath === '/' ? `${origin}/` : `${origin}${normalizedPath}`;
    try {
      const parsed = new URL(absoluteUrl);
      if (parsed.protocol !== 'https:' || isDisallowedCanonicalHost(parsed.hostname)) {
        return;
      }
      const cleanLoc = parsed.toString();
      if (!seen.has(cleanLoc)) {
        seen.add(cleanLoc);
        entries.push({ loc: cleanLoc, changefreq, priority });
      }
    } catch {
      // skip invalid URL
    }
  };

  // Core eligible public static pages
  pushEntry('/', 'daily', '1.0');
  pushEntry('/catalog', 'daily', '0.9');
  pushEntry('/compare', 'weekly', '0.6');
  pushEntry('/about', 'monthly', '0.5');
  pushEntry('/contact', 'monthly', '0.5');

  // Dynamic public categories, approved products on active stores, active storefronts & brands with live stock
  try {
    if (options?.ensureReady) {
      await options.ensureReady();
    }
    const [cats, prods, stores, brands] = await Promise.all([
      db.all<{ slug: string }>(
        'SELECT slug FROM categories WHERE is_visible = 1 ORDER BY sort_order ASC, id ASC LIMIT 200'
      ),
      db.all<{ slug: string }>(
        `SELECT p.slug
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         WHERE p.status IN ('approved', 'published') AND c.is_visible = 1 AND s.status = ?
         ORDER BY p.id DESC
         LIMIT 1000`,
        'active'
      ),
      db.all<{ slug: string }>(
        'SELECT slug FROM stores WHERE status = ? ORDER BY id ASC LIMIT 300',
        'active'
      ),
      db.all<{ brand: string }>(
        `SELECT DISTINCT p.brand
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         WHERE p.status IN ('approved', 'published') AND c.is_visible = 1 AND s.status = ? AND p.brand <> '' AND LOWER(p.brand) <> 'generic'
         ORDER BY p.brand ASC
         LIMIT 100`,
        'active'
      ),
    ]);

    for (const c of cats) {
      const slug = String(c.slug || '').trim();
      if (slug) pushEntry(`/category/${encodeURIComponent(slug)}`, 'daily', '0.8');
    }
    for (const b of brands) {
      const brand = String(b.brand || '').trim();
      if (brand) pushEntry(`/brand/${encodeURIComponent(brand)}`, 'weekly', '0.7');
    }
    for (const p of prods) {
      const slug = String(p.slug || '').trim();
      if (slug) pushEntry(`/product/${encodeURIComponent(slug)}`, 'daily', '0.8');
    }
    for (const s of stores) {
      const slug = String(s.slug || '').trim();
      if (slug) pushEntry(`/store/${encodeURIComponent(slug)}`, 'weekly', '0.7');
    }
  } catch {
    // Serve valid core public sitemap even if database is temporarily unavailable
  }

  return entries;
}

export async function buildSitemapXml(options?: {
  ensureReady?: () => Promise<void>;
}): Promise<string> {
  const entries = await buildSitemapEntries(options);
  const body = entries
    .map(
      (entry) =>
        `  <url>\n` +
        `    <loc>${escapeXml(entry.loc)}</loc>\n` +
        `    <changefreq>${entry.changefreq}</changefreq>\n` +
        `    <priority>${entry.priority}</priority>\n` +
        `  </url>`
    )
    .join('\n');
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    `${body}\n` +
    `</urlset>\n`
  );
}

const PRIVATE_ROUTE_TITLES: Record<string, string> = {
  '/admin': 'Admin Console | NEXORA',
  '/admin/dashboard': 'Admin Console | NEXORA',
  '/admin/login': 'Admin Login | NEXORA',
  '/admin-login': 'Admin Login | NEXORA',
  '/seller': 'Seller Center | NEXORA',
  '/seller-login': 'Seller Login | NEXORA',
  '/seller-apply': 'Seller Application | NEXORA',
  '/apply-seller': 'Seller Application | NEXORA',
  '/checkout': 'Secure Checkout | NEXORA',
  '/cart': 'Shopping Cart | NEXORA',
  '/wishlist': 'My Wishlist | NEXORA',
  '/account': 'Customer Account | NEXORA',
  '/track': 'Track Your Order | NEXORA',
  '/support': 'Customer Support | NEXORA',
  '/login': 'Login | NEXORA',
  '/register': 'Register | NEXORA',
  '/forgot-password': 'Reset Password | NEXORA',
};

let cachedTemplateHtml: string | null = null;

export function readSpaHtmlTemplate(): string {
  const distPath = path.resolve(process.cwd(), 'dist', 'index.html');
  if (fs.existsSync(distPath)) {
    const content = fs.readFileSync(distPath, 'utf8');
    cachedTemplateHtml = content;
    return content;
  }
  if (cachedTemplateHtml) return cachedTemplateHtml;
  const rootPath = path.resolve(process.cwd(), 'index.html');
  if (fs.existsSync(rootPath)) {
    return fs.readFileSync(rootPath, 'utf8');
  }
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    ${GOOGLE_SITE_VERIFICATION_META}
    <title>NEXORA – Bangladesh Multi-Vendor Marketplace</title>
    <meta name="description" content="Shop verified electronics, fashion, and lifestyle products in Bangladesh with NEXORA. Discover trusted sellers, competitive prices, and convenient payment options." />
    <meta name="robots" content="index, follow" />
    <link rel="icon" href="/favicon.ico" sizes="any" />
    <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png" />
    <link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png" />
    <link rel="icon" type="image/png" sizes="192x192" href="/favicon-192x192.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;
}

export async function resolvePageSeo(
  rawUrl: string,
  options?: { ensureReady?: () => Promise<void> }
): Promise<PageSeoPayload> {
  if (options?.ensureReady) {
    try {
      await options.ensureReady();
    } catch {
      // Serve core metadata safely if DB is temporarily unavailable
    }
  }
  const overrides = await loadSeoSettingOverrides();
  const origin = overrides.origin;
  const siteName = overrides.siteName || 'NEXORA';
  const defaultOgImage = toAbsoluteImageUrl(origin, overrides.seoOgImageRaw) || `${origin}/nexora-icon-512.png`;
  const applyRobotsPolicy = (r: PageSeoPayload['robots']): PageSeoPayload['robots'] =>
    !overrides.seoRobotsIndex ? 'noindex, nofollow' : r;

  const parsedUrl = new URL(rawUrl || '/', origin);
  const rawPathname = parsedUrl.pathname || '/';
  const pathname = rawPathname.length > 1 ? rawPathname.replace(/\/+$/, '') || '/' : '/';
  const search = parsedUrl.searchParams;

  const defaultDesc =
    'Shop verified electronics, fashion, and lifestyle products in Bangladesh with NEXORA. Discover trusted sellers, competitive prices, and convenient payment options.';

  const baseOrg = {
    '@type': 'Organization',
    name: siteName,
    url: `${origin}/`,
    logo: `${origin}/nexora-icon-512.png`,
    description: 'Shop Smart. Sell More. Grow Together. Verified multi-vendor marketplace in Bangladesh.',
  };
  const baseWebsite = {
    '@type': 'WebSite',
    name: siteName,
    alternateName: 'NEXORA Bangladesh',
    url: `${origin}/`,
    description: 'Shop Smart. Sell More. Grow Together. NEXORA is a Bangladesh multi-vendor marketplace.',
    potentialAction: {
      '@type': 'SearchAction',
      target: `${origin}/catalog?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  };

  // Private / authenticated / non-indexable app routes
  if (PRIVATE_ROUTE_TITLES[pathname]) {
    const privTitle = siteName === 'NEXORA' ? PRIVATE_ROUTE_TITLES[pathname] : PRIVATE_ROUTE_TITLES[pathname].replace(/NEXORA/g, siteName);
    return {
      status: 200,
      title: privTitle,
      description: defaultDesc,
      robots: 'noindex, nofollow',
      canonicalUrl: `${origin}${pathname}`,
      ogType: 'website',
      ogImage: defaultOgImage,
      siteName,
      ldJson: {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: privTitle,
        url: `${origin}${pathname}`,
      },
      noscriptHtml: `<main><h1>${escapeHtml(privTitle)}</h1><p>Please enable JavaScript to access your ${escapeHtml(siteName)} account.</p><a href="/">Return to Homepage</a></main>`,
    };
  }

  // Homepage
  if (pathname === '/') {
    let cats: Array<{ name: string; slug: string }> = [];
    let prods: Array<{ name: string; slug: string; brand: string; selling_price: number; discount_percent: number }> = [];
    try {
      const [catRows, prodRows] = await Promise.all([
        db.all<{ name: string; slug: string }>(
          'SELECT name, slug FROM categories WHERE is_visible = 1 ORDER BY sort_order ASC, id ASC LIMIT 24'
        ),
        db.all<{ name: string; slug: string; brand: string; selling_price: number; discount_percent: number }>(
          `SELECT p.name, p.slug, p.brand, p.selling_price, p.discount_percent
           FROM products p
           JOIN categories c ON c.id = p.category_id
           JOIN stores s ON s.id = p.store_id
           WHERE p.status IN ('approved', 'published') AND c.is_visible = 1 AND s.status = ?
           ORDER BY p.is_featured DESC, p.id DESC
           LIMIT 12`,
          'active'
        ),
      ]);
      cats = catRows;
      prods = prodRows;
    } catch {
      // Serve core homepage metadata cleanly even if DB is temporarily unavailable
    }

    const catLinks = cats
      .map((c) => `<li><a href="/category/${encodeURIComponent(c.slug)}">${escapeHtml(c.name)}</a></li>`)
      .join('');
    const prodLinks = prods
      .map((p) => {
        const eff = getEffectivePrice(p.selling_price, p.discount_percent);
        return `<li><a href="/product/${encodeURIComponent(p.slug)}">${escapeHtml(p.name)}</a> — ${escapeHtml(p.brand)} — ৳${eff.toLocaleString('en-US')}</li>`;
      })
      .join('');

    const homeTitle = overrides.seoMetaTitle || `${siteName} – Bangladesh Multi-Vendor Marketplace`;
    const homeDesc = cleanDescription(overrides.seoMetaDescription || defaultDesc, defaultDesc);

    return {
      status: 200,
      title: homeTitle,
      description: homeDesc,
      robots: applyRobotsPolicy('index, follow'),
      canonicalUrl: `${origin}/`,
      ogType: 'website',
      ogImage: defaultOgImage,
      siteName,
      keywords: overrides.seoKeywords || undefined,
      ldJson: {
        '@context': 'https://schema.org',
        '@graph': [
          baseOrg,
          baseWebsite,
          {
            '@type': 'WebPage',
            name: homeTitle,
            url: `${origin}/`,
            description: homeDesc,
          },
        ],
      },
      noscriptHtml: `<main><h1>${escapeHtml(homeTitle)}</h1><p>${escapeHtml(homeDesc)}</p>${catLinks ? `<section><h2>Product Categories</h2><ul>${catLinks}</ul></section>` : ''}${prodLinks ? `<section><h2>Featured Products</h2><ul>${prodLinks}</ul></section>` : ''}<nav><a href="/catalog">Browse All Products</a> | <a href="/compare">Compare Products</a> | <a href="/about">About ${escapeHtml(siteName)}</a> | <a href="/contact">Contact Support</a></nav></main>`,
    };
  }

  // Catalog & filtered catalog
  if (pathname === '/catalog' || pathname === '/products') {
    const q = String(search.get('q') || '').trim();
    const brand = String(search.get('brand') || '').trim();
    const category = String(search.get('category') || '').trim();
    const flag = String(search.get('flag') || '').trim();

    let title = 'All Products & Categories | NEXORA Bangladesh Marketplace';
    let desc =
      'Browse electronics, fashion, home living, beauty, and lifestyle products in BDT from verified sellers across Bangladesh on NEXORA.';
    let robots: PageSeoPayload['robots'] = 'index, follow';
    let canonicalUrl = `${origin}/catalog`;

    if (q) {
      title = `Search: ${q} | NEXORA Bangladesh`;
      desc = `Search results for "${q}" across verified sellers on NEXORA Bangladesh Marketplace.`;
      robots = 'noindex, follow';
      canonicalUrl = `${origin}/catalog?q=${encodeURIComponent(q)}`;
    } else if (brand) {
      title = `${brand} Products in Bangladesh | NEXORA`;
      desc = `Shop authentic ${brand} products in BDT with nationwide delivery across 64 districts on NEXORA Bangladesh.`;
      canonicalUrl = `${origin}/brand/${encodeURIComponent(brand)}`;
    } else if (category) {
      canonicalUrl = `${origin}/category/${encodeURIComponent(category)}`;
    } else if (flag === 'flash') {
      title = 'Flash Deals & Limited Offers | NEXORA Bangladesh';
      canonicalUrl = `${origin}/catalog?flag=flash`;
    } else if (flag === 'best') {
      title = 'Best Sellers | NEXORA Bangladesh Marketplace';
      canonicalUrl = `${origin}/catalog?flag=best`;
    } else if (flag === 'new') {
      title = 'New Arrivals | NEXORA Bangladesh Marketplace';
      canonicalUrl = `${origin}/catalog?flag=new`;
    }

    let prodRows: Array<{ name: string; slug: string; brand: string; selling_price: number; discount_percent: number }> = [];
    try {
      if (options?.ensureReady) await options.ensureReady();
      prodRows = await db.all<{ name: string; slug: string; brand: string; selling_price: number; discount_percent: number }>(
        `SELECT p.name, p.slug, p.brand, p.selling_price, p.discount_percent
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         WHERE p.status IN ('approved', 'published') AND c.is_visible = 1 AND s.status = ?
         ORDER BY p.id DESC
         LIMIT 24`,
        'active'
      );
    } catch {
      // fallback gracefully
    }

    const itemsHtml = prodRows
      .map(
        (p) =>
          `<li><a href="/product/${encodeURIComponent(p.slug)}">${escapeHtml(p.name)}</a> (${escapeHtml(p.brand)}) — ৳${getEffectivePrice(p.selling_price, p.discount_percent).toLocaleString('en-US')}</li>`
      )
      .join('');

    return {
      status: 200,
      title,
      description: cleanDescription(desc, defaultDesc),
      robots,
      canonicalUrl,
      ogType: 'website',
      ldJson: {
        '@context': 'https://schema.org',
        '@graph': [
          baseOrg,
          { '@type': 'WebPage', name: title, url: canonicalUrl, description: cleanDescription(desc, defaultDesc) },
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
              { '@type': 'ListItem', position: 2, name: 'Catalog', item: `${origin}/catalog` },
            ],
          },
        ],
      },
      noscriptHtml: `<main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(desc)}</p>${itemsHtml ? `<ul>${itemsHtml}</ul>` : ''}<nav><a href="/">Home</a> | <a href="/catalog">Catalog</a></nav></main>`,
    };
  }

  // Brand page
  if (pathname.startsWith('/brand/')) {
    const brandName = safeDecodeSegment(pathname.slice('/brand/'.length).split('/')[0] || '');
    if (!brandName) {
      return {
        status: 404,
        title: 'Brand Not Found | NEXORA',
        description: 'The requested brand page could not be found on NEXORA.',
        robots: 'noindex, nofollow',
        canonicalUrl: `${origin}/catalog`,
        ogType: 'website',
        ldJson: { '@context': 'https://schema.org', '@type': 'WebPage', name: 'Brand Not Found' },
        noscriptHtml: `<main><h1>Brand Not Found</h1><a href="/catalog">Browse All Products</a></main>`,
      };
    }

    let prodRows: Array<{ name: string; slug: string; selling_price: number; discount_percent: number }> = [];
    let dbChecked = false;
    try {
      if (options?.ensureReady) await options.ensureReady();
      prodRows = await db.all<{ name: string; slug: string; selling_price: number; discount_percent: number }>(
        `SELECT p.name, p.slug, p.selling_price, p.discount_percent
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         WHERE p.status IN ('approved', 'published') AND c.is_visible = 1 AND s.status = ? AND LOWER(p.brand) = LOWER(?)
         ORDER BY p.id DESC
         LIMIT 24`,
        'active',
        brandName
      );
      dbChecked = true;
    } catch {
      // ignore transient DB issue
    }

    const canonicalUrl = `${origin}/brand/${encodeURIComponent(brandName)}`;
    const title = `${brandName} Products Price in Bangladesh | NEXORA`;
    const desc = cleanDescription(
      `Buy ${brandName} products online in Bangladesh with transparent BDT prices, verified sellers, bKash, Nagad, Rocket, Bank Transfer, and Cash on Delivery.`,
      defaultDesc
    );
    const itemsHtml = prodRows
      .map(
        (p) =>
          `<li><a href="/product/${encodeURIComponent(p.slug)}">${escapeHtml(p.name)}</a> — ৳${getEffectivePrice(p.selling_price, p.discount_percent).toLocaleString('en-US')}</li>`
      )
      .join('');

    return {
      status: 200,
      title,
      description: desc,
      robots: dbChecked && prodRows.length === 0 ? 'noindex, follow' : 'index, follow',
      canonicalUrl,
      ogType: 'website',
      ldJson: {
        '@context': 'https://schema.org',
        '@graph': [
          baseOrg,
          { '@type': 'WebPage', name: title, url: canonicalUrl, description: desc },
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
              { '@type': 'ListItem', position: 2, name: 'Catalog', item: `${origin}/catalog` },
              { '@type': 'ListItem', position: 3, name: brandName, item: canonicalUrl },
            ],
          },
        ],
      },
      noscriptHtml: `<main><h1>${escapeHtml(brandName)} Products in Bangladesh</h1><p>${escapeHtml(desc)}</p>${itemsHtml ? `<ul>${itemsHtml}</ul>` : '<p>Browse active items in the catalog.</p>'}<nav><a href="/">Home</a> | <a href="/catalog">All Products</a></nav></main>`,
    };
  }

  // Category page
  if (pathname.startsWith('/category/')) {
    const slug = safeDecodeSegment(pathname.slice('/category/'.length).split('/')[0] || '');
    let cat: { id: number; name: string; slug: string; description: string } | undefined;
    let prods: Array<{ name: string; slug: string; brand: string; selling_price: number; discount_percent: number }> = [];
    let dbChecked = false;
    try {
      if (options?.ensureReady) await options.ensureReady();
      cat = await db.get<{ id: number; name: string; slug: string; description: string }>(
        'SELECT id, name, slug, description FROM categories WHERE LOWER(slug) = LOWER(?) AND is_visible = 1 LIMIT 1',
        slug
      );
      dbChecked = true;
      if (cat) {
        const children = await db.all<{ id: number }>(
          'SELECT id FROM categories WHERE parent_id = ? AND is_visible = 1',
          cat.id
        );
        const catIds = [cat.id, ...children.map((ch) => ch.id)];
        const placeholders = catIds.map(() => '?').join(',');
        prods = await db.all<{ name: string; slug: string; brand: string; selling_price: number; discount_percent: number }>(
          `SELECT p.name, p.slug, p.brand, p.selling_price, p.discount_percent
           FROM products p
           JOIN stores s ON s.id = p.store_id
           WHERE p.category_id IN (${placeholders}) AND p.status IN ('approved', 'published') AND s.status = ?
           ORDER BY p.id DESC
           LIMIT 24`,
          ...catIds,
          'active'
        );
      }
    } catch {
      // fall back safely
    }

    if (dbChecked && !cat) {
      return {
        status: 404,
        title: 'Category Not Found (404) | NEXORA',
        description: 'The requested product category does not exist on NEXORA Bangladesh.',
        robots: 'noindex, nofollow',
        canonicalUrl: `${origin}/catalog`,
        ogType: 'website',
        ldJson: { '@context': 'https://schema.org', '@type': 'WebPage', name: 'Category Not Found' },
        noscriptHtml: `<main><h1>Category Not Found</h1><p>This category is unavailable.</p><a href="/catalog">Browse All Categories</a></main>`,
      };
    }

    const displayName = cat?.name || slug.replace(/-/g, ' ');
    const canonicalUrl = `${origin}/category/${encodeURIComponent(cat?.slug || slug)}`;
    const title = `${displayName} in Bangladesh — Buy Online | NEXORA`;
    const desc = cleanDescription(
      cat?.description ||
        `Shop ${displayName} online in Bangladesh in BDT. Verified sellers, nationwide 64-district delivery, bKash, Nagad, Rocket, Bank Transfer, and Cash on Delivery.`,
      defaultDesc
    );
    const itemsHtml = prods
      .map(
        (p) =>
          `<li><a href="/product/${encodeURIComponent(p.slug)}">${escapeHtml(p.name)}</a> — ${escapeHtml(p.brand)} — ৳${getEffectivePrice(p.selling_price, p.discount_percent).toLocaleString('en-US')}</li>`
      )
      .join('');

    return {
      status: 200,
      title,
      description: desc,
      robots: 'index, follow',
      canonicalUrl,
      ogType: 'website',
      ldJson: {
        '@context': 'https://schema.org',
        '@graph': [
          baseOrg,
          { '@type': 'WebPage', name: title, url: canonicalUrl, description: desc },
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
              { '@type': 'ListItem', position: 2, name: 'Catalog', item: `${origin}/catalog` },
              { '@type': 'ListItem', position: 3, name: displayName, item: canonicalUrl },
            ],
          },
          ...(prods.length > 0
            ? [
                {
                  '@type': 'ItemList',
                  name: displayName,
                  numberOfItems: prods.length,
                  itemListElement: prods.map((p, idx) => ({
                    '@type': 'ListItem',
                    position: idx + 1,
                    name: p.name,
                    url: `${origin}/product/${encodeURIComponent(p.slug)}`,
                  })),
                },
              ]
            : []),
        ],
      },
      noscriptHtml: `<main><h1>${escapeHtml(displayName)}</h1><p>${escapeHtml(desc)}</p>${itemsHtml ? `<ul>${itemsHtml}</ul>` : ''}<nav><a href="/">Home</a> | <a href="/catalog">Catalog</a></nav></main>`,
    };
  }

  // Product detail page
  if (pathname.startsWith('/product/')) {
    const slug = safeDecodeSegment(pathname.slice('/product/'.length).split('/')[0] || '');
    type SeoProductRow = {
      id: number;
      name: string;
      slug: string;
      brand: string;
      description: string;
      selling_price: number;
      discount_percent: number;
      stock_qty: number;
      image_url: string;
      rating_avg: number;
      review_count: number;
      seo_title?: string;
      seo_description?: string;
      category_name: string;
      category_slug: string;
      store_name: string;
      store_slug: string;
    };
    let prod: SeoProductRow | undefined;
    let dbChecked = false;
    try {
      if (options?.ensureReady) await options.ensureReady();
      prod = await db.get<SeoProductRow>(
        `SELECT p.id, p.name, p.slug, p.brand, p.description, p.selling_price, p.discount_percent,
                p.stock_qty, p.image_url, p.rating_avg, p.review_count, p.seo_title, p.seo_description,
                c.name AS category_name, c.slug AS category_slug,
                s.name AS store_name, s.slug AS store_slug
         FROM products p
         JOIN categories c ON c.id = p.category_id
         JOIN stores s ON s.id = p.store_id
         WHERE p.slug = ? AND p.status IN ('approved', 'published') AND c.is_visible = 1 AND s.status = ?
         LIMIT 1`,
        slug,
        'active'
      );
      dbChecked = true;
    } catch {
      // fall back safely
    }

    if (dbChecked && !prod) {
      return {
        status: 404,
        title: 'Product Not Found (404) | NEXORA',
        description: 'This product listing could not be found or is no longer available on NEXORA Bangladesh.',
        robots: 'noindex, nofollow',
        canonicalUrl: `${origin}/catalog`,
        ogType: 'website',
        ldJson: { '@context': 'https://schema.org', '@type': 'WebPage', name: 'Product Not Found' },
        noscriptHtml: `<main><h1>Product Not Found</h1><p>This product is unavailable or has been removed.</p><a href="/catalog">Browse Marketplace Products</a></main>`,
      };
    }

    if (prod) {
      const effectivePrice = getEffectivePrice(prod.selling_price, prod.discount_percent);
      const canonicalUrl = `${origin}/product/${encodeURIComponent(prod.slug)}`;
      const title = String(prod.seo_title || '').trim() || `${prod.name} — ${prod.brand} | NEXORA`;
      const desc = cleanDescription(
        String(prod.seo_description || '').trim() ||
          prod.description ||
          `Buy ${prod.name} by ${prod.brand} for ৳${effectivePrice.toLocaleString('en-US')} in Bangladesh on NEXORA.`,
        defaultDesc
      );
      const ogImage = toAbsoluteImageUrl(origin, prod.image_url);
      const productSchema: Record<string, unknown> = {
        '@type': 'Product',
        name: prod.name,
        description: desc,
        sku: String(prod.id),
        brand: { '@type': 'Brand', name: prod.brand },
        category: prod.category_name,
        url: canonicalUrl,
        offers: {
          '@type': 'Offer',
          priceCurrency: 'BDT',
          price: effectivePrice,
          availability: prod.stock_qty > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          itemCondition: 'https://schema.org/NewCondition',
          url: canonicalUrl,
          seller: { '@type': 'Organization', name: prod.store_name },
        },
      };
      if (ogImage) productSchema.image = [ogImage];
      if (Number(prod.review_count) > 0 && Number(prod.rating_avg) > 0) {
        productSchema.aggregateRating = {
          '@type': 'AggregateRating',
          ratingValue: Number(Number(prod.rating_avg).toFixed(1)),
          reviewCount: Number(prod.review_count),
        };
      }

      return {
        status: 200,
        title,
        description: desc,
        robots: 'index, follow',
        canonicalUrl,
        ogType: 'product',
        ogImage,
        ldJson: {
          '@context': 'https://schema.org',
          '@graph': [
            baseOrg,
            { '@type': 'WebPage', name: title, url: canonicalUrl, description: desc },
            {
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
                {
                  '@type': 'ListItem',
                  position: 2,
                  name: prod.category_name,
                  item: `${origin}/category/${encodeURIComponent(prod.category_slug)}`,
                },
                { '@type': 'ListItem', position: 3, name: prod.name, item: canonicalUrl },
              ],
            },
            productSchema,
          ],
        },
        noscriptHtml: `<main><article><h1>${escapeHtml(prod.name)}</h1><p>Brand: <a href="/brand/${encodeURIComponent(prod.brand)}">${escapeHtml(prod.brand)}</a> | Category: <a href="/category/${encodeURIComponent(prod.category_slug)}">${escapeHtml(prod.category_name)}</a> | Seller: <a href="/store/${encodeURIComponent(prod.store_slug)}">${escapeHtml(prod.store_name)}</a></p><p>Price: ৳${effectivePrice.toLocaleString('en-US')} (${prod.stock_qty > 0 ? 'In Stock' : 'Out of Stock'})</p><p>${escapeHtml(prod.description || desc)}</p></article></main>`,
      };
    }

    const fallbackTitle = 'Product Details | NEXORA Bangladesh';
    return {
      status: 200,
      title: fallbackTitle,
      description: defaultDesc,
      robots: 'index, follow',
      canonicalUrl: `${origin}/product/${encodeURIComponent(slug)}`,
      ogType: 'product',
      ldJson: { '@context': 'https://schema.org', '@type': 'WebPage', name: fallbackTitle, url: `${origin}/product/${encodeURIComponent(slug)}` },
      noscriptHtml: `<main><h1>${escapeHtml(fallbackTitle)}</h1><a href="/catalog">Browse Catalog</a></main>`,
    };
  }

  // Storefront page
  if (pathname.startsWith('/store/')) {
    const slug = safeDecodeSegment(pathname.slice('/store/'.length).split('/')[0] || '');
    let store: { id: number; name: string; slug: string; description: string; division: string; district: string } | undefined;
    let prods: Array<{ name: string; slug: string; selling_price: number; discount_percent: number }> = [];
    let dbChecked = false;
    try {
      if (options?.ensureReady) await options.ensureReady();
      store = await db.get(
        'SELECT id, name, slug, description, division, district FROM stores WHERE slug = ? AND status = ? LIMIT 1',
        slug,
        'active'
      );
      dbChecked = true;
      if (store) {
        prods = await db.all(
          `SELECT name, slug, selling_price, discount_percent
           FROM products
           WHERE store_id = ? AND status IN ('approved', 'published')
           ORDER BY id DESC
           LIMIT 24`,
          store.id
        );
      }
    } catch {
      // fall back safely
    }

    if (dbChecked && !store) {
      return {
        status: 404,
        title: 'Store Not Found (404) | NEXORA',
        description: 'The requested seller storefront could not be found on NEXORA Bangladesh.',
        robots: 'noindex, nofollow',
        canonicalUrl: `${origin}/catalog`,
        ogType: 'website',
        ldJson: { '@context': 'https://schema.org', '@type': 'WebPage', name: 'Store Not Found' },
        noscriptHtml: `<main><h1>Store Not Found</h1><a href="/catalog">Browse Marketplace Products</a></main>`,
      };
    }

    const storeName = store?.name || slug.replace(/-/g, ' ');
    const canonicalUrl = `${origin}/store/${encodeURIComponent(store?.slug || slug)}`;
    const title = `${storeName} Storefront | NEXORA Bangladesh`;
    const desc = cleanDescription(store?.description || `Shop verified products from ${storeName} on NEXORA Bangladesh Marketplace.`, defaultDesc);
    const itemsHtml = prods
      .map(
        (p) =>
          `<li><a href="/product/${encodeURIComponent(p.slug)}">${escapeHtml(p.name)}</a> — ৳${getEffectivePrice(p.selling_price, p.discount_percent).toLocaleString('en-US')}</li>`
      )
      .join('');

    return {
      status: 200,
      title,
      description: desc,
      robots: 'index, follow',
      canonicalUrl,
      ogType: 'website',
      ldJson: {
        '@context': 'https://schema.org',
        '@graph': [
          baseOrg,
          { '@type': 'WebPage', name: title, url: canonicalUrl, description: desc },
          {
            '@type': 'Store',
            name: storeName,
            description: desc,
            url: canonicalUrl,
            address: {
              '@type': 'PostalAddress',
              addressLocality: store?.district || 'Dhaka',
              addressRegion: store?.division || 'Dhaka',
              addressCountry: 'BD',
            },
          },
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
              { '@type': 'ListItem', position: 2, name: storeName, item: canonicalUrl },
            ],
          },
        ],
      },
      noscriptHtml: `<main><h1>${escapeHtml(storeName)}</h1><p>${escapeHtml(desc)}</p>${itemsHtml ? `<ul>${itemsHtml}</ul>` : ''}<nav><a href="/">Home</a> | <a href="/catalog">All Products</a></nav></main>`,
    };
  }

  // Eligible static informational pages
  if (pathname === '/compare') {
    const title = 'Compare Products Side by Side | NEXORA Bangladesh';
    const desc = 'Compare specifications, prices in BDT, ratings, and stock across electronics, fashion, and lifestyle products on NEXORA Bangladesh.';
    const canonicalUrl = `${origin}/compare`;
    return {
      status: 200,
      title,
      description: desc,
      robots: 'index, follow',
      canonicalUrl,
      ogType: 'website',
      ldJson: {
        '@context': 'https://schema.org',
        '@graph': [
          baseOrg,
          { '@type': 'WebPage', name: title, url: canonicalUrl, description: desc },
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
              { '@type': 'ListItem', position: 2, name: 'Compare', item: canonicalUrl },
            ],
          },
        ],
      },
      noscriptHtml: `<main><h1>Compare Products</h1><p>${escapeHtml(desc)}</p><nav><a href="/">Home</a> | <a href="/catalog">Catalog</a></nav></main>`,
    };
  }

  if (pathname === '/about') {
    const title = 'About NEXORA | Bangladesh Multi-Vendor Marketplace';
    const desc = 'Learn about NEXORA — Shop Smart. Sell More. Grow Together. Verified sellers, BDT pricing, manual bKash/Nagad/Rocket/Bank verification, and Cash on Delivery across 64 districts.';
    const canonicalUrl = `${origin}/about`;
    return {
      status: 200,
      title,
      description: desc,
      robots: 'index, follow',
      canonicalUrl,
      ogType: 'website',
      ldJson: {
        '@context': 'https://schema.org',
        '@graph': [
          baseOrg,
          { '@type': 'AboutPage', name: title, url: canonicalUrl, description: desc },
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
              { '@type': 'ListItem', position: 2, name: 'About', item: canonicalUrl },
            ],
          },
        ],
      },
      noscriptHtml: `<main><h1>About NEXORA</h1><p>${escapeHtml(desc)}</p><nav><a href="/">Home</a> | <a href="/catalog">Shop Now</a> | <a href="/contact">Contact Support</a></nav></main>`,
    };
  }

  if (pathname === '/contact') {
    const title = 'Contact & Customer Support | NEXORA Bangladesh';
    const desc = 'Reach NEXORA Bangladesh support for order tracking, manual payment verification help (bKash, Nagad, Rocket, Bank Transfer, COD), and seller onboarding.';
    const canonicalUrl = `${origin}/contact`;
    return {
      status: 200,
      title,
      description: desc,
      robots: 'index, follow',
      canonicalUrl,
      ogType: 'website',
      ldJson: {
        '@context': 'https://schema.org',
        '@graph': [
          baseOrg,
          { '@type': 'ContactPage', name: title, url: canonicalUrl, description: desc },
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
              { '@type': 'ListItem', position: 2, name: 'Contact', item: canonicalUrl },
            ],
          },
        ],
      },
      noscriptHtml: `<main><h1>Contact NEXORA Support</h1><p>${escapeHtml(desc)}</p><nav><a href="/">Home</a> | <a href="/catalog">Catalog</a> | <a href="/about">About NEXORA</a></nav></main>`,
    };
  }

  // Genuine 404 for unknown public routes (prevents Soft-404 duplicate homepages)
  return {
    status: 404,
    title: 'Page Not Found (404) | NEXORA Bangladesh',
    description: 'The requested page could not be found on NEXORA Bangladesh Marketplace.',
    robots: 'noindex, nofollow',
    canonicalUrl: `${origin}${pathname}`,
    ogType: 'website',
    ldJson: {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: 'Page Not Found (404) | NEXORA Bangladesh',
      url: `${origin}${pathname}`,
    },
    noscriptHtml: `<main><h1>Page Not Found (404)</h1><p>The page you requested does not exist.</p><nav><a href="/">Return to Homepage</a> | <a href="/catalog">Browse All Products</a></nav></main>`,
  };
}

function upsertMetaTag(html: string, pattern: RegExp, replacement: string): string {
  if (pattern.test(html)) {
    return html.replace(pattern, () => replacement);
  }
  return html.replace('</head>', () => `    ${replacement}\n  </head>`);
}

export function injectSeoIntoHtml(templateHtml: string, seo: PageSeoPayload): string {
  let html = templateHtml;
  const safeTitle = escapeHtml(seo.title);
  const safeDesc = escapeHtml(seo.description);
  const safeRobots = escapeHtml(seo.robots);
  const safeCanonical = escapeHtml(seo.canonicalUrl);
  const safeOgType = escapeHtml(seo.ogType);

  // Preserve exact Google Search Console verification tag untouched
  if (!html.includes('name="google-site-verification"')) {
    html = html.replace('</head>', () => `    ${GOOGLE_SITE_VERIFICATION_META}\n  </head>`);
  }

  html = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${safeTitle}</title>`);
  html = upsertMetaTag(
    html,
    /<meta\s+name="description"[\s\S]*?\/?>/i,
    `<meta name="description" content="${safeDesc}" />`
  );
  if (seo.keywords) {
    html = upsertMetaTag(
      html,
      /<meta\s+name="keywords"[\s\S]*?\/?>/i,
      `<meta name="keywords" content="${escapeHtml(seo.keywords)}" />`
    );
  }
  html = upsertMetaTag(
    html,
    /<meta\s+name="robots"[\s\S]*?\/?>/i,
    `<meta name="robots" content="${safeRobots}" />`
  );
  html = upsertMetaTag(
    html,
    /<link\s+rel="canonical"[\s\S]*?\/?>/i,
    `<link rel="canonical" href="${safeCanonical}" />`
  );
  html = upsertMetaTag(
    html,
    /<meta\s+property="og:site_name"[\s\S]*?\/?>/i,
    `<meta property="og:site_name" content="${escapeHtml(seo.siteName || 'NEXORA')}" />`
  );
  html = upsertMetaTag(
    html,
    /<meta\s+property="og:title"[\s\S]*?\/?>/i,
    `<meta property="og:title" content="${safeTitle}" />`
  );
  html = upsertMetaTag(
    html,
    /<meta\s+property="og:description"[\s\S]*?\/?>/i,
    `<meta property="og:description" content="${safeDesc}" />`
  );
  html = upsertMetaTag(
    html,
    /<meta\s+property="og:type"[\s\S]*?\/?>/i,
    `<meta property="og:type" content="${safeOgType}" />`
  );
  html = upsertMetaTag(
    html,
    /<meta\s+property="og:url"[\s\S]*?\/?>/i,
    `<meta property="og:url" content="${safeCanonical}" />`
  );
  html = upsertMetaTag(
    html,
    /<meta\s+name="twitter:title"[\s\S]*?\/?>/i,
    `<meta name="twitter:title" content="${safeTitle}" />`
  );
  html = upsertMetaTag(
    html,
    /<meta\s+name="twitter:description"[\s\S]*?\/?>/i,
    `<meta name="twitter:description" content="${safeDesc}" />`
  );
  const resolvedOgImage = seo.ogImage || `${CANONICAL_PRODUCTION_URL}/nexora-icon-512.png`;
  const safeImg = escapeHtml(resolvedOgImage);
  html = upsertMetaTag(
    html,
    /<meta\s+property="og:image"[\s\S]*?\/?>/i,
    `<meta property="og:image" content="${safeImg}" />`
  );
  html = upsertMetaTag(
    html,
    /<meta\s+name="twitter:card"[\s\S]*?\/?>/i,
    `<meta name="twitter:card" content="summary_large_image" />`
  );
  html = upsertMetaTag(
    html,
    /<meta\s+name="twitter:image"[\s\S]*?\/?>/i,
    `<meta name="twitter:image" content="${safeImg}" />`
  );

  const ldScript = `<script id="nexora-ld-json" type="application/ld+json">${safeJsonLd(seo.ldJson)}</script>`;
  if (/<script\s+id="nexora-ld-json"[\s\S]*?<\/script>/i.test(html)) {
    html = html.replace(/<script\s+id="nexora-ld-json"[\s\S]*?<\/script>/i, () => ldScript);
  } else {
    html = html.replace('</head>', () => `    ${ldScript}\n  </head>`);
  }

  const noscriptBlock = `<noscript id="nexora-seo-noscript">${seo.noscriptHtml}</noscript>`;
  html = html.replace(/<noscript\s+id="nexora-seo-noscript">[\s\S]*?<\/noscript>/i, '');
  if (/<div\s+id="root"><\/div>/i.test(html)) {
    html = html.replace(/<div\s+id="root"><\/div>/i, () => `${noscriptBlock}\n    <div id="root"></div>`);
  }

  return html;
}
