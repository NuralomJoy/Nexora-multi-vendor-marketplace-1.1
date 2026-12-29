import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flame,
  Grid,
  Headset,
  Layers,
  Mail,
  Megaphone,
  Package,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Store as StoreIcon,
  Truck,
  X,
} from 'lucide-react';
import type {
  AppView,
  Banner,
  Campaign,
  Category,
  HomepageSectionConfig,
  Product,
  Review,
  SiteSettings,
  Store,
} from '../types.ts';
import { apiFetch, formatBDT, getEffectivePrice, spaLinkHandler } from '../lib/api.ts';
import { type AppLanguage, getUiCopy, localizeSectionTitle } from '../lib/i18n.ts';
import { CategoryIcon, ProductVisual } from './ProductVisual.tsx';
import { ProductCard } from './ProductCard.tsx';
import { NexoraBrandMark } from './HeaderAndNav.tsx';
import nexoraBlueHero from '../assets/images/nexora_blue_hero_1797777072587.webp';
import nexoraSellerStudio from '../assets/images/nexora_seller_studio_1797314518780.webp';

interface HomeViewProps {
  categories: Category[];
  popularCategories?: Category[];
  categoriesLoading?: boolean;
  categoriesError?: string;
  onRetryCategories?: () => void;
  banners: Banner[];
  campaigns?: Campaign[];
  stores: Store[];
  products: Product[];
  stats?: { total_products: number; verified_count: number; awaiting_count: number };
  recentReviews: Review[];
  recentlyViewed: Product[];
  settings: SiteSettings;
  lang?: AppLanguage;
  wishlistIds: Set<number>;
  compareIds: Set<number>;
  onNavigate: (view: AppView) => void;
  onQuickView: (product: Product) => void;
  onAddToCart: (product: Product) => void;
  onBuyNow: (product: Product) => void;
  onToggleWishlist: (productId: number) => void;
  onToggleCompare: (product: Product) => void;
  onOpenAuthModal: (mode: 'register-seller') => void;
}

const DEFAULT_SECTIONS: HomepageSectionConfig[] = [
  { key: 'featured_products', label: 'Featured Products', enabled: true },
  { key: 'best_sellers', label: 'Best Sellers', enabled: true },
  { key: 'flash_sale', label: 'Flash Sale', enabled: true },
  { key: 'new_arrivals', label: 'New Arrivals', enabled: true },
  { key: 'recommended', label: 'Recommended Products', enabled: true },
  { key: 'trending', label: 'Trending Products', enabled: true },
  { key: 'top_rated', label: 'Top Rated Products', enabled: true },
  { key: 'special_offers', label: 'Special Offers', enabled: true },
  { key: 'featured_brands', label: 'Featured Brands', enabled: true },
  { key: 'popular_stores', label: 'Top Selling Stores', enabled: true },
];

const CATEGORY_TINTS = [
  'bg-[#FDECEF] dark:bg-rose-950/30 text-[#0755E9]',
  'bg-[#EAF2FF] dark:bg-blue-950/40 text-[#0755E9]',
  'bg-[#EEF2F7] dark:bg-slate-800 text-[#071B42]',
  'bg-[#FDF2F8] dark:bg-pink-950/30 text-[#0755E9]',
  'bg-[#FEF6E6] dark:bg-amber-950/30 text-[#071B42]',
  'bg-[#ECFDF5] dark:bg-emerald-950/30 text-[#0755E9]',
];

function isSafeCategoryImageUrl(url?: string): boolean {
  const clean = String(url || '').trim();
  if (!clean) return false;
  return (clean.startsWith('/') && !clean.startsWith('//')) || clean.startsWith('https://') || clean.startsWith('http://');
}

function CategoryCardVisual({ cat, tint }: { cat: Category; tint: string }) {
  const [imgFailed, setImgFailed] = useState(false);
  const hasImage = !imgFailed && isSafeCategoryImageUrl(cat.image_url);

  useEffect(() => {
    setImgFailed(false);
  }, [cat.image_url]);

  return (
    <div
      className={`w-14 h-14 rounded-2xl ${tint} flex items-center justify-center overflow-hidden group-hover:scale-110 transition-transform shadow-2xs`}
    >
      {hasImage ? (
        <img
          src={cat.image_url}
          alt={cat.name}
          loading="lazy"
          decoding="async"
          width={56}
          height={56}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <CategoryIcon name={cat.icon_name || 'Package'} className="w-6 h-6" />
      )}
    </div>
  );
}

interface HeroSectionProps {
  dealProduct: Product | null;
  primaryHeroLabel: string;
  secondaryHeroLabel: string;
  siteName: string;
  lang: AppLanguage;
  ui: ReturnType<typeof getUiCopy>;
  onNavigate: (view: AppView) => void;
  onBuyNow: (product: Product) => void;
}

