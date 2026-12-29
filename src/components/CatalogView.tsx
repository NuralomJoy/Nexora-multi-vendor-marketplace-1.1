import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Filter,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Truck,
  X,
} from 'lucide-react';
import type { AppView, Category, Product } from '../types.ts';
import { apiFetch, formatBDT, isAbortError, spaLinkHandler } from '../lib/api.ts';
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

interface BannerTheme {
  eyebrowEn: string;
  eyebrowBn: string;
  titleEn: string;
  titleBn: string;
  subtitleEn: string;
  subtitleBn: string;
  ctaEn: string;
  ctaBn: string;
  showTechImage: boolean;
  gradientClass: string;
}

function getCategoryBannerTheme(category: Category | undefined, rawSlug: string): BannerTheme {
  const s = (category?.slug || rawSlug || '').toLowerCase();

  if (
    s.includes('fashion') ||
    s.includes('shoes') ||
    s.includes('bags') ||
    s.includes('watches') ||
    s.includes('womens-accessories')
  ) {
    return {
      eyebrowEn: 'NEXORA Style Edit',
      eyebrowBn: 'নেক্সোরা স্টাইল কালেকশন',
      titleEn: category ? `Discover ${category.name}` : 'Style That Fits Every Day',
      titleBn: category ? `${category.name} — সেরা কালেকশন` : 'প্রতিদিনের জন্য সেরা ফ্যাশন',
      subtitleEn: 'Verified boutiques & authentic apparel delivered across Bangladesh.',
      subtitleBn: 'সারা বাংলাদেশে যাচাইকৃত সেলারদের আসল ফ্যাশন পণ্য।',
      ctaEn: 'Explore Deals',
      ctaBn: 'অফার দেখুন',
      showTechImage: false,
      gradientClass: 'from-[#EAF2FF] via-[#F2F6FF] to-[#E1ECFF] dark:from-slate-800 dark:via-slate-800 dark:to-slate-900',
    };
  }

  if (s.includes('jewellery') || s.includes('beauty') || s.includes('skincare') || s.includes('hair')) {
    return {
      eyebrowEn: 'Curated Elegance',
      eyebrowBn: 'সেরা বিউটি ও জুয়েলারি',
      titleEn: category ? `Signature ${category.name}` : 'Radiance & Everyday Grace',
      titleBn: category ? `${category.name} — প্রিমিয়াম কালেকশন` : 'সাজ ও যত্নের সেরা কালেকশন',
      subtitleEn: 'Handpicked pieces & trusted sellers with transparent BDT pricing.',
      subtitleBn: 'স্বচ্ছ ৳ মূল্যে বিশ্বস্ত সেলারদের বাছাইকৃত পণ্য।',
      ctaEn: 'Shop Offers',
      ctaBn: 'অফার দেখুন',
      showTechImage: false,
      gradientClass: 'from-[#EDF3FF] via-[#F6F9FF] to-[#E3EEFF] dark:from-slate-800 dark:via-slate-800 dark:to-slate-900',
    };
  }

  if (
    s.includes('home') ||
    s.includes('furniture') ||
    s.includes('kitchen') ||
    s.includes('lighting') ||
    s.includes('grocery')
  ) {
    return {
      eyebrowEn: 'Home & Essentials',
      eyebrowBn: 'হোম ও নিত্যপ্রয়োজনীয়',
      titleEn: category ? `Upgrade Your ${category.name}` : 'Smart Living, Better Home',
      titleBn: category ? `${category.name} — ঘরের সেরা সমাধান` : 'আপনার ঘরের জন্য সেরা পণ্য',
      subtitleEn: 'Practical quality essentials with fast nationwide delivery.',
      subtitleBn: 'দ্রুত দেশব্যাপী ডেলিভারিসহ মানসম্মত পণ্য।',
      ctaEn: 'Shop Now',
      ctaBn: 'কিনুন',
      showTechImage: false,
      gradientClass: 'from-[#E6F2FF] via-[#EFF6FF] to-[#DCEBFF] dark:from-slate-800 dark:via-slate-800 dark:to-slate-900',
    };
  }

  if (
    !s ||
    s.includes('electronic') ||
    s.includes('mobile') ||
    s.includes('computer') ||
    s.includes('gaming') ||
    s.includes('camera') ||
    s.includes('office')
  ) {
    return {
      eyebrowEn: 'Verified Tech Hub',
      eyebrowBn: 'যাচাইকৃত টেক হাব',
      titleEn: category ? `Latest ${category.name}, Better Value` : 'Latest Tech, Better Life',
      titleBn: category ? `${category.name} — সেরা কালেকশন` : 'সেরা প্রযুক্তি ও লাইফস্টাইল কালেকশন',
      subtitleEn: 'Smart Choice. Smart Price. Authentic sellers across Bangladesh.',
      subtitleBn: 'সঠিক পছন্দ। সাশ্রয়ী দাম। যাচাইকৃত সেলার।',
      ctaEn: 'Shop Now',
      ctaBn: 'অফার দেখুন',
      showTechImage: true,
      gradientClass: 'from-[#E6F0FF] via-[#DCEBFF] to-[#D1E4FF] dark:from-slate-800 dark:to-slate-900',
    };
  }

  return {
    eyebrowEn: 'NEXORA Marketplace',
    eyebrowBn: 'নেক্সোরা মার্কেটপ্লেস',
    titleEn: category ? `Best of ${category.name}` : 'Discover Quality Across Bangladesh',
    titleBn: category ? `${category.name} — সেরা কালেকশন` : 'বাংলাদেশ জুড়ে সেরা মানের পণ্য',
    subtitleEn: 'Trusted merchants, transparent BDT prices, fast nationwide delivery.',
    subtitleBn: 'বিশ্বস্ত সেলার, স্বচ্ছ ৳ মূল্য ও দ্রুত ডেলিভারি।',
    ctaEn: 'Shop Deals',
    ctaBn: 'অফার দেখুন',
    showTechImage: false,
    gradientClass: 'from-[#E6F0FF] via-[#EEF5FF] to-[#DAE9FF] dark:from-slate-800 dark:via-slate-800 dark:to-slate-900',
  };
}

