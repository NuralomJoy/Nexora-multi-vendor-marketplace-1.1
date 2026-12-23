import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Filter,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Truck,
  X,
} from 'lucide-react';
import type { AppView, Category, Product } from '../types.ts';
import { apiFetch, formatBDT, spaLinkHandler } from '../lib/api.ts';
import { type AppLanguage, getUiCopy, localizeSectionTitle } from '../lib/i18n.ts';
import { realtimeClient } from '../lib/realtime.ts';
import { ProductCard } from './ProductCard.tsx';
import { CategoryIcon } from './ProductVisual.tsx';
import nexoraTechPromo from '../assets/images/nexora_tech_promo_1797777071859.webp';

interface CatalogViewProps {
  categories: Category[];
  initialCategory?: string;
  initialBrand?: string;
  initialQuery?: string;
  initialFlag?: string;
  initialStore?: string;
  lang?: AppLanguage;
  wishlistIds: Set<number>;
  compareIds: Set<number>;
  onNavigate: (view: AppView) => void;
  onBack?: () => void;
  onQuickView: (product: Product) => void;
  onAddToCart: (product: Product) => void;
  onToggleWishlist: (productId: number) => void;
  onToggleCompare: (product: Product) => void;
}

interface SubcategoryFacet {
  name: string;
  product_count: number;
  sample_image: string;
}

interface SellerFacet {
  slug: string;
  name: string;
  product_count: number;
}