const HeroSection = React.memo(function HeroSection({
  dealProduct,
  primaryHeroLabel,
  secondaryHeroLabel,
  siteName,
  lang,
  ui,
  onNavigate,
  onBuyNow,
}: HeroSectionProps) {
  const isBn = lang === 'bn';

  return (
    <section className="max-w-[1320px] mx-auto px-4 lg:px-6 pt-5 pb-6">
      <div className={`grid grid-cols-1 ${dealProduct ? 'lg:grid-cols-12' : ''} gap-5 items-stretch`}>
        {/* Futuristic Corporate Hero Card matching Design 3 */}
        <div
          className={`${
            dealProduct ? 'lg:col-span-8' : ''
          } relative rounded-3xl overflow-hidden bg-[#050D25] text-white min-h-[380px] sm:min-h-[420px] md:min-h-[460px] flex flex-col justify-between shadow-[0_24px_54px_-20px_rgba(5,13,37,0.8)] border border-white/10`}
        >
          <img
            src={nexoraBlueHero}
            alt={`${siteName} corporate business platform showcase`}
            width={1280}
            height={560}
            sizes="(max-width: 768px) 100vw, 880px"
            loading="eager"
            decoding="async"
            fetchPriority="high"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover object-right opacity-90"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#050D25]/98 via-[#0A1635]/90 to-transparent" />

          <div className="relative z-10 p-6 sm:p-10 md:p-12 max-w-xl flex flex-col justify-center flex-1">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#0866FF]/20 border border-[#00C8FF]/30 backdrop-blur-md mb-5 w-fit">
              <span className="w-2 h-2 rounded-full bg-[#00C8FF] animate-pulse" />
              <span className="font-display font-semibold text-xs tracking-wider uppercase text-[#00C8FF]">
                {isBn ? 'NEXORA-তে স্বাগতম' : 'Welcome to NEXORA'}
              </span>
            </div>

            <h1 className="font-display font-extrabold text-3xl sm:text-4xl md:text-[48px] leading-[1.08] tracking-tight text-balance">
              {isBn ? (
                <>
                  আপনার বিশ্বস্ত <span className="text-[#00C8FF]">অনলাইন বিজনেস পার্টনার।</span>
                </>
              ) : (
                <>
                  Your Trusted <span className="text-[#00C8FF]">Online Business Partner</span>
                </>
              )}
            </h1>

            <p className="text-sm sm:text-base text-[#A9B7D0] mt-4 leading-relaxed max-w-lg">
              {isBn
                ? 'NEXORA-এর সাথে কেনাকাটা, শিক্ষা এবং ব্যবসা পরিচালনা করুন — আপনার সকল প্রয়োজনের একটি পূর্ণাঙ্গ প্ল্যাটফর্ম।'
                : 'Shop, Learn and Grow with NEXORA – A complete platform for all your needs.'}
            </p>

            <div className="flex flex-wrap items-center gap-3.5 mt-7">
              <a
                href="/catalog"
                onClick={spaLinkHandler(() => onNavigate({ name: 'catalog' }))}
                className="px-7 min-h-[46px] rounded-full bg-[#0866FF] hover:bg-[#0752D0] text-white text-sm font-semibold shadow-lg shadow-[#0866FF]/40 transition-all whitespace-nowrap inline-flex items-center gap-2"
              >
                <span>{isBn ? 'আরও অনুসন্ধান করুন' : primaryHeroLabel}</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </a>
              <a
                href="/contact"
                onClick={spaLinkHandler(() => onNavigate({ name: 'contact' }))}
                className="px-6 min-h-[46px] rounded-full bg-[#0A1635]/80 hover:bg-[#0A1635] border border-white/20 text-white text-sm font-semibold transition-all whitespace-nowrap backdrop-blur-md inline-flex items-center"
              >
                {isBn ? 'যোগাযোগ করুন' : secondaryHeroLabel}
              </a>
            </div>
          </div>

          <div className="relative z-10 px-6 sm:px-10 pb-6 flex items-center justify-between text-xs text-[#A9B7D0]">
            <span className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              {isBn ? '৬৪ জেলায় নিরাপদ ডেলিভারি' : 'Secure Delivery Across 64 Districts'}
            </span>
            <span className="hidden sm:inline font-mono text-[#00C8FF]">BDT (৳) Transparent Pricing</span>
          </div>
        </div>

        {/* Optional Featured Deal Card */}
        {dealProduct && (
          <div className="lg:col-span-4 rounded-3xl bg-[#0A1635] border border-white/10 p-5 flex flex-col justify-between shadow-xl text-white">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="font-display font-bold text-sm text-white flex items-center gap-1.5">
                  <Flame className="w-4 h-4 text-[#00C8FF]" aria-hidden="true" />
                  <span>{ui.featuredDeal}</span>
                </span>
                {dealProduct.discount_percent > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-[#0866FF]/30 border border-[#00C8FF]/40 text-[#00C8FF] text-xs font-bold tabular-nums">
                    -{dealProduct.discount_percent}%
                  </span>
                )}
              </div>

              <a
                href={`/product/${encodeURIComponent(dealProduct.slug)}`}
                onClick={spaLinkHandler(() => onNavigate({ name: 'product', slug: dealProduct.slug }))}
                aria-label={`View ${dealProduct.name}`}
                className="w-full bg-white/5 rounded-2xl overflow-hidden aspect-[4/3] mb-3.5 p-3 block"
              >
                <ProductVisual
                  imageUrl={dealProduct.image_url}
                  title={dealProduct.name}
                  categorySlug={dealProduct.category_slug}
                  fit="contain"
                  priority
                  width={400}
                  height={300}
                  sizes="(max-width: 1024px) 92vw, 380px"
                  className="w-full h-full"
                />
              </a>

              <a
                href={`/product/${encodeURIComponent(dealProduct.slug)}`}
                onClick={spaLinkHandler(() => onNavigate({ name: 'product', slug: dealProduct.slug }))}
                className="font-display font-bold text-sm sm:text-base text-white text-left hover:text-[#00C8FF] line-clamp-2 transition-colors block"
              >
                {dealProduct.name}
              </a>
              <div className="mt-2 flex items-baseline gap-2.5">
                <span className="font-display font-extrabold text-xl text-[#00C8FF] tabular-nums">
                  {formatBDT(getEffectivePrice(dealProduct.selling_price, dealProduct.discount_percent))}
                </span>
                {dealProduct.discount_percent > 0 && (
                  <span className="text-xs text-[#A9B7D0] line-through tabular-nums">
                    {formatBDT(dealProduct.selling_price)}
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onBuyNow(dealProduct)}
              className="mt-4 w-full min-h-[42px] px-4 rounded-xl bg-[#0866FF] hover:bg-[#0752D0] text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer shadow-md"
            >
              {ui.buyNow}
            </button>
          </div>
        )}
      </div>

      {/* 4-Column Service Benefits Strip directly beneath Hero */}
      <div className="mt-4 bg-[#0A1635] border border-white/10 text-white rounded-2xl p-4 sm:px-6 shadow-xl grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        {[
          {
            icon: Truck,
            title: isBn ? 'দ্রুত ডেলিভারি' : 'Trusted Platform',
            sub: isBn ? 'সারা বাংলাদেশে' : '100% Secure Shopping',
          },
          {
            icon: ShieldCheck,
            title: isBn ? 'প্রশস্ত পণ্য পরিসর' : 'Wide Product Range',
            sub: isBn ? '৩০+ ক্যাটাগরি' : '30+ Product Categories',
          },
          {
            icon: Headset,
            title: isBn ? 'সেরা সাপোর্ট' : 'Best Support',
            sub: isBn ? 'সবসময় আপনার পাশে' : 'Customer Support',
          },
          {
            icon: RotateCcw,
            title: isBn ? 'বর্ধিষ্ণু কমিউনিটি' : 'Growing Community',
            sub: isBn ? 'কেনা-বেচা একসাথে' : 'Shop, Sell & Grow',
          },
        ].map((benefit) => (
          <div key={benefit.title} className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#0866FF]/20 border border-[#00C8FF]/30 text-[#00C8FF] flex items-center justify-center shrink-0">
              <benefit.icon className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="font-display font-bold text-xs sm:text-sm text-white truncate">
                {benefit.title}
              </p>
              <p className="text-[11px] sm:text-xs text-[#A9B7D0] truncate">
                {benefit.sub}
              </p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
});

export const HomeView = React.memo(function HomeView({
  categories,
  popularCategories,
  categoriesLoading = false,
  categoriesError = '',
  onRetryCategories,
  banners,
  campaigns = [],
  stores,
  products,
  stats,
  recentReviews,
  recentlyViewed,
  settings,
  lang = 'en',
  wishlistIds,
  compareIds,
  onNavigate,
  onQuickView,
  onAddToCart,
  onBuyNow,
  onToggleWishlist,
  onToggleCompare,
  onOpenAuthModal,
}: HomeViewProps) {
  const ui = getUiCopy(lang);
  const isBn = lang === 'bn';
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterSubmitting, setNewsletterSubmitting] = useState(false);
  const [newsletterMsg, setNewsletterMsg] = useState('');
  const [allCategoriesModalOpen, setAllCategoriesModalOpen] = useState(false);
  const [categorySearchTerm, setCategorySearchTerm] = useState('');

  const handleNewsletterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newsletterEmail.trim()) return;
    setNewsletterSubmitting(true);
    setNewsletterMsg('');
    try {
      await apiFetch('/newsletter', {
        method: 'POST',
        body: JSON.stringify({ email: newsletterEmail.trim() }),
      });
      setNewsletterMsg(isBn ? 'সফলভাবে নিউজলেটারে সাবস্ক্রাইব করা হয়েছে!' : 'Subscribed successfully to NEXORA newsletter!');
      setNewsletterEmail('');
    } catch (err) {
      setNewsletterMsg(err instanceof Error ? err.message : 'Unable to subscribe.');
    } finally {
      setNewsletterSubmitting(false);
    }
  };

  const dealProduct = useMemo(() => {
    if (settings.hero_deal_product_slug) {
      const found = products.find((p) => p.slug === settings.hero_deal_product_slug);
      if (found) return found;
    }
    return products.find((p) => p.discount_percent >= 10 && p.stock_qty > 0) || products[0] || null;
  }, [products, settings.hero_deal_product_slug]);

  const sectionsConfig = useMemo(() => {
    if (Array.isArray(settings.homepage_sections) && settings.homepage_sections.length > 0) {
      return settings.homepage_sections;
    }
    return DEFAULT_SECTIONS;
  }, [settings.homepage_sections]);

  const isSectionEnabled = useCallback(
    (key: string) => {
      const match = sectionsConfig.find((s) => s.key === key);
      return match ? match.enabled : true;
    },
    [sectionsConfig]
  );

  const popularCatsEnabled = settings.popular_categories_enabled !== false && isSectionEnabled('popular_categories');

  const featuredCats = useMemo(() => {
    if (!popularCatsEnabled) return [];
    if (Array.isArray(popularCategories)) {
      return popularCategories.slice(0, 10);
    }
    const rawLimit = Number(settings.popular_categories_limit ?? 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(10, Math.max(1, Math.floor(rawLimit))) : 10;
    const autoRank = settings.popular_categories_auto_rank !== false;
    const visible = categories.filter((c) => Number(c.is_visible ?? 1) === 1);

    if (autoRank) {
      const withProducts = visible.filter((c) => Number(c.product_count || 0) > 0);
      const pool = withProducts.length > 0 ? withProducts : visible;
      return pool
        .sort((a, b) => {
          const countDiff = Number(b.product_count || 0) - Number(a.product_count || 0);
          if (countDiff !== 0) return countDiff;
          const featDiff = Number(b.is_featured || 0) - Number(a.is_featured || 0);
          if (featDiff !== 0) return featDiff;
          const sortDiff = Number(a.sort_order || 0) - Number(b.sort_order || 0);
          if (sortDiff !== 0) return sortDiff;
          const nameDiff = String(a.name || '').localeCompare(String(b.name || ''));
          if (nameDiff !== 0) return nameDiff;
          return Number(a.id || 0) - Number(b.id || 0);
        })
        .slice(0, limit);
    }
    const featured = visible.filter((c) => Number(c.is_featured || 0) === 1);
    const pool = featured.length > 0 ? featured : visible;
    return pool
      .sort(
        (a, b) =>
          Number(a.sort_order || 0) - Number(b.sort_order || 0) ||
          Number(b.product_count || 0) - Number(a.product_count || 0) ||
          Number(a.id || 0) - Number(b.id || 0)
      )
      .slice(0, limit);
  }, [popularCatsEnabled, popularCategories, categories, settings.popular_categories_auto_rank, settings.popular_categories_limit]);

  const uniqueCategoryCount = useMemo(() => {
    const ids = new Set<number>();
    for (const c of categories) {
      if (c && Number.isInteger(c.id)) ids.add(c.id);
    }
    return ids.size;
  }, [categories]);

  const trendingProducts = useMemo(() => products.filter((p) => p.is_trending === 1 || p.is_flash_sale === 1).slice(0, 8), [products]);
  const bestSellers = useMemo(() => products.filter((p) => p.is_best_seller === 1).slice(0, 8), [products]);
  const newArrivals = useMemo(() => products.filter((p) => p.is_new_arrival === 1).slice(0, 8), [products]);
  const specialOffers = useMemo(() => products.filter((p) => p.discount_percent >= 15).slice(0, 8), [products]);

  return (
    <div className="space-y-10 pb-16">
      {/* Hero Section */}
      <HeroSection
        dealProduct={dealProduct}
        primaryHeroLabel={settings.hero_cta_primary_label || (isBn ? 'আরও অনুসন্ধান করুন' : 'Explore More')}
        secondaryHeroLabel={settings.hero_cta_secondary_label || (isBn ? 'যোগাযোগ করুন' : 'Contact Us')}
        siteName={settings.site_name || 'NEXORA'}
        lang={lang}
        ui={ui}
        onNavigate={onNavigate}
        onBuyNow={onBuyNow}
      />

      {/* Popular Categories Showcase */}
      {popularCatsEnabled && (featuredCats.length > 0 || categoriesLoading || Boolean(categoriesError)) && (
        <section className="max-w-[1320px] mx-auto px-4 lg:px-6" aria-label={isBn ? 'জনপ্রিয় ক্যাটাগরি' : 'Popular Categories'}>
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="font-display font-extrabold text-xl sm:text-2xl text-[#17233C] dark:text-white tracking-tight">
                {isBn ? 'জনপ্রিয় ক্যাটাগরি' : 'Popular Categories'}
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400 mt-0.5">
                {isBn ? 'আমাদের শীর্ষ ক্যাটাগরিগুলো ব্রাউজ করুন' : 'Explore our top categories'}
              </p>
            </div>
            <div className="flex items-center gap-3">
              {categories.length > 0 && (
                <button
                  type="button"
                  onClick={() => setAllCategoriesModalOpen(true)}
                  className="text-xs sm:text-sm font-bold text-white bg-[#0755E9] hover:bg-[#0645D9] px-3.5 py-1.5 rounded-xl shadow-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Grid className="w-4 h-4" />
                  <span>{isBn ? 'সকল ক্যাটাগরি' : 'All Categories'}</span>
                </button>
              )}
              <a
                href="/catalog"
                onClick={spaLinkHandler(() => onNavigate({ name: 'catalog' }))}
                className="text-xs sm:text-sm font-semibold text-[#0755E9] dark:text-blue-400 hover:underline inline-flex items-center gap-1"
              >
                <span>{ui.viewAll}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          {featuredCats.length === 0 && categoriesLoading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-5 xl:grid-cols-10 gap-3.5" aria-busy="true">
              {Array.from({ length: 10 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-28 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 animate-pulse"
                />
              ))}
            </div>
          ) : featuredCats.length === 0 && categoriesError ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="text-center sm:text-left">
                <p className="text-sm font-bold text-[#17233C] dark:text-white">
                  {isBn ? 'ক্যাটাগরিগুলো লোড করা যায়নি' : 'Unable to load categories right now'}
                </p>
                <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
                  {categoriesError}
                </p>
              </div>
              {onRetryCategories && (
                <button
                  type="button"
                  onClick={onRetryCategories}
                  className="min-h-[40px] px-4 rounded-xl bg-[#0755E9] hover:bg-[#1746A2] text-white text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{isBn ? 'আবার চেষ্টা করুন' : 'Retry'}</span>
                </button>
              )}
            </div>
          ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-5 xl:grid-cols-10 gap-3.5">
            {featuredCats.map((cat, idx) => (
              <a
                key={cat.id}
                href={`/category/${encodeURIComponent(cat.slug)}`}
                onClick={spaLinkHandler(() => onNavigate({ name: 'catalog', category: cat.slug }))}
                className="group p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 hover:border-[#0755E9] dark:hover:border-blue-500 text-center flex flex-col items-center justify-center gap-3 transition-all duration-300 hover:shadow-lg hover:-translate-y-1"
              >
                <CategoryCardVisual cat={cat} tint={CATEGORY_TINTS[idx % CATEGORY_TINTS.length]} />
                <div className="min-w-0 w-full">
                  <p className="font-display font-bold text-xs sm:text-[13px] text-[#17233C] dark:text-white truncate group-hover:text-[#0755E9]">
                    {cat.name}
                  </p>
                  <p className="text-[10px] text-[#64748B] dark:text-slate-400 mt-0.5 tabular-nums">
                    {cat.product_count} {isBn ? 'পণ্য' : cat.product_count === 1 ? 'Product' : 'Products'}
                  </p>
                </div>
              </a>
            ))}
          </div>
          )}
        </section>
      )}

      {/* Featured / Trending Products Showcase */}
      {isSectionEnabled('featured_products') && trendingProducts.length > 0 && (
        <section className="max-w-[1320px] mx-auto px-4 lg:px-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="font-display font-extrabold text-xl sm:text-2xl text-[#17233C] dark:text-white tracking-tight flex items-center gap-2">
                <Flame className="w-5 h-5 text-rose-500 fill-rose-500" />
                <span>{isBn ? 'ট্রেন্ডিং পণ্যসমূহ' : 'Trending Products'}</span>
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400 mt-0.5">
                {isBn ? 'বর্তমান সপ্তাহের সবচেয়ে জনপ্রিয় ও ট্রেন্ডিং পণ্য' : 'Most popular products right now'}
              </p>
            </div>
            <a
              href="/catalog?flag=trending"
              onClick={spaLinkHandler(() => onNavigate({ name: 'catalog', flag: 'trending' }))}
              className="text-xs sm:text-sm font-semibold text-[#0755E9] dark:text-blue-400 hover:underline inline-flex items-center gap-1"
            >
              <span>{ui.viewAll}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
            {trendingProducts.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                lang={lang}
                isWished={wishlistIds.has(p.id)}
                isCompared={compareIds.has(p.id)}
                onOpenProduct={(slug) => onNavigate({ name: 'product', slug })}
                onOpenBrand={(brand) => onNavigate({ name: 'catalog', brand })}
                onQuickView={onQuickView}
                onAddToCart={onAddToCart}
                onToggleWishlist={onToggleWishlist}
                onToggleCompare={onToggleCompare}
              />
            ))}
          </div>
        </section>
      )}

      {/* Best Sellers */}
      {isSectionEnabled('best_sellers') && bestSellers.length > 0 && (
        <section className="max-w-[1320px] mx-auto px-4 lg:px-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="font-display font-extrabold text-xl sm:text-2xl text-[#17233C] dark:text-white tracking-tight flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-amber-500" />
                <span>{isBn ? 'বেস্ট সেলার পণ্য' : 'Best Sellers'}</span>
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400 mt-0.5">
                {isBn ? 'গ্রাহকদের পছন্দের সেরা বিক্রীত পণ্যসমূহ' : 'Top rated items chosen by buyers'}
              </p>
            </div>
            <a
              href="/catalog?flag=best"
              onClick={spaLinkHandler(() => onNavigate({ name: 'catalog', flag: 'best' }))}
              className="text-xs sm:text-sm font-semibold text-[#0755E9] dark:text-blue-400 hover:underline inline-flex items-center gap-1"
            >
              <span>{ui.viewAll}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
            {bestSellers.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                lang={lang}
                isWished={wishlistIds.has(p.id)}
                isCompared={compareIds.has(p.id)}
                onOpenProduct={(slug) => onNavigate({ name: 'product', slug })}
                onOpenBrand={(brand) => onNavigate({ name: 'catalog', brand })}
                onQuickView={onQuickView}
                onAddToCart={onAddToCart}
                onToggleWishlist={onToggleWishlist}
                onToggleCompare={onToggleCompare}
              />
            ))}
          </div>
        </section>
      )}

      {/* Why Choose NEXORA? Section matching Design 3 */}
      <section className="defer-section max-w-[1320px] mx-auto px-4 lg:px-6">
        <div className="rounded-3xl bg-[#050D25] text-white p-8 sm:p-12 relative overflow-hidden shadow-2xl border border-white/10">
          <div className="absolute inset-0 bg-gradient-to-r from-[#0866FF]/15 via-transparent to-[#00C8FF]/10 pointer-events-none" />
          <div className="relative z-10 max-w-2xl mb-8 space-y-2">
            <span className="text-xs font-bold uppercase tracking-wider text-[#00C8FF]">
              {isBn ? 'কেন NEXORA বেছে নেবেন?' : 'Why Choose NEXORA?'}
            </span>
            <h2 className="font-display font-extrabold text-2xl sm:text-3xl text-white">
              {isBn ? 'আপনার ব্যবসার বিশ্বস্ত ডিজিটাল সঙ্গী' : 'Your Trusted Digital Commerce Ecosystem'}
            </h2>
            <p className="text-sm text-[#A9B7D0]">
              {isBn
                ? 'যাচাইকৃত সেলার, নিরাপদ পেমেন্ট এবং দ্রুততম কুরিয়ার ডেলিভারি নিয়ে গঠিত বাংলাদেশের শীর্ষস্থানীয় মার্কেটপ্লেস।'
                : 'Verified sellers, secure bKash/Nagad transactions, and reliable nationwide delivery.'}
            </p>
          </div>

          <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[
              {
                icon: BadgeCheck,
                title: isBn ? 'যাচাইকৃত সেলার' : 'Verified Sellers',
                desc: isBn ? '১০০% বিশ্বস্ত ও নিবন্ধিত মার্চেন্ট' : '100% genuine merchants across Bangladesh',
              },
              {
                icon: ShieldCheck,
                title: isBn ? 'নিরাপদ পেমেন্ট' : 'Secure Payments',
                desc: isBn ? 'bKash, Nagad, Rocket ও ক্যাশ অন ডেলিভারি' : 'bKash, Nagad, Rocket & COD verification',
              },
              {
                icon: Truck,
                title: isBn ? 'নির্ভরযোগ্য ডেলিভারি' : 'Reliable Delivery',
                desc: isBn ? 'দ্রুততম সময়ে হোম ডেলিভারি' : 'Fast doorstep parcel dispatch',
              },
              {
                icon: Sparkles,
                title: isBn ? 'সাশ্রয়ী মূল্য' : 'Competitive Prices',
                desc: isBn ? 'সেরা দামে সেরা মানের পণ্য' : 'Best market value with direct deals',
              },
              {
                icon: Package,
                title: isBn ? 'সহজ অর্ডার ও ট্র্যাকিং' : 'Easy Ordering',
                desc: isBn ? 'রিয়েল-টাইম অর্ডার স্ট্যাটাস ট্র্যাকিং' : 'Real-time order tracking & status updates',
              },
              {
                icon: Headset,
                title: isBn ? 'ডেডিকেটেড কাস্টমার সাপোর্ট' : 'Dedicated Support',
                desc: isBn ? 'সপ্তাহের ৬ দিন হটলাইন সেবা' : 'Responsive customer service team',
              },
            ].map((item, idx) => (
              <div
                key={idx}
                className="p-5 rounded-2xl bg-[#0A1635]/80 border border-white/10 hover:border-[#0866FF] transition-colors space-y-2 backdrop-blur-md"
              >
                <div className="w-10 h-10 rounded-xl bg-[#0866FF]/20 text-[#00C8FF] flex items-center justify-center">
                  <item.icon className="w-5 h-5" />
                </div>
                <h3 className="font-display font-bold text-sm text-white">{item.title}</h3>
                <p className="text-xs text-[#A9B7D0] leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Become a Seller Section */}
      {settings.seller_registration_enabled !== false && (
        <section className="defer-section max-w-[1320px] mx-auto px-4 lg:px-6">
          <div className="rounded-3xl overflow-hidden bg-gradient-to-r from-[#050D25] via-[#0866FF]/25 to-[#0A1635] border border-white/10 p-8 sm:p-12 text-white flex flex-col lg:flex-row items-center justify-between gap-8 shadow-2xl">
            <div className="space-y-3 max-w-xl">
              <span className="px-3 py-1 rounded-full bg-[#0866FF]/30 border border-[#00C8FF]/40 text-[#00C8FF] text-xs font-bold uppercase tracking-wider">
                {isBn ? 'মার্চেন্ট হোন' : 'Seller Recruitment'}
              </span>
              <h2 className="font-display font-extrabold text-2xl sm:text-4xl text-white">
                {isBn ? 'NEXORA-র সাথে আপনার ব্যবসা বাড়ান' : 'Grow Your Business with NEXORA'}
              </h2>
              <p className="text-sm sm:text-base text-[#A9B7D0] leading-relaxed">
                {isBn
                  ? 'অনলাইনে বিক্রি শুরু করুন, সারা দেশের হাজারো গ্রাহকের কাছে পৌঁছান এবং আমাদের শক্তিশালী মার্কেটপ্লেসের সাথে আপনার ব্যবসা প্রসারিত করুন।'
                  : 'Start selling online, reach more customers and grow your business with our marketplace.'}
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => onOpenAuthModal('register-seller')}
                  className="px-7 min-h-[46px] rounded-full bg-[#0866FF] hover:bg-[#0752D0] text-white text-sm font-semibold shadow-lg shadow-[#0866FF]/40 transition-all cursor-pointer inline-flex items-center gap-2"
                >
                  <span>{ui.becomeSeller}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="w-full lg:w-96 rounded-2xl overflow-hidden shadow-2xl border border-white/10 shrink-0">
              <img
                src={nexoraSellerStudio}
                alt="NEXORA Seller Studio dashboard preview"
                width={500}
                height={320}
                loading="lazy"
                decoding="async"
                className="w-full h-auto object-cover hover:scale-105 transition-transform duration-500"
              />
            </div>
          </div>
        </section>
      )}

      {/* Marketplace Live Metrics Section (verified live counts only) */}
      <section className="defer-section max-w-[1320px] mx-auto px-4 lg:px-6">
        <div className="rounded-3xl bg-[#050D25] border border-white/10 p-8 sm:p-10 grid grid-cols-2 lg:grid-cols-4 gap-6 text-center text-white shadow-xl">
          {[
            {
              label: isBn ? 'অনুমোদিত পণ্য' : 'Approved Products',
              value: (stats?.total_products ?? products.length).toLocaleString('en-US'),
            },
            {
              label: isBn ? 'পণ্য ক্যাটাগরি' : 'Product Categories',
              value: categories.length.toLocaleString('en-US'),
            },
            {
              label: isBn ? 'সক্রিয় সেলার স্টোর' : 'Active Seller Stores',
              value: stores.length.toLocaleString('en-US'),
            },
            {
              label: isBn ? 'ডেলিভারি জেলা' : 'Districts Covered',
              value: '64',
            },
          ].map((stat) => (
            <div key={stat.label} className="p-4 rounded-2xl bg-white/5 border border-white/5">
              <p className="font-display font-extrabold text-3xl sm:text-4xl text-[#00C8FF] tabular-nums">{stat.value}</p>
              <p className="text-xs sm:text-sm text-[#A9B7D0] mt-1 font-medium">{stat.label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Testimonials */}
      {recentReviews.length > 0 && (
        <section className="defer-section max-w-[1320px] mx-auto px-4 lg:px-6">
          <div className="text-center max-w-xl mx-auto mb-8 space-y-2">
            <h2 className="font-display font-extrabold text-2xl sm:text-3xl text-[#17233C] dark:text-white">
              {isBn ? 'গ্রাহকদের মতামত' : 'Customer Testimonials'}
            </h2>
            <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400">
              {isBn ? 'আমাদের সন্তুষ্ট গ্রাহকদের বাস্তব অভিজ্ঞতা ও রিভিউ' : 'Real reviews from verified shoppers across Bangladesh'}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {recentReviews.slice(0, 3).map((rev) => (
              <div
                key={rev.id}
                className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 shadow-sm flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center gap-1 text-amber-400">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Star
                        key={i}
                        className={`w-4 h-4 ${i < rev.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-200 dark:text-slate-700'}`}
                      />
                    ))}
                  </div>
                  <p className="text-xs sm:text-sm text-[#17233C] dark:text-slate-200 leading-relaxed italic">
                    "{rev.comment}"
                  </p>
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-[#E4E7EC] dark:border-slate-800 text-xs">
                  <div>
                    <p className="font-display font-bold text-[#17233C] dark:text-white">{rev.user_name}</p>
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400">{rev.product_name || 'Verified Purchase'}</p>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-semibold text-[10px]">
                    Verified
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Newsletter Section matching Design 3 */}
      <section className="defer-section max-w-[1320px] mx-auto px-4 lg:px-6">
        <div className="rounded-3xl bg-[#050D25] border border-white/10 p-8 sm:p-12 text-center text-white relative overflow-hidden shadow-2xl">
          <div className="absolute inset-0 bg-gradient-to-r from-[#0866FF]/20 via-transparent to-[#00C8FF]/15 pointer-events-none" />
          <div className="relative z-10 max-w-xl mx-auto space-y-4">
            <h2 className="font-display font-extrabold text-2xl sm:text-3xl text-white">
              {isBn ? 'বিশেষ অফার ও আপডেটের জন্য সাবস্ক্রাইব করুন' : 'Subscribe to Our Newsletter'}
            </h2>
            <p className="text-xs sm:text-sm text-[#A9B7D0]">
              {isBn
                ? 'নতুন পণ্য, ডিসকাউন্ট কুপন এবং ফ্ল্যাশ সেল সম্পর্কে সবার আগে জানতে আপনার ইমেইল দিন।'
                : 'Get notified about new product arrivals, exclusive discount coupons, and flash sales.'}
            </p>

            <form onSubmit={handleNewsletterSubmit} className="flex flex-col sm:flex-row gap-3 max-w-md mx-auto pt-2">
              <input
                type="email"
                required
                value={newsletterEmail}
                onChange={(e) => setNewsletterEmail(e.target.value)}
                placeholder={isBn ? 'আপনার ইমেইল ঠিকানা...' : 'Enter your email address...'}
                className="flex-1 px-4 min-h-[44px] rounded-full bg-[#0A1635] border border-white/20 text-sm text-white placeholder-[#A9B7D0] focus:outline-none focus:border-[#0866FF]"
              />
              <button
                type="submit"
                disabled={newsletterSubmitting}
                className="px-7 min-h-[44px] rounded-full bg-[#0866FF] hover:bg-[#0752D0] text-white text-xs sm:text-sm font-semibold whitespace-nowrap cursor-pointer shadow-lg shadow-[#0866FF]/40 transition-all disabled:opacity-50"
              >
                {newsletterSubmitting ? (isBn ? 'সাবস্ক্রাইব হচ্ছে...' : 'Subscribing...') : isBn ? 'সাবস্ক্রাইব' : 'Subscribe'}
              </button>
            </form>
            {newsletterMsg && <p className="text-xs text-emerald-400 font-medium pt-1">{newsletterMsg}</p>}
          </div>
        </div>
      </section>

      {/* All Categories Interactive Modal */}
      {allCategoriesModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-[#04123D]/70 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
          onClick={() => setAllCategoriesModalOpen(false)}
        >
          <div
            className="relative w-full max-w-4xl rounded-3xl bg-white dark:bg-slate-900 shadow-2xl border border-[#E4E7EC] dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="p-4 sm:p-6 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between gap-4 bg-[#F8FAFC] dark:bg-slate-800/50">
              <div>
                <h3 className="font-display font-extrabold text-lg sm:text-xl text-[#101828] dark:text-white flex items-center gap-2">
                  <Layers className="w-5 h-5 text-[#0755E9]" />
                  <span>
                    {isBn
                      ? `সকল ক্যাটাগরি (${uniqueCategoryCount}টি)`
                      : `All Categories (${uniqueCategoryCount} Available)`}
                  </span>
                </h3>
                <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
                  {isBn ? 'আপনার পছন্দের ক্যাটাগরি বেছে নিন এবং কেনাকাটা শুরু করুন' : 'Explore all available product categories in NEXORA marketplace'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAllCategoriesModalOpen(false)}
                aria-label="Close modal"
                className="w-9 h-9 rounded-full bg-white dark:bg-slate-800 text-[#101828] dark:text-slate-200 hover:bg-[#0755E9] hover:text-white flex items-center justify-center shadow-xs transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search & Filter Toolbar */}
            <div className="p-4 sm:px-6 border-b border-[#E4E7EC] dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#98A2B3]" />
                <input
                  type="text"
                  value={categorySearchTerm}
                  onChange={(e) => setCategorySearchTerm(e.target.value)}
                  placeholder={isBn ? 'ক্যাটাগরি খুঁজুন (যেমন Electronics, Fashion)...' : 'Search categories by name...'}
                  className="w-full min-h-[44px] bg-[#F8FAFC] dark:bg-slate-800 pl-10 pr-3.5 text-xs sm:text-sm text-[#101828] dark:text-slate-100 placeholder:text-[#98A2B3] rounded-xl border border-[#D0D5DD] dark:border-slate-700 focus:outline-none focus:border-[#0755E9]"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setAllCategoriesModalOpen(false);
                  onNavigate({ name: 'catalog' });
                }}
                className="min-h-[44px] px-4 rounded-xl bg-[#0755E9]/10 dark:bg-blue-950/40 text-[#0755E9] dark:text-blue-400 hover:bg-[#0755E9] hover:text-white text-xs font-bold transition-colors shrink-0 cursor-pointer"
              >
                {isBn ? 'সব পণ্য দেখুন' : 'View All Products'}
              </button>
            </div>

            {/* Categories Grid (2 cols on mobile, 4-6 cols on desktop) */}
            {(() => {
              const uniqueMap = new Map<number, typeof categories[number]>();
              for (const c of categories) {
                if (c && Number.isInteger(c.id) && !uniqueMap.has(c.id)) {
                  uniqueMap.set(c.id, c);
                }
              }
              const uniqueCats = Array.from(uniqueMap.values());
              const query = categorySearchTerm.trim().toLowerCase();
              const filteredCats = uniqueCats.filter((c) => {
                if (!query) return true;
                const parentName = c.parent_id ? uniqueMap.get(c.parent_id)?.name || '' : '';
                return (
                  c.name.toLowerCase().includes(query) ||
                  c.slug.toLowerCase().includes(query) ||
                  parentName.toLowerCase().includes(query)
                );
              });

              if (filteredCats.length === 0) {
                return (
                  <div className="p-10 sm:p-14 text-center flex flex-col items-center justify-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-[#F2F6FC] dark:bg-slate-800 flex items-center justify-center text-[#0755E9]">
                      <Search className="w-5 h-5" />
                    </div>
                    <p className="font-display font-bold text-sm text-[#17233C] dark:text-white">
                      {isBn
                        ? `"${categorySearchTerm.trim()}" এর জন্য কোনো ক্যাটাগরি পাওয়া যায়নি`
                        : `No categories found for "${categorySearchTerm.trim()}"`}
                    </p>
                    <p className="text-xs text-[#64748B] dark:text-slate-400">
                      {isBn ? 'অন্য একটি নাম দিয়ে খুঁজুন অথবা সব ক্যাটাগরি দেখুন।' : 'Try another keyword or clear your search to view all categories.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setCategorySearchTerm('')}
                      className="mt-1 min-h-[38px] px-4 rounded-xl bg-[#0755E9] hover:bg-[#1746A2] text-white text-xs font-bold transition-colors cursor-pointer"
                    >
                      {isBn ? 'সার্চ মুছে ফেলুন' : 'Clear Search'}
                    </button>
                  </div>
                );
              }

              return (
                <div className="p-4 sm:p-6 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5">
                  {filteredCats.map((cat, idx) => {
                    const parentCat = cat.parent_id ? uniqueMap.get(cat.parent_id) : undefined;
                    return (
                      <a
                        key={cat.id}
                        href={`/category/${encodeURIComponent(cat.slug)}`}
                        onClick={spaLinkHandler(() => {
                          setAllCategoriesModalOpen(false);
                          onNavigate({ name: 'catalog', category: cat.slug });
                        })}
                        className="group p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 hover:border-[#0755E9] dark:hover:border-blue-500 hover:bg-blue-50/20 dark:hover:bg-blue-950/20 text-center flex flex-col items-center justify-center gap-2.5 transition-all duration-200 hover:shadow-md cursor-pointer"
                      >
                        <CategoryCardVisual cat={cat} tint={CATEGORY_TINTS[idx % CATEGORY_TINTS.length]} />
                        <div className="min-w-0 w-full">
                          {parentCat && (
                            <p className="text-[10px] font-medium text-[#0755E9] dark:text-blue-400 truncate mb-0.5">
                              {parentCat.name}
                            </p>
                          )}
                          <p className="font-display font-bold text-xs text-[#17233C] dark:text-white truncate group-hover:text-[#0755E9]">
                            {cat.name}
                          </p>
                          <p className="text-[10px] text-[#64748B] dark:text-slate-400 mt-0.5 tabular-nums">
                            {cat.product_count} {isBn ? 'পণ্য' : cat.product_count === 1 ? 'Product' : 'Products'}
                          </p>
                        </div>
                      </a>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
});