function deduplicateProducts(list: Product[]): Product[] {
  const seen = new Set<number>();
  const out: Product[] = [];
  for (const item of list) {
    const id = Number(item.id);
    if (!Number.isFinite(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(item);
  }
  return out;
}

function SidebarCategoryVisual({ category, selected }: { category: Category; selected: boolean }) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [category.image_url]);

  if (category.image_url && !imgFailed) {
    return (
      <img
        src={category.image_url}
        alt=""
        width={18}
        height={18}
        loading="lazy"
        onError={() => setImgFailed(true)}
        className="w-4 h-4 rounded object-cover shrink-0"
      />
    );
  }
  return (
    <CategoryIcon
      name={category.icon_name || 'Package'}
      className={`w-4 h-4 shrink-0 ${selected ? 'text-white' : 'text-[#64748B] dark:text-slate-400'}`}
    />
  );
}

export function CatalogView({
  categories: propCategories,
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
  const isBn = lang === 'bn';

  const [fallbackCategories, setFallbackCategories] = useState<Category[]>([]);
  const [fallbackCategoriesError, setFallbackCategoriesError] = useState('');
  const [fallbackCatRetryNonce, setFallbackCatRetryNonce] = useState(0);
  const categories = propCategories.length > 0 ? propCategories : fallbackCategories;

  const [categorySlug, setCategorySlug] = useState(initialCategory);
  const [subcategory, setSubcategory] = useState('');
  const [query, setQuery] = useState(initialQuery);
  const [searchInput, setSearchInput] = useState(initialQuery);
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
  const [sort, setSort] = useState('popular');
  const [page, setPage] = useState(1);

  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [showAllSideCats, setShowAllSideCats] = useState(false);
  const [sidebarCatQuery, setSidebarCatQuery] = useState('');
  const [appendMode, setAppendMode] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [products, setProducts] = useState<Product[]>([]);
  const [availableBrands, setAvailableBrands] = useState<string[]>([]);
  const [subcategories, setSubcategories] = useState<SubcategoryFacet[]>([]);
  const [sellers, setSellers] = useState<SellerFacet[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const lastCatKeyRef = useRef<string>(initialCategory.trim().toLowerCase());

  // Load categories directly from API if parent bootstrap hasn't populated them yet
  useEffect(() => {
    if (propCategories.length > 0) {
      setFallbackCategoriesError('');
      return;
    }
    let active = true;
    setFallbackCategoriesError('');
    apiFetch<{ categories: Category[] }>('/categories', { cacheMode: fallbackCatRetryNonce > 0 ? 'no-store' : 'default' })
      .then((res) => {
        if (active && Array.isArray(res.categories)) {
          setFallbackCategories(res.categories);
          setFallbackCategoriesError('');
        }
      })
      .catch(() => {
        if (active) {
          setFallbackCategoriesError(isBn ? 'ক্যাটাগরি লোড করা যায়নি।' : 'Could not load categories.');
        }
      });
    return () => {
      active = false;
    };
  }, [propCategories.length, fallbackCatRetryNonce, isBn]);

  // Sync incoming navigation props cleanly
  useEffect(() => {
    setCategorySlug(initialCategory);
    setSubcategory('');
    setQuery(initialQuery);
    setSearchInput(initialQuery);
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
    setSort('popular');
    setAppendMode(false);
    setPage(1);
  }, [initialCategory, initialBrand, initialQuery, initialFlag, initialStore]);

  // Debounce in-category search input for fast typing without request storms
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === query.trim()) return;
    const t = setTimeout(() => {
      setAppendMode(false);
      setQuery(trimmed);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, query]);

  const buildCatalogQuery = useCallback(
    (targetPage: number) => {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (categorySlug.trim()) params.set('category', categorySlug.trim());
      if (subcategory.trim()) params.set('subcategory', subcategory.trim());
      if (selectedBrands.length > 0) params.set('brand', selectedBrands.join(','));
      if (sellerSlug.trim()) params.set('store', sellerSlug.trim());
      if (flag.trim()) params.set('flag', flag.trim());
      if (minPrice !== '' && !Number.isNaN(Number(minPrice))) params.set('minPrice', minPrice);
      if (maxPrice !== '' && !Number.isNaN(Number(maxPrice))) params.set('maxPrice', maxPrice);
      if (minRating) params.set('minRating', minRating);
      if (minDiscount) params.set('minDiscount', minDiscount);
      if (inStock) params.set('inStock', '1');
      if (freeDelivery) params.set('freeDelivery', '1');
      if (condition) params.set('condition', condition);
      params.set('sort', sort);
      params.set('page', String(targetPage));
      params.set('limit', '16');
      return params.toString();
    },
    [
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
    ]
  );

  const silentReloadRef = useRef<() => Promise<void>>(async () => {});

  const fetchCatalogProducts = useCallback(
    async (opts: { silent?: boolean; append?: boolean; targetPage?: number; signal?: AbortSignal; forceFresh?: boolean } = {}) => {
      const { silent = false, append = false, targetPage = page, signal, forceFresh = false } = opts;
      if (!silent) {
        if (append) {
          setLoadingMore(true);
        } else {
          const nextCatKey = categorySlug.trim().toLowerCase();
          if (lastCatKeyRef.current !== nextCatKey) {
            setProducts([]);
            setTotal(0);
            lastCatKeyRef.current = nextCatKey;
          }
          setLoading(true);
        }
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
        }>(`/products?${buildCatalogQuery(targetPage)}`, {
          cacheMode: silent || forceFresh ? 'no-store' : 'default',
          signal,
        });
        if (signal?.aborted) return;
        const cleanItems = deduplicateProducts(Array.isArray(res.items) ? res.items : []);
        if (append) {
          setProducts((prev) => deduplicateProducts([...prev, ...cleanItems]));
        } else {
          setProducts(cleanItems);
        }
        setTotal(Number(res.total || 0));
        setTotalPages(Math.max(1, Number(res.totalPages || 1)));
        setAvailableBrands(Array.isArray(res.brands) ? res.brands : []);
        setSubcategories(Array.isArray(res.subcategories) ? res.subcategories : []);
        setSellers(Array.isArray(res.sellers) ? res.sellers : []);
        setLoadError('');
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) return;
        if (!silent) {
          setLoadError(
            err instanceof Error
              ? err.message
              : isBn
              ? 'এই মুহূর্তে পণ্যগুলো লোড করা যাচ্ছে না।'
              : 'Unable to load products right now.'
          );
        }
      } finally {
        if (!silent && !signal?.aborted) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [buildCatalogQuery, page, isBn, categorySlug]
  );

  silentReloadRef.current = () => fetchCatalogProducts({ silent: true, append: false, targetPage: 1, forceFresh: true });

  useEffect(() => {
    const controller = new AbortController();
    void fetchCatalogProducts({
      silent: false,
      append: appendMode,
      targetPage: page,
      signal: controller.signal,
      forceFresh: reloadNonce > 0,
    });
    return () => {
      controller.abort();
    };
  }, [fetchCatalogProducts, appendMode, page, reloadNonce]);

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
      if (msg.type === 'reconnected' && msg.payload?.polling === true) {
        return;
      }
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

  const activeCategory = useMemo(() => {
    if (!categorySlug) return undefined;
    const lower = categorySlug.trim().toLowerCase();
    return categories.find((c) => c.slug.toLowerCase() === lower || String(c.id) === categorySlug.trim());
  }, [categories, categorySlug]);

  const totalCatalogCount = useMemo(
    () => categories.reduce((sum, c) => sum + (c.parent_id ? 0 : Number(c.product_count || 0)), 0),
    [categories]
  );

  const activeCategoriesWithStock = useMemo(
    () =>
      categories
        .filter((c) => Number(c.product_count || 0) > 0 && c.slug !== activeCategory?.slug)
        .sort((a, b) => Number(b.product_count || 0) - Number(a.product_count || 0))
        .slice(0, 6),
    [categories, activeCategory?.slug]
  );

  const filteredSidebarCategories = useMemo(() => {
    const q = sidebarCatQuery.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter(
      (c) => c.name.toLowerCase().includes(q) || c.slug.toLowerCase().includes(q)
    );
  }, [categories, sidebarCatQuery]);

  const selectCategory = useCallback(
    (nextSlug: string) => {
      const clean = nextSlug.trim();
      setCategorySlug(clean);
      setSubcategory('');
      setSelectedBrands([]);
      setSellerSlug('');
      setSearchInput('');
      setQuery('');
      setFlag('');
      setAppendMode(false);
      setPage(1);
      onNavigate({ name: 'catalog', category: clean || undefined });
    },
    [onNavigate]
  );

  const resetFilters = useCallback(() => {
    setSubcategory('');
    setSearchInput('');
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
    setSort('popular');
    setAppendMode(false);
    setPage(1);
  }, []);

  const toggleBrand = (b: string) => {
    setSelectedBrands((prev) =>
      prev.some((x) => x.toLowerCase() === b.toLowerCase())
        ? prev.filter((x) => x.toLowerCase() !== b.toLowerCase())
        : [...prev, b]
    );
    setAppendMode(false);
    setPage(1);
  };

  const activeChips: Array<{ key: string; label: string; clear: () => void }> = [];
  if (categorySlug && activeCategory) {
    activeChips.push({
      key: 'cat',
      label: `${ui.department}: ${activeCategory.name}`,
      clear: () => selectCategory(''),
    });
  } else if (categorySlug) {
    activeChips.push({
      key: 'cat',
      label: `${ui.department}: ${categorySlug}`,
      clear: () => selectCategory(''),
    });
  }
  if (subcategory) {
    activeChips.push({
      key: 'sub',
      label: subcategory,
      clear: () => {
        setSubcategory('');
        setAppendMode(false);
        setPage(1);
      },
    });
  }
  if (query.trim()) {
    activeChips.push({
      key: 'q',
      label: `"${query.trim()}"`,
      clear: () => {
        setSearchInput('');
        setQuery('');
        setAppendMode(false);
        setPage(1);
      },
    });
  }
  if (flag) {
    activeChips.push({
      key: 'flag',
      label: localizeSectionTitle(flag === 'flash' ? 'flash_sale' : flag === 'best' ? 'best_sellers' : flag, flag, lang),
      clear: () => {
        setFlag('');
        setAppendMode(false);
        setPage(1);
      },
    });
  }
  selectedBrands.forEach((b) =>
    activeChips.push({ key: `b-${b}`, label: `${ui.brand}: ${b}`, clear: () => toggleBrand(b) })
  );
  if (sellerSlug) {
    const sObj = sellers.find((s) => s.slug.toLowerCase() === sellerSlug.toLowerCase());
    activeChips.push({
      key: 'seller',
      label: sObj?.name || sellerSlug,
      clear: () => {
        setSellerSlug('');
        setAppendMode(false);
        setPage(1);
      },
    });
  }
  if (minPrice || maxPrice) {
    activeChips.push({
      key: 'price',
      label: `${minPrice ? formatBDT(Number(minPrice)) : '৳0'} – ${maxPrice ? formatBDT(Number(maxPrice)) : '∞'}`,
      clear: () => {
        setMinPrice('');
        setMaxPrice('');
        setAppendMode(false);
        setPage(1);
      },
    });
  }
  if (minRating) {
    activeChips.push({
      key: 'rating',
      label: `${minRating}★+`,
      clear: () => {
        setMinRating('');
        setAppendMode(false);
        setPage(1);
      },
    });
  }
  if (minDiscount) {
    activeChips.push({
      key: 'disc',
      label: `${minDiscount}%+`,
      clear: () => {
        setMinDiscount('');
        setAppendMode(false);
        setPage(1);
      },
    });
  }
  if (inStock) {
    activeChips.push({
      key: 'stock',
      label: ui.inStockOnly,
      clear: () => {
        setInStock(false);
        setAppendMode(false);
        setPage(1);
      },
    });
  }
  if (freeDelivery) {
    activeChips.push({
      key: 'free',
      label: ui.freeDelivery,
      clear: () => {
        setFreeDelivery(false);
        setAppendMode(false);
        setPage(1);
      },
    });
  }
  if (condition) {
    activeChips.push({
      key: 'cond',
      label: condition === 'new' ? ui.brandNew : ui.refurbished,
      clear: () => {
        setCondition('');
        setAppendMode(false);
        setPage(1);
      },
    });
  }

  const handleOpenProduct = useCallback(
    (slug: string) => onNavigate({ name: 'product', slug }),
    [onNavigate]
  );

  const handleOpenBrand = useCallback(
    (brand: string) => onNavigate({ name: 'catalog', brand }),
    [onNavigate]
  );

  const handleOpenStore = useCallback(
    (slug: string) => onNavigate({ name: 'store', slug }),
    [onNavigate]
  );

  const singleBrand = selectedBrands.length === 1 ? selectedBrands[0] : '';
  const bannerTheme = useMemo(
    () => getCategoryBannerTheme(activeCategory, categorySlug),
    [activeCategory, categorySlug]
  );

  const visibleSideCategories =
    sidebarCatQuery.trim() || showAllSideCats
      ? filteredSidebarCategories
      : filteredSidebarCategories.slice(0, 12);

  const categoriesSidebarBlock = (
    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-3.5 space-y-2.5 shadow-[0_1px_3px_rgba(7,27,66,0.04)]">
      <div className="flex items-center justify-between px-1 pt-0.5">
        <h2 className="font-display font-bold text-sm text-[#17233C] dark:text-white flex items-center gap-1.5">
          <Layers className="w-4 h-4 text-[#0755E9]" aria-hidden="true" />
          <span>{ui.allCategories}</span>
        </h2>
        <span className="text-[11px] font-semibold text-[#64748B] dark:text-slate-400 tabular-nums">
          {categories.length}
        </span>
      </div>

      {/* Sidebar category search */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[#98A2B3] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={sidebarCatQuery}
          onChange={(e) => setSidebarCatQuery(e.target.value)}
          aria-label={isBn ? 'ক্যাটাগরি খুঁজুন' : 'Search categories'}
          placeholder={isBn ? 'ক্যাটাগরি খুঁজুন...' : 'Find category...'}
          className="w-full min-h-[34px] pl-8 pr-7 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F9FD] dark:bg-slate-800 text-xs text-[#17233C] dark:text-slate-100 placeholder:text-[#98A2B3] focus:outline-none focus:border-[#0755E9]"
        />
        {sidebarCatQuery && (
          <button
            type="button"
            onClick={() => setSidebarCatQuery('')}
            aria-label="Clear category search"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-[#98A2B3] hover:text-[#0755E9] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="space-y-1 max-h-[420px] overflow-y-auto pr-0.5">
        {/* Explicit All Categories button */}
        {!sidebarCatQuery.trim() && (
          <button
            type="button"
            onClick={() => selectCategory('')}
            className={`w-full px-3 min-h-[40px] rounded-xl text-left text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
              !categorySlug
                ? 'bg-[#0755E9] text-white font-semibold shadow-xs'
                : 'text-[#17233C] dark:text-slate-200 hover:bg-[#EAF2FF] dark:hover:bg-slate-800'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Layers className={`w-4 h-4 shrink-0 ${!categorySlug ? 'text-white' : 'text-[#0755E9]'}`} />
              <span className="truncate">{ui.allCategories}</span>
            </span>
            <span className={`text-[11px] tabular-nums ${!categorySlug ? 'text-blue-100' : 'text-[#64748B]'}`}>
              {totalCatalogCount}
            </span>
          </button>
        )}

        {visibleSideCategories.length === 0 ? (
          <div className="text-center py-4 space-y-2">
            <p className="text-[11px] text-[#64748B]">
              {fallbackCategoriesError || (isBn ? 'কোনো ক্যাটাগরি পাওয়া যায়নি' : 'No matching categories')}
            </p>
            {fallbackCategoriesError && (
              <button
                type="button"
                onClick={() => setFallbackCatRetryNonce((n) => n + 1)}
                className="px-3 py-1.5 rounded-lg bg-[#0755E9] hover:bg-[#1746A2] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>{isBn ? 'আবার চেষ্টা করুন' : 'Retry'}</span>
              </button>
            )}
          </div>
        ) : (
          visibleSideCategories.map((c) => {
            const selected = activeCategory?.id === c.id || categorySlug.toLowerCase() === c.slug.toLowerCase();
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => selectCategory(c.slug)}
                className={`w-full px-3 min-h-[38px] rounded-xl text-left text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[#0755E9] text-white font-semibold shadow-xs'
                    : 'text-[#17233C] dark:text-slate-200 hover:bg-[#EAF2FF] dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <SidebarCategoryVisual category={c} selected={selected} />
                  <span className="truncate">{c.name}</span>
                </span>
                <span
                  className={`text-[11px] tabular-nums shrink-0 ${
                    selected
                      ? 'text-blue-100 font-semibold'
                      : Number(c.product_count) > 0
                      ? 'text-[#0755E9] dark:text-blue-400 font-semibold'
                      : 'text-[#98A2B3]'
                  }`}
                >
                  {c.product_count}
                </span>
              </button>
            );
          })
        )}
      </div>

      {!sidebarCatQuery.trim() && filteredSidebarCategories.length > 12 && (
        <button
          type="button"
          onClick={() => setShowAllSideCats((v) => !v)}
          className="w-full px-3 py-2 text-xs font-semibold text-[#0755E9] dark:text-blue-400 hover:bg-[#EAF2FF]/70 dark:hover:bg-slate-800 rounded-xl flex items-center justify-between cursor-pointer"
        >
          <span>
            {showAllSideCats
              ? isBn
                ? 'কম দেখুন'
                : 'Show Fewer'
              : isBn
              ? `সকল ${categories.length}টি ক্যাটাগরি`
              : `Show All ${categories.length} Categories`}
          </span>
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
              setAppendMode(false);
              setPage(1);
            }}
            className="w-full px-2.5 min-h-[38px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#17233C] dark:text-slate-100 tabular-nums focus:outline-none focus:border-[#0755E9]"
          />
          <input
            type="number"
            min={0}
            aria-label="Maximum price"
            placeholder="Max ৳"
            value={maxPrice}
            onChange={(e) => {
              setMaxPrice(e.target.value);
              setAppendMode(false);
              setPage(1);
            }}
            className="w-full px-2.5 min-h-[38px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#17233C] dark:text-slate-100 tabular-nums focus:outline-none focus:border-[#0755E9]"
          />
        </div>
        <div className="flex flex-wrap gap-1.5 mt-2">
          {[
            { label: '< ৳1,000', min: '', max: '1000' },
            { label: '৳1k – ৳5k', min: '1000', max: '5000' },
            { label: '৳5k+', min: '5000', max: '' },
          ].map((preset) => {
            const active = minPrice === preset.min && maxPrice === preset.max;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setMinPrice(active ? '' : preset.min);
                  setMaxPrice(active ? '' : preset.max);
                  setAppendMode(false);
                  setPage(1);
                }}
                className={`px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer border transition-colors ${
                  active
                    ? 'bg-[#0755E9] text-white border-[#0755E9]'
                    : 'bg-[#F7F9FD] dark:bg-slate-800 hover:bg-[#EAF2FF] dark:hover:bg-slate-700 text-[#17233C] dark:text-slate-200 border-[#E4E7EC] dark:border-slate-700'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Brands */}
      {availableBrands.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-[#17233C] dark:text-slate-100 mb-2">{ui.brand}</p>
          <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
            {availableBrands.map((b) => (
              <label key={b} className="flex items-center gap-2 text-xs text-[#17233C] dark:text-slate-300 cursor-pointer hover:text-[#0755E9]">
                <input
                  type="checkbox"
                  checked={selectedBrands.some((x) => x.toLowerCase() === b.toLowerCase())}
                  onChange={() => toggleBrand(b)}
                  className="rounded border-slate-300 text-[#0755E9] focus:ring-[#0755E9]"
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
              setAppendMode(false);
              setPage(1);
            }}
            className="w-full px-2.5 min-h-[38px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#17233C] dark:text-slate-100 focus:outline-none focus:border-[#0755E9]"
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
                setAppendMode(false);
                setPage(1);
              }}
              className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center gap-1.5 cursor-pointer transition-colors ${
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
                setAppendMode(false);
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer border transition-colors ${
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
              setAppendMode(false);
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
              setAppendMode(false);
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
            setAppendMode(false);
            setPage(1);
          }}
          className="w-full px-2.5 min-h-[38px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#17233C] dark:text-slate-100 focus:outline-none focus:border-[#0755E9]"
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
    : categorySlug.toLowerCase() === 'fashion'
    ? isBn
      ? 'ফ্যাশন কালেকশন'
      : 'Fashion Collection'
    : singleBrand && !query && !flag
    ? isBn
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
      ? isBn
        ? `বাংলাদেশে যাচাইকৃত সেলারদের কাছ থেকে ${singleBrand} ব্র্যান্ডের পণ্য কিনুন স্বচ্ছ BDT মূল্যে।`
        : `Shop authentic ${singleBrand} products from verified sellers across Bangladesh at transparent BDT prices.`
      : isBn
      ? 'সেরা মানের পণ্য ও যাচাইকৃত বিক্রেতাদের থেকে সাশ্রয়ী ৳ মূল্যে কিনুন।'
      : 'Discover quality products from verified Bangladesh merchants at transparent BDT prices.');

  const handleLoadMore = () => {
    if (loadingMore || page >= totalPages) return;
    setAppendMode(true);
    setPage((p) => p + 1);
  };

  return (
    <div className="max-w-[1320px] mx-auto px-3 sm:px-4 lg:px-6 py-5 sm:py-6 pb-20 overflow-x-clip">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        {/* Left Sidebar: All Categories + Filters */}
        <aside aria-label="Catalog categories and filters" className="hidden lg:block lg:col-span-3 space-y-5 sticky top-24">
          {categoriesSidebarBlock}
          <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 shadow-[0_1px_3px_rgba(7,27,66,0.04)]">
            {filterFormContent}
          </div>
        </aside>

        {/* Right Main Catalog Area */}
        <div className="lg:col-span-9 min-w-0 space-y-4 sm:space-y-5">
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
            <ChevronRight className="w-3.5 h-3.5 opacity-60 shrink-0" />
            <a
              href="/catalog"
              onClick={spaLinkHandler(() => selectCategory(''))}
              className={`hover:text-[#0755E9] ${!categorySlug ? 'font-semibold text-[#17233C] dark:text-white' : ''}`}
            >
              {ui.allCategories}
            </a>
            {activeCategory && (
              <>
                <ChevronRight className="w-3.5 h-3.5 opacity-60 shrink-0" />
                <span className="font-semibold text-[#17233C] dark:text-white truncate">{activeCategory.name}</span>
              </>
            )}
            {singleBrand && !activeCategory && (
              <>
                <ChevronRight className="w-3.5 h-3.5 opacity-60 shrink-0" />
                <span className="font-semibold text-[#17233C] dark:text-white truncate">{singleBrand}</span>
              </>
            )}
            {subcategory && (
              <>
                <ChevronRight className="w-3.5 h-3.5 opacity-60 shrink-0" />
                <span className="font-semibold text-[#0755E9] truncate">{subcategory}</span>
              </>
            )}
          </nav>

          {/* Header Row: Category Title + Description + Search-within-category + Sort */}
          <div className="flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h1 className="font-display font-extrabold text-xl sm:text-3xl text-[#17233C] dark:text-white tracking-tight break-words">
                    {headingTitle}
                  </h1>
                  {!loading && !loadError && (
                    <span className="px-2.5 py-0.5 rounded-full bg-[#EAF2FF] dark:bg-blue-950/60 text-[#0755E9] dark:text-blue-300 text-[11px] font-bold tabular-nums">
                      {total} {isBn ? 'টি পণ্য' : total === 1 ? 'item' : 'items'}
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400 mt-1">{headingSubtitle}</p>
              </div>
            </div>

            {/* Toolbar: Search inside category + Mobile Filters + Sort */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[#98A2B3] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  aria-label={
                    activeCategory
                      ? isBn
                        ? `${activeCategory.name} ক্যাটাগরিতে খুঁজুন`
                        : `Search in ${activeCategory.name}`
                      : isBn
                      ? 'পণ্য খুঁজুন'
                      : 'Search products'
                  }
                  placeholder={
                    activeCategory
                      ? isBn
                        ? `${activeCategory.name} এর মধ্যে খুঁজুন...`
                        : `Search in ${activeCategory.name}...`
                      : isBn
                      ? 'নাম, ব্র্যান্ড বা ধরন দিয়ে খুঁজুন...'
                      : 'Search by product name or brand...'
                  }
                  className="w-full min-h-[42px] pl-9 pr-9 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm text-[#17233C] dark:text-slate-100 placeholder:text-[#98A2B3] focus:outline-none focus:border-[#0755E9] shadow-[0_1px_2px_rgba(7,27,66,0.03)]"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      setQuery('');
                      setAppendMode(false);
                      setPage(1);
                    }}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-[#98A2B3] hover:text-[#0755E9] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setMobileFilterOpen(true)}
                  className="lg:hidden flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[42px] rounded-xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#17233C] dark:text-slate-100 cursor-pointer"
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
                    setAppendMode(false);
                    setPage(1);
                  }}
                  className="flex-1 sm:flex-none px-3 min-h-[42px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#17233C] dark:text-slate-100 focus:outline-none focus:border-[#0755E9] cursor-pointer"
                >
                  <option value="popular">{isBn ? 'জনপ্রিয়তা অনুযায়ী' : 'Sort: Popularity'}</option>
                  <option value="newest">{isBn ? 'সর্বশেষ পণ্য' : 'Sort: Newest'}</option>
                  <option value="price_asc">{isBn ? 'দাম: কম থেকে বেশি' : 'Price: Low to High'}</option>
                  <option value="price_desc">{isBn ? 'দাম: বেশি থেকে কম' : 'Price: High to Low'}</option>
                  <option value="rating">{isBn ? 'সর্বোচ্চ রেটিং' : 'Highest Rated'}</option>
                </select>
              </div>
            </div>
          </div>

          {/* Category Promotional Banner */}
          <div
            className={`relative rounded-2xl overflow-hidden bg-gradient-to-r ${bannerTheme.gradientClass} border border-[#CFE0FF] dark:border-slate-700 min-h-[140px] sm:min-h-[172px] flex items-center`}
          >
            {bannerTheme.showTechImage ? (
              <img
                src={nexoraTechPromo}
                alt={`${headingTitle} promotion`}
                width={960}
                height={320}
                loading="lazy"
                decoding="async"
                className="absolute inset-0 w-full h-full object-cover object-right opacity-90 dark:opacity-35"
              />
            ) : (
              <div
                aria-hidden="true"
                className="hidden sm:flex absolute right-8 top-1/2 -translate-y-1/2 w-28 h-28 md:w-32 md:h-32 rounded-3xl bg-white/75 dark:bg-slate-900/60 border border-[#CFE0FF] dark:border-slate-700 shadow-sm items-center justify-center text-[#0755E9]/85"
              >
                <CategoryIcon name={activeCategory?.icon_name || 'Sparkles'} className="w-12 h-12 md:w-14 md:h-14" />
              </div>
            )}
            <div
              className={`relative z-10 p-5 sm:p-7 max-w-md ${
                bannerTheme.showTechImage
                  ? 'bg-gradient-to-r from-[#E6F0FF]/95 via-[#E6F0FF]/85 to-transparent dark:from-slate-900/95 dark:via-slate-900/80'
                  : ''
              }`}
            >
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0755E9] dark:text-blue-300">
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                {isBn ? bannerTheme.eyebrowBn : bannerTheme.eyebrowEn}
              </span>
              <h2 className="font-display font-extrabold text-lg sm:text-2xl text-[#071B42] dark:text-white leading-tight mt-1">
                {isBn ? bannerTheme.titleBn : bannerTheme.titleEn}
              </h2>
              <p className="text-xs sm:text-sm text-[#475569] dark:text-slate-300 mt-1">
                {isBn ? bannerTheme.subtitleBn : bannerTheme.subtitleEn}
              </p>
              <button
                type="button"
                onClick={() => {
                  setFlag((prev) => (prev === 'flash' ? '' : 'flash'));
                  setAppendMode(false);
                  setPage(1);
                }}
                className="mt-3.5 inline-flex items-center gap-1.5 px-4 sm:px-5 min-h-[36px] rounded-full bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer"
              >
                <span>{isBn ? bannerTheme.ctaBn : bannerTheme.ctaEn}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Mobile Horizontal Category Selector */}
          <div className="lg:hidden flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
            <button
              type="button"
              onClick={() => selectCategory('')}
              className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                !categorySlug
                  ? 'bg-[#0755E9] text-white border-[#0755E9] shadow-xs'
                  : 'bg-white dark:bg-slate-900 text-[#17233C] dark:text-slate-200 border-[#E4E7EC] dark:border-slate-700'
              }`}
            >
              {ui.allCategories} ({totalCatalogCount})
            </button>
            {categories.map((c) => {
              const selected = activeCategory?.id === c.id || categorySlug.toLowerCase() === c.slug.toLowerCase();
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => selectCategory(c.slug)}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                    selected
                      ? 'bg-[#0755E9] text-white border-[#0755E9] shadow-xs'
                      : 'bg-white dark:bg-slate-900 text-[#17233C] dark:text-slate-200 border-[#E4E7EC] dark:border-slate-700'
                  }`}
                >
                  {c.name}
                  {Number(c.product_count) > 0 && (
                    <span className={`ml-1.5 text-[10px] tabular-nums ${selected ? 'text-blue-100' : 'text-[#0755E9]'}`}>
                      {c.product_count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Subcategory Quick Chips */}
          {subcategories.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              {subcategory && (
                <button
                  type="button"
                  onClick={() => {
                    setSubcategory('');
                    setAppendMode(false);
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
                    setAppendMode(false);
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
          {(activeChips.length > 0 || total > 0) && !loadError && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                {activeChips.map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={chip.clear}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EAF2FF] dark:bg-slate-800 border border-[#BFDBFE] dark:border-slate-700 text-[#0755E9] dark:text-blue-300 font-semibold cursor-pointer hover:bg-[#DCEBFF]"
                  >
                    <span>{chip.label}</span>
                    <X className="w-3 h-3" />
                  </button>
                ))}
                {activeChips.length > 1 && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="text-xs font-semibold text-[#0755E9] hover:underline ml-1 cursor-pointer"
                  >
                    {ui.clearAllFilters}
                  </button>
                )}
              </div>
              <span className="text-[#64748B] dark:text-slate-400 tabular-nums font-medium">
                {ui.showingOf(products.length, total)}
              </span>
            </div>
          )}

          {/* Responsive Product Grid: 3-4 cols desktop, 2 cols mobile */}
          {loadError ? (
            <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 rounded-2xl p-8 text-center space-y-3">
              <AlertCircle className="w-9 h-9 mx-auto text-red-500" />
              <p className="text-sm font-semibold text-red-700 dark:text-red-300">{loadError}</p>
              <button
                type="button"
                onClick={() => {
                  setAppendMode(false);
                  setReloadNonce((n) => n + 1);
                }}
                className="inline-flex items-center gap-1.5 px-5 min-h-[40px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs font-semibold cursor-pointer shadow-xs"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{isBn ? 'আবার চেষ্টা করুন' : 'Retry'}</span>
              </button>
            </div>
          ) : loading ? (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-4" aria-label="Loading products">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-3 space-y-3 animate-pulse"
                >
                  <div className="aspect-[4/3] rounded-xl bg-slate-200/75 dark:bg-slate-800" />
                  <div className="space-y-2">
                    <div className="h-2.5 w-1/3 rounded bg-slate-200/80 dark:bg-slate-800" />
                    <div className="h-3.5 w-full rounded bg-slate-200/80 dark:bg-slate-800" />
                    <div className="h-3.5 w-2/3 rounded bg-slate-200/80 dark:bg-slate-800" />
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <div className="h-4 w-16 rounded bg-slate-200/80 dark:bg-slate-800" />
                    <div className="w-9 h-9 rounded-xl bg-slate-200/80 dark:bg-slate-800" />
                  </div>
                </div>
              ))}
            </div>
          ) : products.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-8 sm:p-12 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#EAF2FF] dark:bg-blue-950/50 flex items-center justify-center text-[#0755E9]">
                <Search className="w-7 h-7" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display font-bold text-lg text-[#17233C] dark:text-white">
                  {activeCategory && activeChips.length <= 1
                    ? isBn
                      ? `${activeCategory.name} ক্যাটাগরিতে এখনো কোনো পণ্য নেই`
                      : `No active products in ${activeCategory.name} yet`
                    : ui.noMatchingProducts}
                </h2>
                <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400 max-w-md mx-auto">
                  {activeCategory && activeChips.length <= 1
                    ? isBn
                      ? 'এই ক্যাটাগরিতে নতুন পণ্য অনুমোদন হলে সাথে সাথে এখানে দেখাবে। নিচের সক্রিয় ক্যাটাগরিগুলো ঘুরে দেখুন।'
                      : 'Approved listings will appear here automatically once sellers add items. Browse other active categories below.'
                    : ui.noMatchingDesc}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {activeChips.length > 1 && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="px-5 min-h-[40px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs font-semibold cursor-pointer"
                  >
                    {ui.clearAllFilters}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => selectCategory('')}
                  className="px-5 min-h-[40px] rounded-xl border border-[#0755E9] text-[#0755E9] hover:bg-[#EAF2FF] dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
                >
                  {isBn ? 'সকল ক্যাটাগরি দেখুন' : 'Browse All Categories'}
                </button>
              </div>
              {activeCategoriesWithStock.length > 0 && (
                <div className="pt-4 border-t border-[#E4E7EC] dark:border-slate-800 space-y-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] dark:text-slate-400">
                    {isBn ? 'পণ্য থাকা জনপ্রিয় ক্যাটাগরি' : 'Categories with available products'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {activeCategoriesWithStock.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => selectCategory(cat.slug)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F7F9FD] dark:bg-slate-800 hover:bg-[#EAF2FF] border border-[#DCE5F5] dark:border-slate-700 text-xs font-semibold text-[#17233C] dark:text-slate-200 hover:text-[#0755E9] cursor-pointer transition-colors"
                      >
                        <CategoryIcon name={cat.icon_name || 'Package'} className="w-3.5 h-3.5 text-[#0755E9]" />
                        <span>{cat.name}</span>
                        <span className="text-[11px] text-[#0755E9] tabular-nums">({cat.product_count})</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-4">
              {products.map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  lang={lang}
                  isWished={wishlistIds.has(p.id)}
                  isCompared={compareIds.has(p.id)}
                  onOpenProduct={handleOpenProduct}
                  onOpenBrand={handleOpenBrand}
                  onOpenStore={handleOpenStore}
                  onQuickView={onQuickView}
                  onAddToCart={onAddToCart}
                  onToggleWishlist={onToggleWishlist}
                  onToggleCompare={onToggleCompare}
                />
              ))}
            </div>
          )}

          {/* Load More + Pagination */}
          {!loadError && !loading && totalPages > 1 && (
            <div className="pt-4 flex flex-col items-center gap-3">
              {page < totalPages && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={handleLoadMore}
                  className="inline-flex items-center gap-2 px-6 min-h-[42px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold shadow-sm cursor-pointer transition-colors"
                >
                  {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {loadingMore
                      ? isBn
                        ? 'লোড হচ্ছে...'
                        : 'Loading more...'
                      : isBn
                      ? `আরও পণ্য দেখুন (${total - products.length})`
                      : `Load More Products (${Math.max(0, total - products.length)} remaining)`}
                  </span>
                </button>
              )}

              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => {
                    setAppendMode(false);
                    setPage((p) => Math.max(1, p - 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="px-4 min-h-[38px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold disabled:opacity-40 cursor-pointer hover:border-[#0755E9]"
                >
                  {ui.previous}
                </button>
                <span className="px-3 text-xs font-semibold text-[#17233C] dark:text-slate-200 tabular-nums">
                  {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => {
                    setAppendMode(false);
                    setPage((p) => Math.min(totalPages, p + 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="px-4 min-h-[38px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold disabled:opacity-40 cursor-pointer hover:border-[#0755E9]"
                >
                  {ui.next}
                </button>
              </div>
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
                {isBn ? `ফলাফল দেখুন (${total})` : `Show Results (${total})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