export function CatalogView({
  categories,
  initialCategory = '',
  initialBrand = '',
  initialQuery = '',
  initialFlag = '',
  initialStore = '',
  lang = 'en',
  wishlistIds,
  compareIds,
  onNavigate,
  onBack,
  onQuickView,
  onAddToCart,
  onToggleWishlist,
  onToggleCompare,
}: CatalogViewProps) {
  const ui = getUiCopy(lang);
  const [categorySlug, setCategorySlug] = useState(initialCategory);
  const [subcategory, setSubcategory] = useState('');
  const [query, setQuery] = useState(initialQuery);
  const [flag, setFlag] = useState(initialFlag);
  const [selectedBrands, setSelectedBrands] = useState<string[]>(() => (initialBrand ? [initialBrand] : []));
  const [sellerSlug, setSellerSlug] = useState(initialStore);
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [minRating, setMinRating] = useState('');
  const [minDiscount, setMinDiscount] = useState('');
  const [inStock, setInStock] = useState(false);
  const [freeDelivery, setFreeDelivery] = useState(false);
  const [condition, setCondition] = useState('');
  const [sort, setSort] = useState('recommended');
  const [page, setPage] = useState(1);

  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [showAllSideCats, setShowAllSideCats] = useState(false);

  const [products, setProducts] = useState<Product[]>([]);
  const [availableBrands, setAvailableBrands] = useState<string[]>([]);
  const [subcategories, setSubcategories] = useState<SubcategoryFacet[]>([]);
  const [sellers, setSellers] = useState<SellerFacet[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    setCategorySlug(initialCategory);
    setSubcategory('');
    setQuery(initialQuery);
    setFlag(initialFlag);
    setSelectedBrands(initialBrand ? [initialBrand] : []);
    setSellerSlug(initialStore);
    setMinPrice('');
    setMaxPrice('');
    setMinRating('');
    setMinDiscount('');
    setInStock(false);
    setFreeDelivery(false);
    setCondition('');
    setSort('recommended');
    setPage(1);
  }, [initialCategory, initialBrand, initialQuery, initialFlag, initialStore]);

  const buildCatalogQuery = useCallback(() => {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (categorySlug) params.set('category', categorySlug);
    if (subcategory) params.set('subcategory', subcategory);
    if (selectedBrands.length > 0) params.set('brand', selectedBrands.join(','));
    if (sellerSlug) params.set('store', sellerSlug);
    if (flag) params.set('flag', flag);
    if (minPrice) params.set('minPrice', minPrice);
    if (maxPrice) params.set('maxPrice', maxPrice);
    if (minRating) params.set('minRating', minRating);
    if (minDiscount) params.set('minDiscount', minDiscount);
    if (inStock) params.set('inStock', '1');
    if (freeDelivery) params.set('freeDelivery', '1');
    if (condition) params.set('condition', condition);
    params.set('sort', sort);
    params.set('page', String(page));
    params.set('limit', '20');
    return params.toString();
  }, [
    query,
    categorySlug,
    subcategory,
    selectedBrands,
    sellerSlug,
    flag,
    minPrice,
    maxPrice,
    minRating,
    minDiscount,
    inStock,
    freeDelivery,
    condition,
    sort,
    page,
  ]);

  const silentReloadRef = useRef<() => Promise<void>>(async () => {});

  const fetchCatalogProducts = useCallback(
    async (silent = false, signal?: AbortSignal) => {
      if (!silent) {
        setLoading(true);
        setLoadError('');
      }
      try {
        const res = await apiFetch<{
          items: Product[];
          total: number;
          totalPages: number;
          brands: string[];
          subcategories: SubcategoryFacet[];
          sellers: SellerFacet[];
        }>(`/products?${buildCatalogQuery()}`, {
          cacheMode: silent ? 'no-store' : 'default',
          signal,
        });
        if (signal?.aborted) return;
        setProducts(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
        setAvailableBrands(res.brands);
        setSubcategories(res.subcategories || []);
        setSellers(res.sellers || []);
        setLoadError('');
      } catch (err) {
        if (!signal?.aborted && !silent) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load products right now.');
        }
      } finally {
        if (!silent && !signal?.aborted) setLoading(false);
      }
    },
    [buildCatalogQuery]
  );

  silentReloadRef.current = () => fetchCatalogProducts(true);

  useEffect(() => {
    const controller = new AbortController();
    void fetchCatalogProducts(false, controller.signal);
    return () => {
      controller.abort();
    };
  }, [fetchCatalogProducts]);

  useEffect(() => {
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleReload = () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        silentReloadRef.current().catch(() => {});
      }, 250);
    };

    const unsubscribe = realtimeClient.subscribe((msg) => {
      if (msg.type === 'product:updated') {
        const prod = msg.payload?.product as Product | undefined;
        if (prod) {
          setProducts((prev) =>
            prod.status === 'approved' || prod.status === 'published'
              ? prev.map((p) => (p.id === prod.id ? prod : p))
              : prev.filter((p) => p.id !== prod.id)
          );
        }
        scheduleReload();
      } else if (msg.type === 'product:deleted') {
        const deletedId = Number(msg.payload?.id);
        if (deletedId) {
          setProducts((prev) => prev.filter((p) => p.id !== deletedId));
        }
        scheduleReload();
      } else if (
        msg.type === 'product:created' ||
        msg.type === 'category:changed' ||
        msg.type === 'store:changed' ||
        msg.type === 'reconnected'
      ) {
        scheduleReload();
      }
    });
    return () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      unsubscribe();
    };
  }, []);

  const activeCategory = categories.find((c) => c.slug === categorySlug);

  const resetFilters = () => {
    setSubcategory('');
    setQuery('');
    setFlag('');
    setSelectedBrands([]);
    setSellerSlug('');
    setMinPrice('');
    setMaxPrice('');
    setMinRating('');
    setMinDiscount('');
    setInStock(false);
    setFreeDelivery(false);
    setCondition('');
    setSort('recommended');
    setPage(1);
  };

  const toggleBrand = (b: string) => {
    setSelectedBrands((prev) => (prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]));
    setPage(1);
  };

  const activeChips: Array<{ key: string; label: string; clear: () => void }> = [];
  if (categorySlug && activeCategory) {
    activeChips.push({ key: 'cat', label: `${ui.department}: ${activeCategory.name}`, clear: () => setCategorySlug('') });
  }
  if (subcategory) activeChips.push({ key: 'sub', label: `${subcategory}`, clear: () => setSubcategory('') });
  if (query.trim()) activeChips.push({ key: 'q', label: `"${query.trim()}"`, clear: () => setQuery('') });
  if (flag) activeChips.push({ key: 'flag', label: localizeSectionTitle(flag === 'flash' ? 'flash_sale' : flag === 'best' ? 'best_sellers' : flag, flag, lang), clear: () => setFlag('') });
  selectedBrands.forEach((b) =>
    activeChips.push({ key: `b-${b}`, label: `${ui.brand}: ${b}`, clear: () => toggleBrand(b) })
  );
  if (sellerSlug) {
    const sObj = sellers.find((s) => s.slug === sellerSlug);
    activeChips.push({ key: 'seller', label: `${sObj?.name || sellerSlug}`, clear: () => setSellerSlug('') });
  }
  if (minPrice || maxPrice) {
    activeChips.push({
      key: 'price',
      label: `${minPrice ? formatBDT(Number(minPrice)) : '৳0'} – ${maxPrice ? formatBDT(Number(maxPrice)) : '∞'}`,
      clear: () => {
        setMinPrice('');
        setMaxPrice('');
      },
    });
  }
  if (minRating) activeChips.push({ key: 'rating', label: `${minRating}★+`, clear: () => setMinRating('') });
  if (minDiscount) activeChips.push({ key: 'disc', label: `${minDiscount}%+`, clear: () => setMinDiscount('') });
  if (inStock) activeChips.push({ key: 'stock', label: ui.inStockOnly, clear: () => setInStock(false) });
  if (freeDelivery) activeChips.push({ key: 'free', label: ui.freeDelivery, clear: () => setFreeDelivery(false) });
  if (condition) activeChips.push({ key: 'cond', label: condition === 'new' ? ui.brandNew : ui.refurbished, clear: () => setCondition('') });

  const handleOpenProduct = useCallback(
    (slug: string) => onNavigate({ name: 'product', slug }),
    [onNavigate]
  );

  const handleOpenBrand = useCallback(
    (brand: string) => onNavigate({ name: 'catalog', brand }),
    [onNavigate]
  );

  const singleBrand = selectedBrands.length === 1 ? selectedBrands[0] : '';

  const visibleSideCategories = showAllSideCats ? categories : categories.slice(0, 10);

  const categoriesSidebarBlock = (
    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-3.5 space-y-2">
      <div className="flex items-center justify-between px-1.5 pt-0.5 pb-1">
        <h2 className="font-display font-bold text-sm text-[#17233C] dark:text-white">{ui.allCategories}</h2>
        {categorySlug && (
          <button
            type="button"
            onClick={() => {
              setCategorySlug('');
              setSubcategory('');
              setPage(1);
            }}
            className="text-[11px] font-semibold text-[#0755E9] hover:underline cursor-pointer"
          >
            {lang === 'bn' ? 'সবগুলো' : 'All'}
          </button>
        )}
      </div>

      <div className="space-y-1">
        {visibleSideCategories.map((c) => {
          const selected = categorySlug === c.slug;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                setCategorySlug(c.slug);
                setSubcategory('');
                setPage(1);
              }}
              className={`w-full px-3 min-h-[40px] rounded-xl text-left text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                selected
                  ? 'bg-[#0755E9] text-white font-semibold shadow-xs'
                  : 'text-[#17233C] dark:text-slate-200 hover:bg-[#EAF2FF] dark:hover:bg-slate-800'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <CategoryIcon
                  name={c.icon_name || 'Package'}
                  className={`w-4 h-4 shrink-0 ${selected ? 'text-white' : 'text-[#64748B] dark:text-slate-400'}`}
                />
                <span className="truncate">{c.name}</span>
              </span>
              <span className={`text-[11px] tabular-nums ${selected ? 'text-blue-100' : 'text-[#64748B]'}`}>
                {c.product_count}
              </span>
            </button>
          );
        })}
      </div>

      {categories.length > 10 && (
        <button
          type="button"
          onClick={() => setShowAllSideCats((v) => !v)}
          className="w-full px-3 py-2 text-xs font-semibold text-[#0755E9] dark:text-blue-400 hover:bg-[#EAF2FF]/60 dark:hover:bg-slate-800 rounded-xl flex items-center justify-between cursor-pointer"
        >
          <span>{showAllSideCats ? (lang === 'bn' ? 'কম দেখুন' : 'Show Fewer') : (lang === 'bn' ? 'আরও ক্যাটাগরি' : 'More Categories')}</span>
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAllSideCats ? 'rotate-180' : ''}`} />
        </button>
      )}
    </div>
  );

  const filterFormContent = (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h2 className="font-display font-bold text-sm text-[#17233C] dark:text-slate-100 flex items-center gap-1.5">
          <Filter className="w-4 h-4 text-[#0755E9] dark:text-blue-400" aria-hidden="true" />
          <span>{ui.filters}</span>
        </h2>
        <button
          type="button"
          onClick={resetFilters}
          className="text-xs font-semibold text-[#0755E9] dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          <span>{ui.resetFilters}</span>
        </button>
      </div>

      {/* Price Range */}
      <div>
        <p className="text-xs font-semibold text-[#17233C] dark:text-slate-100 mb-2">{ui.priceRange}</p>
        <div className="grid grid-cols-2 gap-2">
          <input
            type="number"
            min={0}
            aria-label="Minimum price"
            placeholder="Min ৳"
            value={minPrice}
            onChange={(e) => {
              setMinPrice(e.target.value);
              setPage(1);
            }}
            className="w-full px-2.5 min-h-[38px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#17233C] dark:text-slate-100 tabular-nums"
          />
          <input
            type="number"
            min={0}
            aria-label="Maximum price"
            placeholder="Max ৳"
            value={maxPrice}
            onChange={(e) => {
              setMaxPrice(e.target.value);
              setPage(1);
            }}
            className="w-full px-2.5 min-h-[38px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#17233C] dark:text-slate-100 tabular-nums"
          />
        </div>
        <div className="flex flex-wrap gap-1.5 mt-2">
          {[
            { label: '< ৳1,000', min: '', max: '1000' },
            { label: '৳1k – ৳5k', min: '1000', max: '5000' },
            { label: '৳5k+', min: '5000', max: '' },
          ].map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setMinPrice(preset.min);
                setMaxPrice(preset.max);
                setPage(1);
              }}
              className="px-2 py-1 rounded-lg bg-[#F7F9FD] dark:bg-slate-800 hover:bg-[#EAF2FF] dark:hover:bg-slate-700 text-[11px] font-medium text-[#17233C] dark:text-slate-200 border border-[#E4E7EC] dark:border-slate-700 cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Brands */}
      {availableBrands.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-[#17233C] dark:text-slate-100 mb-2">{ui.brand}</p>
          <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
            {availableBrands.map((b) => (
              <label key={b} className="flex items-center gap-2 text-xs text-[#17233C] dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedBrands.includes(b)}
                  onChange={() => toggleBrand(b)}
                  className="rounded border-slate-300 text-[#0755E9]"
                />
                <span className="truncate">{b}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Seller Store */}
      {sellers.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-[#17233C] dark:text-slate-100 mb-2">{ui.sellerStore}</p>
          <select
            aria-label="Filter by verified seller"
            value={sellerSlug}
            onChange={(e) => {
              setSellerSlug(e.target.value);
              setPage(1);
            }}
            className="w-full px-2.5 min-h-[38px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#17233C] dark:text-slate-100"
          >
            <option value="">{ui.allVerifiedSellers}</option>
            {sellers.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.name} ({s.product_count})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Rating */}
      <div>
        <p className="text-xs font-semibold text-[#17233C] dark:text-slate-100 mb-2">{ui.productRating}</p>
        <div className="space-y-1">
          {[4, 3].map((stars) => (
            <button
              key={stars}
              type="button"
              onClick={() => {
                setMinRating(minRating === String(stars) ? '' : String(stars));
                setPage(1);
              }}
              className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center gap-1.5 cursor-pointer ${
                minRating === String(stars)
                  ? 'bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-400 font-semibold'
                  : 'text-[#64748B] dark:text-slate-300 hover:bg-[#F7F9FD] dark:hover:bg-slate-800'
              }`}
            >
              <span className="inline-flex items-center gap-0.5 text-amber-400">
                {Array.from({ length: stars }).map((_, idx) => (
                  <Star key={idx} className="w-3 h-3 fill-amber-400" />
                ))}
              </span>
              <span>{stars}.0 & up</span>
            </button>
          ))}
        </div>
      </div>

      {/* Discount */}
      <div>
        <p className="text-xs font-semibold text-[#17233C] dark:text-slate-100 mb-2">{ui.discount}</p>
        <div className="flex flex-wrap gap-1.5">
          {['10', '20', '30'].map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => {
                setMinDiscount(minDiscount === pct ? '' : pct);
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer border ${
                minDiscount === pct
                  ? 'bg-[#0755E9] text-white border-[#0755E9]'
                  : 'bg-[#F7F9FD] dark:bg-slate-800 text-[#17233C] dark:text-slate-200 border-[#E4E7EC] dark:border-slate-700'
              }`}
            >
              {pct}%+ Off
            </button>
          ))}
        </div>
      </div>

      {/* Availability & Delivery */}
      <div className="space-y-2">
        <p className="text-xs font-semibold text-[#17233C] dark:text-slate-100">{ui.deliveryAndCondition}</p>
        <label className="flex items-center gap-2 text-xs text-[#17233C] dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={inStock}
            onChange={(e) => {
              setInStock(e.target.checked);
              setPage(1);
            }}
            className="rounded border-slate-300 text-[#0755E9]"
          />
          <span>{ui.inStockOnly}</span>
        </label>
        <label className="flex items-center gap-2 text-xs text-[#17233C] dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={freeDelivery}
            onChange={(e) => {
              setFreeDelivery(e.target.checked);
              setPage(1);
            }}
            className="rounded border-slate-300 text-[#0755E9]"
          />
          <Truck className="w-3.5 h-3.5 text-emerald-600" />
          <span>{ui.freeDeliveryEligible}</span>
        </label>

        <select
          aria-label="Filter by product condition"
          value={condition}
          onChange={(e) => {
            setCondition(e.target.value);
            setPage(1);
          }}
          className="w-full px-2.5 min-h-[38px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#17233C] dark:text-slate-100"
        >
          <option value="">{ui.anyCondition}</option>
          <option value="new">{ui.brandNew}</option>
          <option value="refurbished">{ui.refurbished}</option>
        </select>
      </div>
    </div>
  );

  const headingTitle = activeCategory
    ? activeCategory.name
    : singleBrand && !query && !flag
    ? lang === 'bn'
      ? `${singleBrand} পণ্যসমূহ`
      : `${singleBrand} Products in Bangladesh`
    : flag
    ? localizeSectionTitle(flag === 'flash' ? 'flash_sale' : flag === 'best' ? 'best_sellers' : flag, flag.toUpperCase(), lang)
    : query
    ? `"${query}"`
    : ui.allProductsHeading;

  const headingSubtitle =
    activeCategory?.description ||
    (singleBrand && !query && !flag
      ? lang === 'bn'
        ? `বাংলাদেশে যাচাইকৃত সেলারদের কাছ থেকে ${singleBrand} ব্র্যান্ডের পণ্য কিনুন স্বচ্ছ BDT মূল্যে।`
        : `Shop authentic ${singleBrand} products from verified sellers across Bangladesh at transparent BDT prices.`
      : lang === 'bn'
      ? 'সেরা মানের পণ্য ও যাচাইকৃত বিক্রেতাদের থেকে সাশ্রয়ী ৳ মূল্যে কিনুন।'
      : 'Discover quality products from verified Bangladesh merchants at transparent BDT prices.');

  return (
    <div className="max-w-[1320px] mx-auto px-4 lg:px-6 py-6 pb-20">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Sidebar: All Categories List + Filters */}
        <aside aria-label="Catalog categories and filters" className="hidden lg:block lg:col-span-3 space-y-5 sticky top-24">
          {categoriesSidebarBlock}
          <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4">
            {filterFormContent}
          </div>
        </aside>

        {/* Right Main Catalog Area */}
        <div className="lg:col-span-9 min-w-0 space-y-5">
          {/* Breadcrumbs */}
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs text-[#64748B] dark:text-slate-400">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1 px-2.5 min-h-[30px] rounded-lg bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#17233C] dark:text-slate-100 hover:border-[#0755E9] mr-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{ui.back}</span>
              </button>
            )}
            <a
              href="/"
              onClick={spaLinkHandler(() => onNavigate({ name: 'home' }))}
              className="hover:text-[#0755E9]"
            >
              {ui.home}
            </a>
            <ChevronRight className="w-3.5 h-3.5 opacity-60" />
            <a
              href="/catalog"
              onClick={spaLinkHandler(() => {
                setCategorySlug('');
                setSubcategory('');
                setSelectedBrands([]);
                setFlag('');
                setPage(1);
                onNavigate({ name: 'catalog' });
              })}
              className="hover:text-[#0755E9]"
            >
              {ui.categories}
            </a>
            {activeCategory && (
              <>
                <ChevronRight className="w-3.5 h-3.5 opacity-60" />
                <span className="font-semibold text-[#17233C] dark:text-white">{activeCategory.name}</span>
              </>
            )}
            {singleBrand && !activeCategory && (
              <>
                <ChevronRight className="w-3.5 h-3.5 opacity-60" />
                <span className="font-semibold text-[#17233C] dark:text-white">{singleBrand}</span>
              </>
            )}
            {subcategory && (
              <>
                <ChevronRight className="w-3.5 h-3.5 opacity-60" />
                <span className="font-semibold text-[#0755E9]">{subcategory}</span>
              </>
            )}
          </nav>

          {/* Header Row: Category Title + Description + Sort Dropdown */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="min-w-0">
              <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-[#17233C] dark:text-white tracking-tight">
                {headingTitle}
              </h1>
              <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400 mt-1">{headingSubtitle}</p>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setMobileFilterOpen(true)}
                className="lg:hidden inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#17233C] dark:text-slate-100 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#0755E9]" />
                <span>{ui.filters}</span>
                {activeChips.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[#0755E9] text-white text-[10px] font-bold">
                    {activeChips.length}
                  </span>
                )}
              </button>

              <select
                aria-label="Sort products"
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value);
                  setPage(1);
                }}
                className="px-3.5 min-h-[40px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#17233C] dark:text-slate-100 focus:outline-none focus:border-[#0755E9] cursor-pointer"
              >
                <option value="recommended">{lang === 'bn' ? 'জনপ্রিয়তা অনুযায়ী' : 'Sort by: Popular'}</option>
                <option value="newest">{lang === 'bn' ? 'সর্বশেষ পণ্য' : 'Newest Arrivals'}</option>
                <option value="price_asc">{lang === 'bn' ? 'দাম: কম থেকে বেশি' : 'Price: Low to High'}</option>
                <option value="price_desc">{lang === 'bn' ? 'দাম: বেশি থেকে কম' : 'Price: High to Low'}</option>
                <option value="rating">{lang === 'bn' ? 'সর্বোচ্চ রেটিং' : 'Top Rated'}</option>
              </select>
            </div>
          </div>

          {/* Category Promotional Banner (Matching Reference Ice-Blue Tech Banner) */}
          <div className="relative rounded-2xl overflow-hidden bg-gradient-to-r from-[#E6F0FF] via-[#DCEBFF] to-[#D1E4FF] dark:from-slate-800 dark:to-slate-900 border border-[#CFE0FF] dark:border-slate-700 min-h-[155px] sm:min-h-[175px] flex items-center">
            <img
              src={nexoraTechPromo}
              alt={`${headingTitle} promotion`}
              width={960}
              height={320}
              loading="lazy"
              decoding="async"
              className="absolute inset-0 w-full h-full object-cover object-right opacity-90 dark:opacity-35"
            />
            <div className="relative z-10 p-6 sm:p-8 max-w-md bg-gradient-to-r from-[#E6F0FF]/95 via-[#E6F0FF]/80 to-transparent dark:from-slate-900/95 dark:via-slate-900/80">
              <h2 className="font-display font-extrabold text-xl sm:text-2xl text-[#071B42] dark:text-white leading-tight">
                {activeCategory
                  ? lang === 'bn'
                    ? `${activeCategory.name} — সেরা কালেকশন`
                    : `Latest ${activeCategory.name}, Better Value`
                  : lang === 'bn'
                  ? 'সেরা প্রযুক্তি ও লাইফস্টাইল কালেকশন'
                  : 'Latest Tech, Better Life'}
              </h2>
              <p className="text-xs sm:text-sm text-[#475569] dark:text-slate-300 mt-1.5">
                {lang === 'bn' ? 'সঠিক পছন্দ। সাশ্রয়ী দাম।' : 'Smart Choice. Smart Price.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setFlag(flag === 'flash' ? '' : 'flash');
                  setPage(1);
                }}
                className="mt-4 inline-flex items-center gap-1.5 px-5 min-h-[38px] rounded-full bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer"
              >
                <span>{lang === 'bn' ? 'অফার দেখুন' : 'Shop Now'}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Mobile Horizontal Category Selector */}
          <div className="lg:hidden flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => {
                setCategorySlug('');
                setSubcategory('');
                setPage(1);
              }}
              className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer border ${
                !categorySlug
                  ? 'bg-[#0755E9] text-white border-[#0755E9]'
                  : 'bg-white dark:bg-slate-900 text-[#17233C] dark:text-slate-200 border-[#E4E7EC] dark:border-slate-700'
              }`}
            >
              {ui.allCategories}
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setCategorySlug(c.slug);
                  setSubcategory('');
                  setPage(1);
                }}
                className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer border ${
                  categorySlug === c.slug
                    ? 'bg-[#0755E9] text-white border-[#0755E9]'
                    : 'bg-white dark:bg-slate-900 text-[#17233C] dark:text-slate-200 border-[#E4E7EC] dark:border-slate-700'
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>

          {/* Subcategory Quick Chips */}
          {subcategories.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              {subcategory && (
                <button
                  type="button"
                  onClick={() => {
                    setSubcategory('');
                    setPage(1);
                  }}
                  className="px-3 py-1.5 rounded-full bg-[#EAF2FF] text-[#0755E9] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {ui.showAllSubcategories}
                </button>
              )}
              {subcategories.map((sub) => (
                <button
                  key={sub.name}
                  type="button"
                  onClick={() => {
                    setSubcategory(subcategory === sub.name ? '' : sub.name);
                    setPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                    subcategory === sub.name
                      ? 'bg-[#0755E9] text-white border-[#0755E9]'
                      : 'bg-white dark:bg-slate-900 text-[#17233C] dark:text-slate-200 border-[#E4E7EC] dark:border-slate-700 hover:border-[#0755E9]'
                  }`}
                >
                  {sub.name} ({sub.product_count})
                </button>
              ))}
            </div>
          )}

          {/* Active Filter Chips & Result Count */}
          {(activeChips.length > 0 || total > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                {activeChips.map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={chip.clear}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EAF2FF] dark:bg-slate-800 border border-[#BFDBFE] dark:border-slate-700 text-[#0755E9] dark:text-blue-300 font-semibold cursor-pointer"
                  >
                    <span>{chip.label}</span>
                    <X className="w-3 h-3" />
                  </button>
                ))}
                {activeChips.length > 1 && (
                  <button type="button" onClick={resetFilters} className="text-xs font-semibold text-[#0755E9] hover:underline ml-1 cursor-pointer">
                    {ui.clearAllFilters}
                  </button>
                )}
              </div>
              <span className="text-[#64748B] dark:text-slate-400 tabular-nums font-medium">
                {ui.showingOf(products.length, total)}
              </span>
            </div>
          )}

          {/* Responsive Product Grid: 4 cols desktop, 3 tablet, 2 mobile */}
          {loadError ? (
            <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 rounded-2xl p-8 text-center">
              <AlertCircle className="w-8 h-8 mx-auto text-red-500 mb-2" />
              <p className="text-sm font-semibold text-red-700 dark:text-red-300">{loadError}</p>
            </div>
          ) : loading ? (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="h-72 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 animate-pulse" />
              ))}
            </div>
          ) : products.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-12 text-center space-y-3">
              <Search className="w-10 h-10 mx-auto text-[#0755E9]/40" />
              <h2 className="font-display font-bold text-lg text-[#17233C] dark:text-white">{ui.noMatchingProducts}</h2>
              <p className="text-xs text-[#64748B] dark:text-slate-400 max-w-md mx-auto">{ui.noMatchingDesc}</p>
              <button
                type="button"
                onClick={resetFilters}
                className="px-5 min-h-[40px] rounded-xl bg-[#0755E9] text-white text-xs font-semibold cursor-pointer"
              >
                {ui.clearAllFilters}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
              {products.map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  lang={lang}
                  isWished={wishlistIds.has(p.id)}
                  isCompared={compareIds.has(p.id)}
                  onOpenProduct={handleOpenProduct}
                  onOpenBrand={handleOpenBrand}
                  onQuickView={onQuickView}
                  onAddToCart={onAddToCart}
                  onToggleWishlist={onToggleWishlist}
                  onToggleCompare={onToggleCompare}
                />
              ))}
            </div>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="pt-4 flex items-center justify-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-4 min-h-[38px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                {ui.previous}
              </button>
              <span className="px-3 text-xs font-semibold text-[#17233C] dark:text-slate-200 tabular-nums">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-4 min-h-[38px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                {ui.next}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Mobile Slide-Over Filter Drawer */}
      {mobileFilterOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={ui.filters}
          className="fixed inset-0 z-50 bg-black/50 lg:hidden flex justify-end"
          onClick={() => setMobileFilterOpen(false)}
        >
          <div
            className="w-80 max-w-[88vw] bg-white dark:bg-slate-900 h-full flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between">
              <span className="font-display font-bold text-sm text-[#17233C] dark:text-white">{ui.filters}</span>
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                aria-label="Close filters"
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">{filterFormContent}</div>
            <div className="p-4 border-t border-[#E4E7EC] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                className="w-full min-h-[42px] rounded-xl bg-[#0755E9] text-white text-xs font-semibold cursor-pointer"
              >
                {lang === 'bn' ? `ফলাফল দেখুন (${total})` : `Show Results (${total})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
