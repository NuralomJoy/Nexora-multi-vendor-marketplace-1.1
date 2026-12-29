import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GitCompareArrows, Info, Sparkles, Wrench, X } from 'lucide-react';
import type { AppView, AuthModalMode, BootstrapData, CartItem, Category, Product, User } from './types.ts';
import {
  apiFetch,
  getAuthToken,
  getEffectivePrice,
  invalidateApiCache,
  invalidateCategoriesCache,
  isAbortError,
  isAuthStatusError,
  readCachedBootstrap,
  readCachedCategories,
  setAuthToken,
  spaLinkHandler,
  writeCachedBootstrap,
  writeCachedCategories,
} from './lib/api.ts';
import { type AppLanguage, getUiCopy, resolveLanguage } from './lib/i18n.ts';
import { realtimeClient } from './lib/realtime.ts';
import { networkMonitor } from './lib/networkMonitor.ts';
import { HeaderAndNav } from './components/HeaderAndNav.tsx';
import { HomeView } from './components/HomeView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { NetworkRecoveryOverlay } from './components/NetworkRecoveryOverlay.tsx';

const CatalogView = React.lazy(() => import('./components/CatalogView.tsx').then((m) => ({ default: m.CatalogView })));
const ProductDetailView = React.lazy(() => import('./components/ProductDetailView.tsx').then((m) => ({ default: m.ProductDetailView })));
const CartDrawer = React.lazy(() => import('./components/CartDrawerAndCheckout.tsx').then((m) => ({ default: m.CartDrawer })));
const CheckoutView = React.lazy(() => import('./components/CartDrawerAndCheckout.tsx').then((m) => ({ default: m.CheckoutView })));
const NexoraAuth = React.lazy(() => import('./components/NexoraAuth.tsx').then((m) => ({ default: m.NexoraAuth })));
const CustomerAccountView = React.lazy(() => import('./components/CustomerPortal.tsx').then((m) => ({ default: m.CustomerAccountView })));
const CompareView = React.lazy(() => import('./components/StoreAndCompare.tsx').then((m) => ({ default: m.CompareView })));
const QuickViewModal = React.lazy(() => import('./components/StoreAndCompare.tsx').then((m) => ({ default: m.QuickViewModal })));
const StorefrontView = React.lazy(() => import('./components/StoreAndCompare.tsx').then((m) => ({ default: m.StorefrontView })));
const SellerDashboard = React.lazy(() => import('./components/SellerDashboard.tsx').then((m) => ({ default: m.SellerDashboard })));
const AdminDashboard = React.lazy(() => import('./components/AdminDashboard.tsx').then((m) => ({ default: m.AdminDashboard })));
const NexoraAiPro = React.lazy(() => import('./components/NexoraAiPro.tsx').then((m) => ({ default: m.NexoraAiPro })));
const WishlistPageView = React.lazy(() =>
  import('./components/WishlistAndCartViews.tsx').then((m) => ({ default: m.WishlistPageView }))
);
const CartPageView = React.lazy(() =>
  import('./components/WishlistAndCartViews.tsx').then((m) => ({ default: m.CartPageView }))
);
const AboutPageView = React.lazy(() =>
  import('./components/WishlistAndCartViews.tsx').then((m) => ({ default: m.AboutPageView }))
);
const ContactPageView = React.lazy(() =>
  import('./components/WishlistAndCartViews.tsx').then((m) => ({ default: m.ContactPageView }))
);

function RouteFallback() {
  return (
    <div className="max-w-[1320px] mx-auto px-4 lg:px-6 py-10 space-y-6" aria-busy="true" aria-label="Loading view">
      <div className="h-56 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 animate-pulse" />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-44 rounded-xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 animate-pulse" />
        ))}
      </div>
    </div>
  );
}

function NotFoundView({
  lang,
  onNavigate,
}: {
  lang: AppLanguage;
  onNavigate: (view: AppView) => void;
}) {
  const isBn = lang === 'bn';
  return (
    <div className="max-w-[1320px] mx-auto px-4 lg:px-6 py-16 sm:py-24">
      <div className="max-w-lg mx-auto bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-3xl p-8 sm:p-10 text-center space-y-4 shadow-sm">
        <p className="font-mono text-xs font-bold tracking-widest uppercase text-[#0755E9] dark:text-blue-400">
          HTTP 404
        </p>
        <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-[#071B42] dark:text-white tracking-tight">
          {isBn ? 'পেজটি পাওয়া যায়নি (404)' : 'Page Not Found (404)'}
        </h1>
        <p className="text-sm text-[#475467] dark:text-slate-400 leading-relaxed">
          {isBn
            ? 'আপনি যে ঠিকানাটি খুঁজছেন তা সরানো হয়েছে বা বর্তমানে অনুপলব্ধ।'
            : 'The page you requested does not exist or may have been moved.'}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <a
            href="/"
            onClick={spaLinkHandler(() => onNavigate({ name: 'home' }))}
            className="px-6 min-h-[42px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs sm:text-sm font-semibold inline-flex items-center transition-colors"
          >
            {isBn ? 'হোমপেজে ফিরুন' : 'Back to Home'}
          </a>
          <a
            href="/catalog"
            onClick={spaLinkHandler(() => onNavigate({ name: 'catalog' }))}
            className="px-6 min-h-[42px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-[#F7F9FD] dark:bg-slate-800 hover:border-[#0755E9] text-[#17233C] dark:text-slate-100 text-xs sm:text-sm font-semibold inline-flex items-center transition-colors"
          >
            {isBn ? 'পণ্য ব্রাউজ করুন' : 'Browse Catalog'}
          </a>
        </div>
      </div>
    </div>
  );
}

function parseLocationToView(): AppView {
  try {
    const rawPath = window.location.pathname || '/';
    const pathname = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') || '/' : rawPath;
    const search = new URLSearchParams(window.location.search);
    if (pathname === '/' || pathname === '/index.html') return { name: 'home' };
    if (pathname.startsWith('/category/')) {
      const cat = decodeURIComponent(pathname.replace('/category/', '').split('/')[0] || '');
      if (cat) return { name: 'catalog', category: cat };
      return { name: 'notfound' };
    }
    if (pathname.startsWith('/brand/')) {
      const brand = decodeURIComponent(pathname.replace('/brand/', '').split('/')[0] || '').trim();
      if (brand) return { name: 'catalog', brand };
      return { name: 'notfound' };
    }
    if (pathname === '/catalog' || pathname === '/products') {
      return {
        name: 'catalog',
        category: search.get('category') || undefined,
        brand: search.get('brand') || undefined,
        query: search.get('q') || undefined,
        flag: (search.get('flag') as 'flash' | 'trending' | 'best' | 'new' | 'special' | null) || undefined,
        store: search.get('store') || undefined,
      };
    }
    if (pathname.startsWith('/product/')) {
      const slug = decodeURIComponent(pathname.replace('/product/', '').split('/')[0] || '');
      if (slug) return { name: 'product', slug };
      return { name: 'notfound' };
    }
    if (pathname.startsWith('/store/')) {
      const slug = decodeURIComponent(pathname.replace('/store/', '').split('/')[0] || '');
      if (slug) return { name: 'store', slug };
      return { name: 'notfound' };
    }
    if (pathname === '/wishlist') return { name: 'wishlist' };
    if (pathname === '/cart') return { name: 'cart' };
    if (pathname === '/about') return { name: 'about' };
    if (pathname === '/contact') return { name: 'contact' };
    if (pathname === '/checkout') return { name: 'checkout' };
    if (pathname === '/track') return { name: 'account', tab: 'track' };
    if (pathname === '/support') return { name: 'account', tab: 'support' };
    if (pathname === '/account') {
      const tab = search.get('tab') as
        | 'profile'
        | 'orders'
        | 'wishlist'
        | 'reviews'
        | 'coupons'
        | 'track'
        | 'addresses'
        | 'loyalty'
        | 'support'
        | null;
      return { name: 'account', tab: tab || undefined };
    }
    if (pathname === '/seller') return { name: 'seller' };
    if (pathname === '/admin' || pathname === '/admin/dashboard') return { name: 'admin' };
    if (pathname === '/compare') return { name: 'compare' };
    if (pathname === '/login') return { name: 'auth', mode: 'login' };
    if (pathname === '/register') return { name: 'auth', mode: 'register-customer' };
    if (pathname === '/seller-login') return { name: 'auth', mode: 'seller-login' };
    if (pathname === '/seller-apply' || pathname === '/apply-seller') return { name: 'auth', mode: 'register-seller' };
    if (pathname === '/admin-login' || pathname === '/admin/login') return { name: 'auth', mode: 'admin' };
    if (pathname === '/forgot-password') return { name: 'auth', mode: 'forgot' };
    return { name: 'notfound' };
  } catch {
    return { name: 'home' };
  }
}

function viewToPath(v: AppView): string {
  switch (v.name) {
    case 'home':
      return '/';
    case 'catalog': {
      if (v.category && !v.brand && !v.query && !v.flag && !v.store) {
        return `/category/${encodeURIComponent(v.category)}`;
      }
      if (v.brand && !v.category && !v.query && !v.flag && !v.store) {
        return `/brand/${encodeURIComponent(v.brand)}`;
      }
      const sp = new URLSearchParams();
      if (v.category) sp.set('category', v.category);
      if (v.brand) sp.set('brand', v.brand);
      if (v.query) sp.set('q', v.query);
      if (v.flag) sp.set('flag', v.flag);
      if (v.store) sp.set('store', v.store);
      const qs = sp.toString();
      return qs ? `/catalog?${qs}` : '/catalog';
    }
    case 'product':
      return `/product/${encodeURIComponent(v.slug)}`;
    case 'store':
      return `/store/${encodeURIComponent(v.slug)}`;
    case 'wishlist':
      return '/wishlist';
    case 'cart':
      return '/cart';
    case 'about':
      return '/about';
    case 'contact':
      return '/contact';
    case 'checkout':
      return '/checkout';
    case 'account':
      return v.tab ? `/account?tab=${encodeURIComponent(v.tab)}` : '/account';
    case 'seller':
      return '/seller';
    case 'admin':
      return '/admin/dashboard';
    case 'compare':
      return '/compare';
    case 'notfound':
      return typeof window !== 'undefined' ? window.location.pathname || '/404' : '/404';
    case 'auth':
      switch (v.mode) {
        case 'register-customer':
          return '/register';
        case 'seller-login':
          return '/seller-login';
        case 'register-seller':
          return '/seller-apply';
        case 'admin':
          return '/admin/login';
        case 'forgot':
          return '/forgot-password';
        case 'login':
        default:
          return '/login';
      }
  }
}

const FALLBACK_BOOTSTRAP: BootstrapData = {
  categories: [],
  banners: [],
  stores: [],
  deliveryZones: [
    { id: 1, division: 'Dhaka', standard_charge: 60, express_charge: 120, estimated_days: '1-2 business days', free_threshold: 3000 },
    { id: 2, division: 'Chattogram', standard_charge: 100, express_charge: 180, estimated_days: '2-3 business days', free_threshold: 4000 },
    { id: 3, division: 'Sylhet', standard_charge: 110, express_charge: 190, estimated_days: '2-4 business days', free_threshold: 4500 },
    { id: 4, division: 'Rajshahi', standard_charge: 110, express_charge: 190, estimated_days: '2-4 business days', free_threshold: 4500 },
    { id: 5, division: 'Khulna', standard_charge: 110, express_charge: 190, estimated_days: '2-4 business days', free_threshold: 4500 },
    { id: 6, division: 'Barishal', standard_charge: 120, express_charge: 200, estimated_days: '3-5 business days', free_threshold: 5000 },
    { id: 7, division: 'Rangpur', standard_charge: 120, express_charge: 200, estimated_days: '3-5 business days', free_threshold: 5000 },
    { id: 8, division: 'Mymensingh', standard_charge: 100, express_charge: 180, estimated_days: '2-3 business days', free_threshold: 4000 },
  ],
  paymentMethods: [
    {
      id: 1,
      code: 'cod',
      display_name: 'Cash on Delivery',
      payment_type: 'cod',
      is_enabled: 1,
      sort_order: 1,
      merchant_account: '',
      account_type: 'COD',
      instructions: 'Pay in cash when your parcel arrives.',
      verification_rules: '',
    },
  ],
  faqs: [],
  campaigns: [],
  settings: {
    site_name: 'NEXORA',
    site_tagline: 'Shop Smart. Sell More. Grow Together.',
    currency_code: 'BDT',
    currency_symbol: '৳',
    default_language: 'en',
    theme_mode: 'light',
    primary_color: '#0755E9',
    secondary_color: '#071B42',
    accent_color: '#F97316',
    bg_color: '#F7F9FD',
    announcements: ['Free Delivery on Orders Over ৳999 · Verified Bangladesh Multi-Vendor Marketplace'],
  },
  stats: { total_products: 0, verified_count: 0, awaiting_count: 0 },
  recentReviews: [],
};

export default function App() {
  const [view, setView] = useState<AppView>(() => parseLocationToView());
  const [bootstrap, setBootstrap] = useState<BootstrapData>(() => {
    const cached = readCachedBootstrap<BootstrapData>();
    const cachedCats = readCachedCategories<Category>();
    const base =
      cached && cached.settings
        ? { ...FALLBACK_BOOTSTRAP, ...cached, settings: { ...FALLBACK_BOOTSTRAP.settings, ...cached.settings } }
        : FALLBACK_BOOTSTRAP;
    if ((!base.categories || base.categories.length === 0) && cachedCats && cachedCats.categories.length > 0) {
      return {
        ...base,
        categories: cachedCats.categories,
        popularCategories: cachedCats.popularCategories ?? base.popularCategories,
      };
    }
    return base;
  });
  const [categoriesLoading, setCategoriesLoading] = useState<boolean>(() => {
    const cached = readCachedBootstrap<BootstrapData>();
    const cachedCats = readCachedCategories<Category>();
    return !(cached?.categories?.length || cachedCats?.categories?.length);
  });
  const [categoriesError, setCategoriesError] = useState('');
  const [backendNotice, setBackendNotice] = useState('');
  const [homeProducts, setHomeProducts] = useState<Product[]>(() => {
    const cached = readCachedBootstrap<BootstrapData>();
    return Array.isArray(cached?.homeProducts) ? cached.homeProducts : [];
  });
  const [aiChatRequested, setAiChatRequested] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authError, setAuthError] = useState('');
  const [adminNeedsClaim, setAdminNeedsClaim] = useState(false);
  const [adminNeedsSetup, setAdminNeedsSetup] = useState(false);
  const [adminHasEnvPasscode, setAdminHasEnvPasscode] = useState(false);
  const [googleOAuthEnabled, setGoogleOAuthEnabled] = useState(false);

  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [wishlistProducts, setWishlistProducts] = useState<Product[]>([]);
  const [compareItems, setCompareItems] = useState<Product[]>([]);
  const [recentlyViewed, setRecentlyViewed] = useState<Product[]>([]);
  const [quickViewProduct, setQuickViewProduct] = useState<Product | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login');
  const [langOverride, setLangOverride] = useState<AppLanguage | null>(null);
  const [toast, setToast] = useState('');
  const [activeSeoProduct, setActiveSeoProduct] = useState<Product | null>(null);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2800);
  }, []);

  const authCheckedRef = useRef(false);
  const authVersionRef = useRef(0);
  const inflightAuthRef = useRef<Promise<void> | null>(null);
  const inflightCategoriesRef = useRef<Promise<void> | null>(null);

  const loadCategories = useCallback(async (forceFresh = false) => {
    if (inflightCategoriesRef.current && !forceFresh) {
      return inflightCategoriesRef.current;
    }
    if (bootstrapRef.current?.categories?.length === 0 || forceFresh) {
      setCategoriesLoading(true);
    }
    setCategoriesError('');
    const task = (async () => {
      try {
        const res = await apiFetch<{ categories: Category[]; popularCategories?: Category[] }>('/categories', {
          cacheMode: forceFresh ? 'no-store' : 'default',
          timeoutMs: 15_000,
        });
        if (Array.isArray(res.categories)) {
          setBootstrap((prev) => ({
            ...prev,
            categories: res.categories,
            popularCategories: Array.isArray(res.popularCategories) ? res.popularCategories : prev.popularCategories,
          }));
          writeCachedCategories({
            categories: res.categories,
            popularCategories: Array.isArray(res.popularCategories) ? res.popularCategories : undefined,
          });
        }
        setCategoriesError('');
      } catch (err) {
        if (!isAbortError(err)) {
          setCategoriesError(
            err instanceof Error
              ? err.message
              : 'Unable to load product categories right now.'
          );
        }
      } finally {
        setCategoriesLoading(false);
        inflightCategoriesRef.current = null;
      }
    })();
    inflightCategoriesRef.current = task;
    return task;
  }, []);

  const loadBootstrap = useCallback(async (forceFresh = false) => {
    try {
      let boot: BootstrapData | null = null;
      if (!forceFresh && typeof window !== 'undefined') {
        const win = window as unknown as { __NEXORA_BOOT__?: Promise<BootstrapData | null> };
        if (win.__NEXORA_BOOT__) {
          const pending = win.__NEXORA_BOOT__;
          delete win.__NEXORA_BOOT__;
          boot = await pending;
        }
      }

      if (!boot) {
        boot = await apiFetch<BootstrapData>('/bootstrap?includeProducts=1', {
          cacheMode: forceFresh ? 'no-store' : 'default',
        });
      }

      setBootstrap(boot);
      writeCachedBootstrap(boot);
      setCategoriesError('');
      setCategoriesLoading(false);
      if (Array.isArray(boot.homeProducts)) {
        setHomeProducts(boot.homeProducts);
      } else {
        const prodRes = await apiFetch<{ items: Product[] }>('/products?limit=40&includeFacets=0', {
          cacheMode: forceFresh ? 'no-store' : 'default',
        });
        setHomeProducts(prodRes.items);
      }
      setBackendNotice('');
    } catch (err) {
      setBootstrap((prev) => prev || FALLBACK_BOOTSTRAP);
      const msg = err instanceof Error ? err.message : '';
      setBackendNotice(
        /DATABASE_URL is (not configured|required)|Persistent PostgreSQL database/i.test(msg)
          ? 'Database Not Configured: Set DATABASE_URL in Vercel or server environment variables to connect Supabase PostgreSQL.'
          : msg || 'Backend service is currently unavailable.'
      );
    }
  }, []);

  const loadCart = async () => {
    try {
      const res = await apiFetch<{ items: CartItem[] }>('/cart');
      setCartItems(res.items);
    } catch (err) {
      // Preserve cart items during network outages/timeouts; clear only on explicit auth rejection.
      if (isAuthStatusError(err)) {
        setCartItems([]);
      }
    }
  };

  const loadWishlist = async (loggedIn: boolean) => {
    if (!loggedIn) {
      setWishlistProducts([]);
      return;
    }
    try {
      const res = await apiFetch<{ items: Product[] }>('/wishlist');
      setWishlistProducts(res.items);
    } catch (err) {
      // Preserve wishlist items during network outages/timeouts; clear only on explicit auth rejection.
      if (isAuthStatusError(err)) {
        setWishlistProducts([]);
      }
    }
  };

  const loadUnreadNotifications = useCallback(async (loggedIn: boolean) => {
    if (!loggedIn) {
      setUnreadNotificationCount(0);
      return;
    }
    try {
      const res = await apiFetch<{ unreadNotificationCount?: number; loyaltyPoints?: number }>('/orders/my');
      setUnreadNotificationCount(Number(res.unreadNotificationCount || 0));
      if (res.loyaltyPoints !== undefined) {
        setUser((prev) => (prev ? { ...prev, loyalty_points: Number(res.loyaltyPoints) } : prev));
      }
    } catch {
      // ignore transient notification check errors
    }
  }, []);

  const checkAuth = useCallback(async () => {
    if (inflightAuthRef.current) {
      return inflightAuthRef.current;
    }
    authCheckedRef.current = true;
    const version = authVersionRef.current;
    setAuthError('');
    const task = (async () => {
      try {
        const res = await apiFetch<{
          user: User | null;
          adminNeedsClaim: boolean;
          adminNeedsSetup?: boolean;
          adminHasEnvPasscode: boolean;
          googleOAuthEnabled?: boolean;
        }>('/auth/me', { timeoutMs: 25_000 });
        if (version !== authVersionRef.current) return;
        setUser(res.user);
        setAuthError('');
        setAdminNeedsClaim(res.adminNeedsClaim);
        setAdminNeedsSetup(Boolean(res.adminNeedsSetup));
        setAdminHasEnvPasscode(res.adminHasEnvPasscode);
        setGoogleOAuthEnabled(Boolean(res.googleOAuthEnabled));
        setAuthChecked(true);
        await loadWishlist(Boolean(res.user));
        if (version !== authVersionRef.current) return;
        if (res.user) {
          loadUnreadNotifications(true).catch(() => {});
        } else {
          setUnreadNotificationCount(0);
        }
      } catch (err) {
        if (version !== authVersionRef.current) return;
        // Only clear the active session when the server explicitly rejects auth (401/403).
        // Transient timeouts, aborts, or mobile network hiccups must not force-logout a signed-in user.
        if (isAuthStatusError(err)) {
          setAuthToken(null);
          setUser(null);
          setUnreadNotificationCount(0);
          setAuthError('');
          setAuthChecked(true);
        } else if (!isAbortError(err)) {
          if (!userRef.current) {
            setAuthError(
              err instanceof Error
                ? err.message
                : 'Unable to verify your session right now. Please try again.'
            );
          }
          // Keep authChecked false only when user has never been verified and we're showing retry UI on protected routes?
          // Better: leave authChecked true on non-protected routes or let protected routes inspect authError explicitly!
        }
      } finally {
        if (version === authVersionRef.current) {
          inflightAuthRef.current = null;
        }
      }
    })();
    inflightAuthRef.current = task;
    return task;
  }, [loadUnreadNotifications]);

  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const bootstrapRef = useRef<BootstrapData | null>(bootstrap);
  bootstrapRef.current = bootstrap;

  useEffect(() => {
    loadCategories().catch(() => {});
    loadBootstrap().catch(() => {});
    loadCart().catch(() => {});
    const initialViewName = parseLocationToView().name;
    const isProtectedView =
      initialViewName === 'admin' ||
      initialViewName === 'seller' ||
      initialViewName === 'account' ||
      initialViewName === 'checkout' ||
      initialViewName === 'auth';

    let deferredAuthTimer: ReturnType<typeof setTimeout> | null = null;
    if (isProtectedView || getAuthToken()) {
      checkAuth().catch(() => {});
    } else {
      deferredAuthTimer = setTimeout(() => {
        deferredAuthTimer = null;
        if (authCheckedRef.current) return;
        const run = () => {
          if (!authCheckedRef.current) checkAuth().catch(() => {});
        };
        if ('requestIdleCallback' in window) {
          (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback(run, {
            timeout: 800,
          });
        } else {
          run();
        }
      }, 250);
    }

    let bootstrapTimer: ReturnType<typeof setTimeout> | null = null;
    let cartTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleBootstrap = () => {
      invalidateApiCache();
      if (bootstrapTimer) clearTimeout(bootstrapTimer);
      bootstrapTimer = setTimeout(() => {
        bootstrapTimer = null;
        loadBootstrap(true).catch(() => {});
      }, 250);
    };

    const scheduleCart = () => {
      if (cartTimer) clearTimeout(cartTimer);
      cartTimer = setTimeout(() => {
        cartTimer = null;
        loadCart().catch(() => {});
      }, 250);
    };

    const unsubscribe = realtimeClient.subscribe((msg) => {
      if (msg.type === 'product:created') {
        const prod = msg.payload?.product as Product | undefined;
        if (prod && (prod.status === 'approved' || prod.status === 'published')) {
          setHomeProducts((prev) => (prev.some((p) => p.id === prod.id) ? prev.map((p) => (p.id === prod.id ? prod : p)) : [prod, ...prev]));
          scheduleBootstrap();
        }
      } else if (msg.type === 'product:updated') {
        const prod = msg.payload?.product as Product | undefined;
        if (!prod) return;
        setHomeProducts((prev) => {
          if (prod.status !== 'approved' && prod.status !== 'published') {
            return prev.filter((p) => p.id !== prod.id);
          }
          return prev.some((p) => p.id === prod.id) ? prev.map((p) => (p.id === prod.id ? prod : p)) : [prod, ...prev];
        });
        setRecentlyViewed((prev) => prev.map((p) => (p.id === prod.id ? prod : p)));
        setCompareItems((prev) => prev.map((p) => (p.id === prod.id ? prod : p)));
        setQuickViewProduct((prev) => (prev && prev.id === prod.id ? prod : prev));
        scheduleCart();
        scheduleBootstrap();
      } else if (msg.type === 'product:deleted') {
        const deletedId = Number(msg.payload?.id);
        if (!deletedId) return;
        setHomeProducts((prev) => prev.filter((p) => p.id !== deletedId));
        setRecentlyViewed((prev) => prev.filter((p) => p.id !== deletedId));
        setCompareItems((prev) => prev.filter((p) => p.id !== deletedId));
        setWishlistProducts((prev) => prev.filter((p) => p.id !== deletedId));
        setQuickViewProduct((prev) => (prev && prev.id === deletedId ? null : prev));
        scheduleCart();
        scheduleBootstrap();
      } else if (msg.type === 'category:changed') {
        invalidateApiCache();
        loadCategories(true).catch(() => {});
        scheduleBootstrap();
      } else if (
        msg.type === 'banner:changed' ||
        msg.type === 'settings:changed' ||
        msg.type === 'store:changed'
      ) {
        scheduleBootstrap();
      } else if (msg.type === 'reconnected') {
        if (msg.payload?.polling === true) {
          // Gentle background sync without nuking caches on idle polling ticks
          loadCart().catch(() => {});
          if (userRef.current) loadWishlist(true).catch(() => {});
        } else {
          scheduleBootstrap();
          loadCategories(true).catch(() => {});
          scheduleCart();
          if (userRef.current) {
            loadWishlist(true).catch(() => {});
          }
        }
      }
    });

    return () => {
      if (deferredAuthTimer) clearTimeout(deferredAuthTimer);
      if (bootstrapTimer) clearTimeout(bootstrapTimer);
      if (cartTimer) clearTimeout(cartTimer);
      unsubscribe();
    };
  }, [loadBootstrap, loadCategories, checkAuth]);

  // Preload dynamic LCP hero banner image if not already preloaded in <head>
  useEffect(() => {
    const heroImg = bootstrap?.banners?.[0]?.image_url;
    if (!heroImg || !((heroImg.startsWith('/') && !heroImg.startsWith('//')) || heroImg.startsWith('https://') || heroImg.startsWith('http://'))) return;
    if (document.querySelector('link[data-lcp-preload]')) return;
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'image';
    link.href = heroImg;
    link.setAttribute('fetchpriority', 'high');
    link.setAttribute('data-lcp-preload', '1');
    document.head.appendChild(link);
  }, [bootstrap]);

  useEffect(() => {
    const onPopState = () => {
      setView(parseLocationToView());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const payStatus = sp.get('payment');
      const payOrder = sp.get('order');
      const refParam = sp.get('ref');
      if (payStatus) {
        if (payStatus === 'success') {
          showToast(
            payOrder
              ? `Payment verified for order ${payOrder}.`
              : 'Online payment verified successfully.'
          );
          loadCart().catch(() => {});
          loadBootstrap(true).catch(() => {});
          if (getAuthToken()) {
            checkAuth().catch(() => {});
          }
        } else if (payStatus === 'cancelled') {
          showToast(
            payOrder
              ? `Payment was cancelled for order ${payOrder}.`
              : 'Online payment was cancelled.'
          );
        } else {
          showToast(
            payOrder
              ? `Payment verification failed for order ${payOrder}.`
              : 'Online payment failed.'
          );
        }
        sp.delete('payment');
        sp.delete('order');
        const cleaned = sp.toString();
        window.history.replaceState(null, '', window.location.pathname + (cleaned ? `?${cleaned}` : ''));
      } else if (refParam && !getAuthToken()) {
        sessionStorage.setItem('nexora_pending_ref', refParam.trim().toUpperCase());
      }
    } catch {
      // ignore query param error
    }
  }, [checkAuth, loadBootstrap, showToast]);

  // Apply dynamic theme tokens, dark mode, favicon, language, and SEO metadata from Admin Settings
  const activeLang = resolveLanguage(bootstrap?.settings?.default_language, langOverride);
  const ui = getUiCopy(activeLang);

  useEffect(() => {
    const settings = bootstrap?.settings;
    const isDark = settings?.theme_mode === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.lang = activeLang;

    const root = document.documentElement.style;
    root.setProperty('--brand-primary', settings?.primary_color || '#0755E9');
    root.setProperty('--brand-secondary', settings?.secondary_color || '#071B42');
    root.setProperty('--brand-accent', settings?.accent_color || '#F97316');
    root.setProperty('--brand-bg', isDark ? '#020617' : settings?.bg_color || '#F7F9FD');
    if (settings?.font_family) {
      root.setProperty('--brand-font', `'${settings.font_family}', 'Inter', sans-serif`);
      document.body.style.fontFamily = `'${settings.font_family}', 'Inter', sans-serif`;
    }

    if (settings?.site_favicon_url) {
      let iconEl = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!iconEl) {
        iconEl = document.createElement('link');
        iconEl.rel = 'icon';
        document.head.appendChild(iconEl);
      }
      iconEl.href = settings.site_favicon_url;
    }

    const siteName = settings?.site_name || 'NEXORA';
    const siteTagline = settings?.site_tagline || 'Shop Smart. Sell More. Grow Together.';
    const customHomeTitle = settings?.seo_meta_title?.trim();
    const customHomeDesc = settings?.seo_meta_description?.trim();
    let title =
      view.name === 'home' && customHomeTitle
        ? customHomeTitle
        : `${siteName} – Bangladesh Multi-Vendor Marketplace`;
    let desc =
      view.name === 'home'
        ? customHomeDesc ||
          'Shop verified electronics, fashion, and lifestyle products in Bangladesh with NEXORA. Discover trusted sellers, competitive prices, and convenient payment options.'
        : settings?.site_description ||
          'Shop verified electronics, fashion, and lifestyle products in Bangladesh with NEXORA. Discover trusted sellers, competitive prices, and convenient payment options.';

    const isNoIndexNoFollow =
      settings?.seo_robots_index === false ||
      view.name === 'admin' ||
      view.name === 'seller' ||
      view.name === 'checkout' ||
      view.name === 'cart' ||
      view.name === 'wishlist' ||
      view.name === 'account' ||
      view.name === 'auth' ||
      view.name === 'notfound';

    const isSearchResultsPage = view.name === 'catalog' && Boolean(view.query && view.query.trim());
    const robotsDirective = isNoIndexNoFollow
      ? 'noindex, nofollow'
      : isSearchResultsPage
      ? 'noindex, follow'
      : 'index, follow';

    const canonicalProdOrigin = 'https://nexora-multi-vendor-marketplace-1-1.vercel.app';
    let siteOrigin = canonicalProdOrigin;
    const rawCanonicalOverride = settings?.canonical_base_url?.trim().replace(/\/+$/, '');
    if (rawCanonicalOverride) {
      try {
        const parsedCanonical = new URL(rawCanonicalOverride);
        const h = parsedCanonical.hostname.toLowerCase();
        if (parsedCanonical.protocol === 'https:' && h && h !== 'localhost' && h !== '127.0.0.1' && !h.endsWith('.local')) {
          siteOrigin = parsedCanonical.origin;
        }
      } catch {
        // ignore invalid canonical override
      }
    }
    const orgSchema = {
      '@type': 'Organization',
      name: siteName,
      url: `${siteOrigin}/`,
      logo: `${siteOrigin}/nexora-icon-512.png`,
      description: siteTagline,
      contactPoint: settings?.support_phone
        ? {
            '@type': 'ContactPoint',
            telephone: settings.support_phone,
            contactType: 'customer service',
            areaServed: 'BD',
          }
        : undefined,
    };

    const canonicalUrl = `${siteOrigin}${viewToPath(view)}`;
    const rawCustomOg = settings?.seo_og_image_url?.trim();
    let ogImageUrl =
      rawCustomOg && (rawCustomOg.startsWith('https://') || (rawCustomOg.startsWith('/') && !rawCustomOg.startsWith('//')))
        ? rawCustomOg.startsWith('/')
          ? `${siteOrigin}${rawCustomOg}`
          : rawCustomOg
        : `${siteOrigin}/nexora-icon-512.png`;
    let ldJson: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@graph':
        view.name === 'home'
          ? [
              orgSchema,
              {
                '@type': 'WebSite',
                name: siteName,
                alternateName: 'NEXORA Bangladesh',
                url: `${siteOrigin}/`,
                description: 'Shop Smart. Sell More. Grow Together. NEXORA is a Bangladesh multi-vendor marketplace.',
                potentialAction: {
                  '@type': 'SearchAction',
                  target: `${siteOrigin}/catalog?q={search_term_string}`,
                  'query-input': 'required name=search_term_string',
                },
              },
              {
                '@type': 'WebPage',
                name: title,
                description: desc,
                url: canonicalUrl,
                inLanguage: activeLang === 'bn' ? 'bn-BD' : 'en-BD',
              },
            ]
          : [
              orgSchema,
              {
                '@type': 'WebPage',
                name: title,
                description: desc,
                url: canonicalUrl,
                inLanguage: activeLang === 'bn' ? 'bn-BD' : 'en-BD',
              },
            ],
    };

    if (view.name === 'catalog') {
      const cat = bootstrap?.categories.find((c) => c.slug === view.category);
      if (cat) {
        title = `${cat.name} | ${siteName} Marketplace`;
        desc = cat.description || `Browse ${cat.name} products in BDT on ${siteName} Marketplace Bangladesh.`;
        ldJson = {
          '@context': 'https://schema.org',
          '@graph': [
            orgSchema,
            {
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Home', item: `${siteOrigin}/` },
                { '@type': 'ListItem', position: 2, name: 'Catalog', item: `${siteOrigin}/catalog` },
                { '@type': 'ListItem', position: 3, name: cat.name, item: `${siteOrigin}/category/${encodeURIComponent(cat.slug)}` },
              ],
            },
          ],
        };
      } else if (view.brand && !view.query && !view.flag) {
        title = `${view.brand} Products in Bangladesh | ${siteName}`;
        desc = `Shop authentic ${view.brand} products from verified sellers across Bangladesh with transparent BDT pricing on ${siteName}.`;
        ldJson = {
          '@context': 'https://schema.org',
          '@graph': [
            orgSchema,
            {
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Home', item: `${siteOrigin}/` },
                { '@type': 'ListItem', position: 2, name: 'Catalog', item: `${siteOrigin}/catalog` },
                { '@type': 'ListItem', position: 3, name: view.brand, item: `${siteOrigin}/brand/${encodeURIComponent(view.brand)}` },
              ],
            },
          ],
        };
      } else if (view.flag === 'flash') {
        title = `Flash Deals | ${siteName} Marketplace`;
      } else if (view.flag === 'best') {
        title = `Best Sellers | ${siteName} Marketplace`;
      } else if (view.flag === 'new') {
        title = `New Arrivals | ${siteName} Marketplace`;
      } else if (view.flag === 'special') {
        title = `Special Offers | ${siteName} Marketplace`;
      } else if (view.query) {
        title = `Search: ${view.query} | ${siteName}`;
      } else {
        title = `All Categories & Products | ${siteName}`;
      }
    } else if (view.name === 'product') {
      const matched =
        (activeSeoProduct && activeSeoProduct.slug === view.slug ? activeSeoProduct : null) ||
        homeProducts.find((p) => p.slug === view.slug);
      if (matched) {
        title = `${matched.name} — ${matched.brand} | ${siteName}`;
        desc = matched.description || desc;
        const effective = getEffectivePrice(matched.selling_price, matched.discount_percent);
        const productUrl = `${siteOrigin}/product/${encodeURIComponent(matched.slug)}`;
        const productSchema: Record<string, unknown> = {
          '@type': 'Product',
          name: matched.name,
          description: matched.description || desc,
          brand: { '@type': 'Brand', name: matched.brand },
          category: matched.category_name,
          sku: String(matched.id),
          url: productUrl,
          offers: {
            '@type': 'Offer',
            priceCurrency: 'BDT',
            price: effective,
            availability: matched.stock_qty > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
            itemCondition:
              matched.condition === 'refurbished'
                ? 'https://schema.org/RefurbishedCondition'
                : 'https://schema.org/NewCondition',
            url: productUrl,
          },
        };
        if (matched.image_url) {
          const resolvedProdImg = matched.image_url.startsWith('http')
            ? matched.image_url
            : `${siteOrigin}${matched.image_url}`;
          ogImageUrl = resolvedProdImg;
          productSchema.image = [resolvedProdImg];
        }
        if (matched.review_count > 0 && matched.rating_avg > 0) {
          productSchema.aggregateRating = {
            '@type': 'AggregateRating',
            ratingValue: Number(matched.rating_avg.toFixed(1)),
            reviewCount: matched.review_count,
          };
        }
        ldJson = {
          '@context': 'https://schema.org',
          '@graph': [
            orgSchema,
            {
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Home', item: `${siteOrigin}/` },
                {
                  '@type': 'ListItem',
                  position: 2,
                  name: matched.category_name || 'Catalog',
                  item: matched.category_slug
                    ? `${siteOrigin}/category/${encodeURIComponent(matched.category_slug)}`
                    : `${siteOrigin}/catalog`,
                },
                { '@type': 'ListItem', position: 3, name: matched.name, item: productUrl },
              ],
            },
            productSchema,
          ],
        };
      } else {
        title = `Product Details | ${siteName}`;
      }
    } else if (view.name === 'store') {
      const matchedStore = bootstrap?.stores.find((s) => s.slug === view.slug);
      title = matchedStore ? `${matchedStore.name} Storefront | ${siteName}` : `Seller Storefront | ${siteName}`;
      if (matchedStore) {
        desc = matchedStore.description || desc;
        ldJson = {
          '@context': 'https://schema.org',
          '@type': 'Store',
          name: matchedStore.name,
          description: matchedStore.description || desc,
          address: {
            '@type': 'PostalAddress',
            addressLocality: matchedStore.district,
            addressRegion: matchedStore.division,
            addressCountry: 'BD',
          },
          url: `${siteOrigin}/store/${encodeURIComponent(matchedStore.slug)}`,
        };
      }
    } else if (view.name === 'seller') {
      title = `Seller Center | ${siteName}`;
    } else if (view.name === 'admin') {
      title = `Admin Console | ${siteName}`;
    } else if (view.name === 'wishlist') {
      title = `My Wishlist | ${siteName}`;
    } else if (view.name === 'cart') {
      title = `My Cart | ${siteName}`;
    } else if (view.name === 'about') {
      title = `About ${siteName} | Bangladesh Multi-Vendor Marketplace`;
    } else if (view.name === 'contact') {
      title = `Contact & Support | ${siteName}`;
    } else if (view.name === 'checkout') {
      title = `Checkout | ${siteName}`;
    } else if (view.name === 'account') {
      title = `Customer Account | ${siteName}`;
    } else if (view.name === 'compare') {
      title = `Compare Products | ${siteName}`;
    } else if (view.name === 'notfound') {
      title = `Page Not Found (404) | ${siteName}`;
      desc = `The requested page could not be found on ${siteName}.`;
    } else if (view.name === 'auth') {
      switch (view.mode) {
        case 'register-customer':
          title = `Register | ${siteName}`;
          break;
        case 'seller-login':
          title = `Seller Login | ${siteName}`;
          break;
        case 'register-seller':
          title = `Seller Application | ${siteName}`;
          break;
        case 'admin':
          title = `Admin Login | ${siteName}`;
          break;
        case 'forgot':
          title = `Reset Password | ${siteName}`;
          break;
        default:
          title = `Login | ${siteName}`;
          break;
      }
    }

    const cleanDesc = desc.replace(/\s+/g, ' ').trim().slice(0, 165);

    document.title = title;
    document.documentElement.lang = activeLang === 'bn' ? 'bn' : 'en';
    const setMeta = (selector: string, attr: 'name' | 'property', key: string, content: string) => {
      let el = document.querySelector<HTMLMetaElement>(selector);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.content = content;
    };

    setMeta('meta[name="description"]', 'name', 'description', cleanDesc);
    if (settings?.seo_keywords?.trim()) {
      setMeta('meta[name="keywords"]', 'name', 'keywords', settings.seo_keywords.trim());
    }
    setMeta('meta[name="robots"]', 'name', 'robots', robotsDirective);
    setMeta('meta[property="og:site_name"]', 'property', 'og:site_name', siteName);
    setMeta('meta[property="og:title"]', 'property', 'og:title', title);
    setMeta('meta[property="og:description"]', 'property', 'og:description', cleanDesc);
    setMeta('meta[property="og:url"]', 'property', 'og:url', canonicalUrl);
    setMeta('meta[property="og:image"]', 'property', 'og:image', ogImageUrl);
    setMeta('meta[property="og:locale"]', 'property', 'og:locale', activeLang === 'bn' ? 'bn_BD' : 'en_US');
    setMeta('meta[name="twitter:card"]', 'name', 'twitter:card', 'summary_large_image');
    setMeta('meta[name="twitter:title"]', 'name', 'twitter:title', title);
    setMeta('meta[name="twitter:description"]', 'name', 'twitter:description', cleanDesc);
    setMeta('meta[name="twitter:image"]', 'name', 'twitter:image', ogImageUrl);

    let canonicalEl = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonicalEl) {
      canonicalEl = document.createElement('link');
      canonicalEl.rel = 'canonical';
      document.head.appendChild(canonicalEl);
    }
    canonicalEl.href = canonicalUrl;

    let ldEl = document.querySelector<HTMLScriptElement>('script#nexora-ld-json');
    if (!ldEl) {
      ldEl = document.createElement('script');
      ldEl.id = 'nexora-ld-json';
      ldEl.type = 'application/ld+json';
      document.head.appendChild(ldEl);
    }
    ldEl.textContent = JSON.stringify(ldJson).replace(/</g, '\\u003c');
  }, [view, bootstrap, homeProducts, activeSeoProduct, activeLang]);

  const navigate = useCallback((nextView: AppView) => {
    setView(nextView);
    const nextPath = viewToPath(nextView);
    if (window.location.pathname + window.location.search !== nextPath) {
      window.history.pushState(null, '', nextPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleBack = useCallback(() => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      navigate({ name: 'home' });
    }
  }, [navigate]);

  const handleOpenAuthModal = useCallback(
    (mode: AuthModalMode = 'login') => {
      if (!authCheckedRef.current) {
        checkAuth().catch(() => {});
      }
      setAuthModalMode(mode);
      setAuthModalOpen(true);
    },
    [checkAuth]
  );

  const handleAuthSuccess = async (loggedInUser: User, token: string) => {
    authVersionRef.current += 1;
    inflightAuthRef.current = null;
    authCheckedRef.current = true;
    setAuthError('');
    setAuthToken(token);
    setUser(loggedInUser);
    setAuthChecked(true);
    setAuthModalOpen(false);

    if (loggedInUser.role === 'admin') {
      navigate({ name: 'admin' });
    } else if (loggedInUser.role === 'seller') {
      navigate({ name: 'seller' });
      if (loggedInUser.storeStatus === 'pending') {
        showToast(
          activeLang === 'bn'
            ? 'সেলার আবেদন জমা হয়েছে! অ্যাডমিন অনুমোদনের পর আপনার স্টোর সক্রিয় হবে।'
            : 'Seller application submitted! Your store is pending Admin approval.'
        );
      } else {
        showToast(activeLang === 'bn' ? 'সেলার প্যানেলে স্বাগতম!' : 'Welcome to Seller Panel!');
      }
    } else {
      if (view.name === 'auth') {
        navigate({ name: 'account' });
      }
      showToast(activeLang === 'bn' ? `স্বাগতম, ${loggedInUser.name}` : `Welcome back, ${loggedInUser.name}`);
    }

    // Hydrate cart, wishlist, and unread count in the background without an extra redundant /auth/me round-trip
    apiFetch<{ items: CartItem[] }>('/cart/merge', { method: 'POST', body: JSON.stringify({}), timeoutMs: 15_000 })
      .then((merged) => setCartItems(merged.items))
      .catch(() => loadCart().catch(() => {}));
    loadWishlist(true).catch(() => {});
    loadUnreadNotifications(true).catch(() => {});
  };

  const handleLogout = useCallback(() => {
    authVersionRef.current += 1;
    inflightAuthRef.current = null;
    setAuthError('');
    setAuthToken(null);
    setUser(null);
    setWishlistProducts([]);
    setUnreadNotificationCount(0);
    invalidateApiCache();
    invalidateCategoriesCache();
    navigate({ name: 'home' });
    showToast('Signed out.');
    apiFetch('/auth/logout', { method: 'POST', timeoutMs: 10_000 })
      .catch(() => {})
      .finally(() => {
        loadCart().catch(() => {});
      });
  }, [navigate, showToast]);

  const handleAddToCart = useCallback(async (product: { id: number; name: string }, quantity = 1, variantLabel = 'Standard') => {
    try {
      const res = await apiFetch<{ items: CartItem[] }>('/cart', {
        method: 'POST',
        body: JSON.stringify({ productId: product.id, quantity, variantLabel }),
      });
      setCartItems(res.items);
      showToast(`Added "${product.name}" to cart`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to add item');
    }
  }, [showToast]);

  const handleAddToCartDefault = useCallback((p: Product) => {
    handleAddToCart(p, 1, 'Standard');
  }, [handleAddToCart]);

  const handleBuyNow = useCallback((product: Product, quantity = 1, variantLabel = 'Standard') => {
    navigate({ name: 'checkout', directProduct: { product, quantity, variantLabel } });
  }, [navigate]);

  const handleBuyNowDefault = useCallback((p: Product) => {
    handleBuyNow(p, 1, 'Standard');
  }, [handleBuyNow]);

  const handleUpdateCartQty = async (cartItemId: number, qty: number) => {
    try {
      const res = await apiFetch<{ items: CartItem[] }>(`/cart/${cartItemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity: qty }),
      });
      setCartItems(res.items);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update quantity');
    }
  };

  const handleRemoveCartItem = async (cartItemId: number) => {
    try {
      const res = await apiFetch<{ items: CartItem[] }>(`/cart/${cartItemId}`, {
        method: 'DELETE',
      });
      setCartItems(res.items);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to remove item');
    }
  };

  const handleClearCart = async () => {
    try {
      const res = await apiFetch<{ items: CartItem[] }>('/cart', {
        method: 'DELETE',
      });
      setCartItems(res.items || []);
      showToast(activeLang === 'bn' ? 'শপিং কার্ট খালি করা হয়েছে।' : 'Shopping cart cleared.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to clear cart');
    }
  };

  const handleToggleWishlist = useCallback(async (productId: number) => {
    if (!userRef.current) {
      handleOpenAuthModal('login');
      showToast('Sign in to save items to your wishlist');
      return;
    }
    try {
      const res = await apiFetch<{ wished: boolean }>('/wishlist/toggle', {
        method: 'POST',
        body: JSON.stringify({ productId }),
      });
      await loadWishlist(true);
      showToast(res.wished ? 'Saved to Wishlist' : 'Removed from Wishlist');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update wishlist');
    }
  }, [handleOpenAuthModal, showToast]);

  const handleClearWishlist = useCallback(async () => {
    if (!userRef.current) {
      setWishlistProducts([]);
      return;
    }
    try {
      await apiFetch<{ items: Product[] }>('/wishlist', {
        method: 'DELETE',
      });
      setWishlistProducts([]);
      showToast(activeLang === 'bn' ? 'উইশলিস্ট খালি করা হয়েছে।' : 'Wishlist cleared.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to clear wishlist');
    }
  }, [activeLang, showToast]);

  const handleToggleCompare = useCallback((product: Product) => {
    setCompareItems((prev) => {
      if (prev.some((p) => p.id === product.id)) {
        return prev.filter((p) => p.id !== product.id);
      }
      if (prev.length >= 4) {
        showToast('You can compare up to 4 products at a time.');
        return prev;
      }
      showToast(`Added to compare (${prev.length + 1}/4)`);
      return [...prev, product];
    });
  }, [showToast]);

  const handleViewedProduct = useCallback((product: Product) => {
    setActiveSeoProduct(product);
    setRecentlyViewed((prev) => [product, ...prev.filter((p) => p.id !== product.id)].slice(0, 8));
  }, []);

  const handleQuickView = useCallback((p: Product) => setQuickViewProduct(p), []);
  const handleOpenCart = useCallback(() => setCartOpen(true), []);
  const handleToggleLanguage = useCallback(() => {
    setLangOverride((prev) =>
      resolveLanguage(bootstrapRef.current?.settings?.default_language, prev) === 'bn' ? 'en' : 'bn'
    );
  }, []);

  const queuedRecoveryViewRef = useRef<AppView | null>(null);

  const handleQueueRecoveryNavigate = useCallback((nextView: AppView) => {
    queuedRecoveryViewRef.current = nextView;
  }, []);

  useEffect(() => {
    return networkMonitor.registerRecoveryCallback(async () => {
      // Read-only safe refreshes only — never replay order or payment mutations automatically.
      const tasks: Promise<unknown>[] = [loadCategories(true), loadBootstrap(true), loadCart()];
      if (userRef.current || getAuthToken()) {
        tasks.push(checkAuth());
        tasks.push(loadWishlist(true));
      }
      await Promise.allSettled(tasks);
      if (queuedRecoveryViewRef.current) {
        const target = queuedRecoveryViewRef.current;
        queuedRecoveryViewRef.current = null;
        navigate(target);
      }
    });
  }, [checkAuth, loadBootstrap, loadCategories, navigate]);

  // Redirect already-authenticated sellers/customers away from auth pages cleanly
  useEffect(() => {
    if (view.name !== 'auth' || !user) return;
    if ((view.mode === 'seller-login' || view.mode === 'register-seller') && user.role === 'seller') {
      navigate({ name: 'seller' });
    } else if ((view.mode === 'login' || view.mode === 'register-customer') && user.role === 'customer') {
      navigate({ name: 'account' });
    }
  }, [view, user, navigate]);

  const wishlistIds = useMemo(() => new Set(wishlistProducts.map((p) => p.id)), [wishlistProducts]);
  const compareIds = useMemo(() => new Set(compareItems.map((p) => p.id)), [compareItems]);
  const cartCount = useMemo(() => cartItems.reduce((sum, item) => sum + item.quantity, 0), [cartItems]);
  const liveSettings = bootstrap?.settings;
  const siteName = liveSettings?.site_name || 'NEXORA';
  const siteTagline = liveSettings?.site_tagline || 'Shop Smart. Sell More. Grow Together.';
  const footerCfg = liveSettings?.footer_config || {
    about_text: 'Bangladesh multi-vendor marketplace connecting buyers with verified domestic merchants in transparent BDT (৳).',
    copyright_text: `© ${new Date().getFullYear()} ${siteName} Marketplace Bangladesh. All rights reserved.`,
    show_social_links: true,
    show_payment_badges: true,
  };

  const recoveryOverlayNode = (
    <NetworkRecoveryOverlay
      settings={liveSettings}
      user={user}
      cartCount={cartCount}
      wishlistCount={wishlistProducts.length}
      onNavigate={navigate}
      onQueueNavigate={handleQueueRecoveryNavigate}
    />
  );

  // Maintenance Mode Screen (Admin bypasses automatically or can sign in anytime)
  if (liveSettings?.maintenance_mode && (!user || user.role !== 'admin') && view.name !== 'admin') {
    return (
      <>
        <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 flex flex-col items-center justify-center p-6 text-center space-y-5">
        <div className="w-14 h-14 rounded-2xl bg-[#EFF6FF] dark:bg-slate-800 text-[#1746A2] flex items-center justify-center">
          <Wrench className="w-7 h-7" />
        </div>
        <div className="space-y-2 max-w-md">
          <p className="text-xs font-bold uppercase tracking-wide text-[#1746A2]">{siteName}</p>
          <h1 className="font-display font-bold text-2xl text-[#0B1F3A] dark:text-white">Scheduled Maintenance</h1>
          <p className="text-sm text-[#667085] dark:text-slate-400 leading-relaxed">
            {liveSettings.maintenance_message || `${siteName} is undergoing scheduled upgrades. Please check back shortly.`}
          </p>
        </div>
        {(liveSettings.support_phone || liveSettings.support_email) && (
          <p className="text-xs text-[#667085] dark:text-slate-400">
            Support: {liveSettings.support_phone} {liveSettings.support_email ? `· ${liveSettings.support_email}` : ''}
          </p>
        )}
        <button
          type="button"
          onClick={() => handleOpenAuthModal('admin')}
          className="px-5 py-2.5 rounded-xl bg-[#0B1F3A] dark:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
        >
          {activeLang === 'bn' ? 'অ্যাডমিন সাইন ইন' : 'Admin Sign In'}
        </button>
        {authModalOpen && (
          <Suspense fallback={null}>
            <NexoraAuth
              variant="modal"
              open={authModalOpen}
              initialMode={authModalMode}
              adminNeedsClaim={adminNeedsClaim}
              adminNeedsSetup={adminNeedsSetup}
              adminHasEnvPasscode={adminHasEnvPasscode}
              googleOAuthEnabled={googleOAuthEnabled}
              settings={liveSettings}
              lang={activeLang}
              onClose={() => setAuthModalOpen(false)}
              onSuccess={handleAuthSuccess}
            />
          </Suspense>
        )}
      </div>
      {recoveryOverlayNode}
      </>
    );
  }

  // Dedicated Auth Portal Pages (/login, /register, /seller-login, /seller-apply, /admin/login)
  if (view.name === 'auth') {
    if (view.mode === 'admin' && user?.role === 'admin') {
      return (
        <>
          <Suspense fallback={<RouteFallback />}>
            <AdminDashboard
              user={user}
              lang={activeLang}
              onBackToStorefront={() => navigate({ name: 'home' })}
              onRefreshBootstrap={() => loadBootstrap(true)}
              onUserUpdated={setUser}
              onLogout={handleLogout}
            />
          </Suspense>
          {recoveryOverlayNode}
        </>
      );
    }
    return (
      <>
        <Suspense fallback={<RouteFallback />}>
          <NexoraAuth
            variant="page"
            initialMode={view.mode}
            adminNeedsClaim={adminNeedsClaim}
            adminNeedsSetup={adminNeedsSetup}
            adminHasEnvPasscode={adminHasEnvPasscode}
            googleOAuthEnabled={googleOAuthEnabled}
            settings={liveSettings}
            lang={activeLang}
            onNavigateMode={(nextMode) => navigate({ name: 'auth', mode: nextMode })}
            onBackToStore={() => navigate({ name: 'home' })}
            onSuccess={handleAuthSuccess}
          />
        </Suspense>
        {recoveryOverlayNode}
      </>
    );
  }

  // Full-screen Dashboards (Admin / Seller)
  if (view.name === 'admin') {
    if (!authChecked) {
      if (authError) {
        return (
          <>
            <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 flex items-center justify-center p-6">
              <div className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 p-6 text-center space-y-4 shadow-sm">
                <h2 className="font-display font-bold text-lg text-[#0B1F3A] dark:text-white">
                  {activeLang === 'bn' ? 'সেশন যাচাই করা যায়নি' : 'Unable to verify your session'}
                </h2>
                <p className="text-xs text-[#64748B] dark:text-slate-400 leading-relaxed">{authError}</p>
                <div className="flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => checkAuth().catch(() => {})}
                    className="min-h-[40px] px-4 rounded-xl bg-[#0755E9] hover:bg-[#1746A2] text-white text-xs font-bold cursor-pointer"
                  >
                    {activeLang === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthChecked(true)}
                    className="min-h-[40px] px-4 rounded-xl border border-[#D0D5DD] dark:border-slate-700 text-[#17233C] dark:text-slate-200 text-xs font-semibold cursor-pointer"
                  >
                    {activeLang === 'bn' ? 'লগইনে যান' : 'Go to Login'}
                  </button>
                </div>
              </div>
            </div>
            {recoveryOverlayNode}
          </>
        );
      }
      return (
        <>
          <RouteFallback />
          {recoveryOverlayNode}
        </>
      );
    }
    if (!user || user.role !== 'admin') {
      return (
        <>
          <Suspense fallback={<RouteFallback />}>
            <NexoraAuth
              variant="page"
              initialMode="admin"
              adminNeedsClaim={adminNeedsClaim}
              adminNeedsSetup={adminNeedsSetup}
              adminHasEnvPasscode={adminHasEnvPasscode}
              googleOAuthEnabled={googleOAuthEnabled}
              settings={liveSettings}
              lang={activeLang}
              accessNotice={
                user && user.role !== 'admin'
                  ? activeLang === 'bn'
                    ? 'অ্যাডমিন ড্যাশবোর্ডে প্রবেশের জন্য অনুমোদিত অ্যাডমিনিস্ট্রেটর অ্যাকাউন্ট দিয়ে সাইন ইন করুন।'
                    : 'Access restricted: sign in with an authorized Administrator account to access the Admin Dashboard.'
                  : undefined
              }
              onNavigateMode={(nextMode) => navigate({ name: 'auth', mode: nextMode })}
              onBackToStore={() => navigate({ name: 'home' })}
              onSuccess={handleAuthSuccess}
            />
          </Suspense>
          {recoveryOverlayNode}
        </>
      );
    }
    return (
      <>
        <ErrorBoundary sectionName="Admin Dashboard">
          <Suspense fallback={<RouteFallback />}>
            <AdminDashboard
              user={user}
              lang={activeLang}
              onBackToStorefront={() => navigate({ name: 'home' })}
              onRefreshBootstrap={() => loadBootstrap(true)}
              onUserUpdated={setUser}
              onLogout={handleLogout}
            />
          </Suspense>
        </ErrorBoundary>
        {recoveryOverlayNode}
      </>
    );
  }

  if (view.name === 'seller') {
    if (!authChecked) {
      if (authError) {
        return (
          <>
            <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 flex items-center justify-center p-6">
              <div className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 p-6 text-center space-y-4 shadow-sm">
                <h2 className="font-display font-bold text-lg text-[#0B1F3A] dark:text-white">
                  {activeLang === 'bn' ? 'সেশন যাচাই করা যায়নি' : 'Unable to verify your session'}
                </h2>
                <p className="text-xs text-[#64748B] dark:text-slate-400 leading-relaxed">{authError}</p>
                <div className="flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => checkAuth().catch(() => {})}
                    className="min-h-[40px] px-4 rounded-xl bg-[#0755E9] hover:bg-[#1746A2] text-white text-xs font-bold cursor-pointer"
                  >
                    {activeLang === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthChecked(true)}
                    className="min-h-[40px] px-4 rounded-xl border border-[#D0D5DD] dark:border-slate-700 text-[#17233C] dark:text-slate-200 text-xs font-semibold cursor-pointer"
                  >
                    {activeLang === 'bn' ? 'লগইনে যান' : 'Go to Login'}
                  </button>
                </div>
              </div>
            </div>
            {recoveryOverlayNode}
          </>
        );
      }
      return (
        <>
          <RouteFallback />
          {recoveryOverlayNode}
        </>
      );
    }
    if (!user || user.role !== 'seller') {
      return (
        <>
          <Suspense fallback={<RouteFallback />}>
            <NexoraAuth
              variant="page"
              initialMode="seller-login"
              adminNeedsClaim={adminNeedsClaim}
              adminNeedsSetup={adminNeedsSetup}
              adminHasEnvPasscode={adminHasEnvPasscode}
              googleOAuthEnabled={googleOAuthEnabled}
              settings={liveSettings}
              lang={activeLang}
              accessNotice={
                user && user.role !== 'seller'
                  ? activeLang === 'bn'
                    ? 'সেলার ড্যাশবোর্ডে প্রবেশের জন্য সেলার অ্যাকাউন্ট দিয়ে সাইন ইন করুন।'
                    : 'Seller account required: sign in with a Seller account to open Seller Center.'
                  : undefined
              }
              onNavigateMode={(nextMode) => navigate({ name: 'auth', mode: nextMode })}
              onBackToStore={() => navigate({ name: 'home' })}
              onSuccess={handleAuthSuccess}
            />
          </Suspense>
          {recoveryOverlayNode}
        </>
      );
    }
    return (
      <>
        <ErrorBoundary sectionName="Seller Dashboard">
          <Suspense fallback={<RouteFallback />}>
            <SellerDashboard
              user={user}
              categories={bootstrap?.categories || []}
              settings={liveSettings}
              lang={activeLang}
              onBackToStorefront={() => navigate({ name: 'home' })}
              onRefreshCatalog={loadBootstrap}
              onUserUpdated={setUser}
            />
          </Suspense>
        </ErrorBoundary>
        {recoveryOverlayNode}
      </>
    );
  }

  return (
    <>
    <div
      style={{ backgroundColor: liveSettings?.theme_mode === 'dark' ? '#020617' : liveSettings?.bg_color || '#F7F9FD' }}
      className="min-h-screen w-full overflow-x-clip flex flex-col text-[#17233C] dark:text-slate-100"
    >
      <HeaderAndNav
        user={user}
        categories={bootstrap?.categories || []}
        announcements={liveSettings?.announcements || []}
        settings={liveSettings}
        firstStoreSlug={bootstrap?.stores?.[0]?.slug}
        cartCount={cartCount}
        wishlistCount={wishlistProducts.length}
        unreadNotificationCount={unreadNotificationCount}
        currentView={view}
        lang={activeLang}
        showBack={view.name !== 'home'}
        onBack={handleBack}
        onNavigate={navigate}
        onOpenCart={handleOpenCart}
        onOpenAuthModal={handleOpenAuthModal}
        onToggleLanguage={handleToggleLanguage}
      />

      {backendNotice && (
        <div className="bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800 px-3 sm:px-4 py-2 text-xs text-amber-900 dark:text-amber-200">
          <div className="max-w-[1320px] mx-auto flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 min-w-0">
              <Info className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="truncate sm:whitespace-normal">{backendNotice}</span>
            </span>
            <button
              type="button"
              onClick={() => setBackendNotice('')}
              aria-label="Dismiss database setup notice"
              className="p-1 rounded hover:bg-amber-100 dark:hover:bg-amber-900/50 shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {view.name === 'home' ? (
          <HomeView
            categories={bootstrap.categories}
            popularCategories={bootstrap.popularCategories}
            categoriesLoading={categoriesLoading}
            categoriesError={categoriesError}
            onRetryCategories={() => loadCategories(true)}
            banners={bootstrap.banners}
            campaigns={bootstrap.campaigns}
            stores={bootstrap.stores}
            products={homeProducts}
            stats={bootstrap.stats}
            recentReviews={bootstrap.recentReviews}
            recentlyViewed={recentlyViewed}
            settings={bootstrap.settings}
            lang={activeLang}
            wishlistIds={wishlistIds}
            compareIds={compareIds}
            onNavigate={navigate}
            onQuickView={handleQuickView}
            onAddToCart={handleAddToCartDefault}
            onBuyNow={handleBuyNowDefault}
            onToggleWishlist={handleToggleWishlist}
            onToggleCompare={handleToggleCompare}
            onOpenAuthModal={handleOpenAuthModal}
          />
        ) : (
          <ErrorBoundary sectionName="Marketplace View">
            <Suspense fallback={<RouteFallback />}>
              {view.name === 'catalog' ? (
                <CatalogView
                  categories={bootstrap.categories}
                  initialCategory={view.category}
                  initialBrand={view.brand}
                  initialQuery={view.query}
                  initialFlag={view.flag}
                  initialStore={view.store}
                  lang={activeLang}
                  wishlistIds={wishlistIds}
                  compareIds={compareIds}
                  onNavigate={navigate}
                  onBack={handleBack}
                  onQuickView={handleQuickView}
                  onAddToCart={handleAddToCartDefault}
                  onToggleWishlist={handleToggleWishlist}
                  onToggleCompare={handleToggleCompare}
                />
              ) : view.name === 'product' ? (
                <ProductDetailView
                  slug={view.slug}
                  user={user}
                  deliveryZones={bootstrap.deliveryZones}
                  recentlyViewed={recentlyViewed}
                  wishlistIds={wishlistIds}
                  compareIds={compareIds}
                  settings={bootstrap.settings}
                  lang={activeLang}
                  onNavigate={navigate}
                  onBack={handleBack}
                  onViewedProduct={handleViewedProduct}
                  onQuickView={handleQuickView}
                  onAddToCart={handleAddToCart}
                  onBuyNow={handleBuyNow}
                  onToggleWishlist={handleToggleWishlist}
                  onToggleCompare={handleToggleCompare}
                  onOpenAuthModal={handleOpenAuthModal}
                />
              ) : view.name === 'store' ? (
                <StorefrontView
                  slug={view.slug}
                  wishlistIds={wishlistIds}
                  compareIds={compareIds}
                  lang={activeLang}
                  onNavigate={navigate}
                  onBack={handleBack}
                  onQuickView={handleQuickView}
                  onAddToCart={handleAddToCartDefault}
                  onToggleWishlist={handleToggleWishlist}
                  onToggleCompare={handleToggleCompare}
                />
              ) : view.name === 'wishlist' ? (
                <WishlistPageView
                  user={user}
                  items={wishlistProducts}
                  lang={activeLang}
                  onNavigate={navigate}
                  onAddToCart={handleAddToCartDefault}
                  onToggleWishlist={handleToggleWishlist}
                  onClearWishlist={handleClearWishlist}
                  onOpenAuthModal={handleOpenAuthModal}
                />
              ) : view.name === 'cart' ? (
                <CartPageView
                  items={cartItems}
                  deliveryZones={bootstrap.deliveryZones}
                  settings={bootstrap.settings}
                  lang={activeLang}
                  onNavigate={navigate}
                  onUpdateQty={handleUpdateCartQty}
                  onRemoveItem={handleRemoveCartItem}
                  onClearCart={handleClearCart}
                />
              ) : view.name === 'about' ? (
                <AboutPageView
                  settings={bootstrap.settings}
                  stats={bootstrap.stats}
                  lang={activeLang}
                  onNavigate={navigate}
                  onOpenAuthModal={handleOpenAuthModal}
                />
              ) : view.name === 'contact' ? (
                <ContactPageView
                  settings={bootstrap.settings}
                  lang={activeLang}
                  onNavigate={navigate}
                />
              ) : view.name === 'checkout' ? (
                <CheckoutView
                  user={user}
                  cartItems={cartItems}
                  directProduct={view.directProduct}
                  deliveryZones={bootstrap.deliveryZones}
                  paymentMethods={bootstrap.paymentMethods}
                  settings={bootstrap.settings}
                  lang={activeLang}
                  onOrderComplete={() => {
                    loadCart();
                    loadBootstrap();
                    if (user) checkAuth().catch(() => {});
                  }}
                  onNavigate={navigate}
                  onBack={handleBack}
                  onOpenAuthModal={handleOpenAuthModal}
                />
              ) : view.name === 'account' ? (
                <CustomerAccountView
                  user={user}
                  initialTab={view.tab}
                  wishlistProducts={wishlistProducts}
                  wishlistIds={wishlistIds}
                  compareIds={compareIds}
                  faqs={bootstrap.faqs}
                  paymentMethods={bootstrap.paymentMethods}
                  settings={bootstrap.settings}
                  lang={activeLang}
                  onNavigate={navigate}
                  onBack={handleBack}
                  onLogout={handleLogout}
                  onUserUpdated={setUser}
                  onUnreadCountChange={setUnreadNotificationCount}
                  onOpenAuthModal={handleOpenAuthModal}
                  onQuickView={handleQuickView}
                  onAddToCart={handleAddToCartDefault}
                  onToggleWishlist={handleToggleWishlist}
                  onToggleCompare={handleToggleCompare}
                />
              ) : view.name === 'notfound' ? (
                <NotFoundView lang={activeLang} onNavigate={navigate} />
              ) : (
                <CompareView
                  items={compareItems}
                  lang={activeLang}
                  onRemove={(id) => setCompareItems((prev) => prev.filter((p) => p.id !== id))}
                  onAddToCart={handleAddToCartDefault}
                  onNavigate={navigate}
                  onBack={handleBack}
                />
              )}
            </Suspense>
          </ErrorBoundary>
        )}
      </main>

      {/* Floating Compare Tray when items selected */}
      {compareItems.length > 0 && view.name !== 'compare' && (
        <div className={`fixed ${view.name === 'product' ? 'bottom-32' : 'bottom-16'} md:bottom-5 left-3 sm:left-4 z-30 animate-nx-fade-up`}>
          <button
            type="button"
            onClick={() => navigate({ name: 'compare' })}
            className="px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl bg-[#0B1F3A] dark:bg-slate-800 border border-white/10 text-white text-[11px] sm:text-xs font-semibold shadow-lg inline-flex items-center gap-1.5 sm:gap-2 cursor-pointer"
          >
            <GitCompareArrows className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-blue-300" />
            <span>{activeLang === 'bn' ? `তুলনা (${compareItems.length})` : `Compare (${compareItems.length})`}</span>
          </button>
        </div>
      )}

      {/* Toast Feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-28 md:bottom-20 right-4 left-4 sm:left-auto z-50 px-4 py-2.5 rounded-xl bg-[#0B1F3A] dark:bg-slate-800 border border-white/10 text-white text-xs font-semibold shadow-xl text-center sm:text-left animate-nx-fade-up"
        >
          {toast}
        </div>
      )}

      {/* Dynamic 5-Column Dark-Navy Footer synced with Admin Settings */}
      <footer className="defer-section bg-[#071B42] text-slate-200 pt-12 pb-20 md:pb-10 mt-8">
        <div className="max-w-[1320px] mx-auto px-4 lg:px-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-8 pb-9 border-b border-white/10">
          {/* Column 1: About NEXORA */}
          <div className="space-y-2.5">
            <p className="font-display font-extrabold text-xl text-white tracking-tight">{siteName}</p>
            <p className="text-xs font-medium text-blue-300">{siteTagline}</p>
            <p className="text-xs text-slate-300 leading-relaxed">{footerCfg.about_text}</p>
            {liveSettings?.site_address && (
              <p className="text-[11px] text-slate-400">{liveSettings.site_address}</p>
            )}
          </div>

          {/* Column 2: Customer Service */}
          <div>
            <h2 className="font-display font-semibold text-sm text-white mb-3">
              {activeLang === 'bn' ? 'কাস্টমার সার্ভিস' : 'Customer Service'}
            </h2>
            <ul className="space-y-2 text-xs text-slate-300">
              <li>
                <a href="/track" onClick={spaLinkHandler(() => navigate({ name: 'account', tab: 'track' }))} className="hover:text-white">
                  {ui.trackOrder}
                </a>
              </li>
              <li>
                <a href="/support" onClick={spaLinkHandler(() => navigate({ name: 'account', tab: 'support' }))} className="hover:text-white">
                  {ui.footerSupportFaq}
                </a>
              </li>
              <li>
                <a href="/contact" onClick={spaLinkHandler(() => navigate({ name: 'contact' }))} className="hover:text-white">
                  {activeLang === 'bn' ? 'যোগাযোগ করুন' : 'Contact Support'}
                </a>
              </li>
              {liveSettings?.support_phone && (
                <li className="text-slate-300 pt-1">Hotline: {liveSettings.support_phone}</li>
              )}
              {liveSettings?.support_email && (
                <li className="text-slate-300 truncate">{liveSettings.support_email}</li>
              )}
            </ul>
          </div>

          {/* Column 3: Quick Links */}
          <div>
            <h2 className="font-display font-semibold text-sm text-white mb-3">
              {activeLang === 'bn' ? 'দ্রুত লিংক' : 'Quick Links'}
            </h2>
            <ul className="space-y-2 text-xs text-slate-300">
              <li>
                <a href="/catalog" onClick={spaLinkHandler(() => navigate({ name: 'catalog' }))} className="hover:text-white">
                  {ui.footerBrowseCats(bootstrap?.categories?.length || 36)}
                </a>
              </li>
              <li>
                <a href="/catalog?flag=flash" onClick={spaLinkHandler(() => navigate({ name: 'catalog', flag: 'flash' }))} className="hover:text-white">
                  {activeLang === 'bn' ? 'ফ্ল্যাশ সেল' : 'Flash Sale'}
                </a>
              </li>
              <li>
                <a href="/catalog?flag=best" onClick={spaLinkHandler(() => navigate({ name: 'catalog', flag: 'best' }))} className="hover:text-white">
                  {activeLang === 'bn' ? 'বেস্ট সেলার' : 'Best Sellers'}
                </a>
              </li>
              <li>
                <a href="/wishlist" onClick={spaLinkHandler(() => navigate({ name: 'wishlist' }))} className="hover:text-white">
                  {activeLang === 'bn' ? 'আমার উইশলিস্ট' : 'My Wishlist'}
                </a>
              </li>
              <li>
                <a href="/cart" onClick={spaLinkHandler(() => navigate({ name: 'cart' }))} className="hover:text-white">
                  {activeLang === 'bn' ? 'শপিং কার্ট' : 'Shopping Cart'}
                </a>
              </li>
              <li>
                <a href="/about" onClick={spaLinkHandler(() => navigate({ name: 'about' }))} className="hover:text-white">
                  {activeLang === 'bn' ? 'আমাদের সম্পর্কে' : 'About Us'}
                </a>
              </li>
            </ul>
          </div>

          {/* Column 4: Seller Information */}
          <div>
            <h2 className="font-display font-semibold text-sm text-white mb-3">
              {activeLang === 'bn' ? 'সেলার তথ্য' : 'Seller Information'}
            </h2>
            <ul className="space-y-2 text-xs text-slate-300">
              {liveSettings?.seller_registration_enabled !== false && (
                <li>
                  <a href="/seller-apply" onClick={spaLinkHandler(() => handleOpenAuthModal('register-seller'))} className="hover:text-white">
                    {ui.becomeSeller}
                  </a>
                </li>
              )}
              <li>
                <a href="/seller-login" onClick={spaLinkHandler(() => handleOpenAuthModal('seller-login'))} className="hover:text-white">
                  {ui.sellerLogin}
                </a>
              </li>
              <li>
                <a href="/compare" onClick={spaLinkHandler(() => navigate({ name: 'compare' }))} className="hover:text-white">
                  {ui.footerCompare}
                </a>
              </li>
              <li>
                <a
                  href={user?.role === 'admin' ? '/admin/dashboard' : '/admin/login'}
                  onClick={spaLinkHandler(() => (user?.role === 'admin' ? navigate({ name: 'admin' }) : handleOpenAuthModal('admin')))}
                  className="hover:text-white"
                >
                  {ui.adminConsole}
                </a>
              </li>
            </ul>
          </div>

          {/* Column 5: Payment Methods & Social */}
          <div>
            <h2 className="font-display font-semibold text-sm text-white mb-3">
              {activeLang === 'bn' ? 'পেমেন্ট মাধ্যম' : 'Payment Methods'}
            </h2>
            {footerCfg.show_payment_badges !== false && (
              <div className="flex flex-wrap gap-1.5">
                {((bootstrap?.paymentMethods || []).filter((m) => m.is_enabled === 1).length > 0
                  ? (bootstrap?.paymentMethods || []).filter((m) => m.is_enabled === 1).map((m) => m.display_name)
                  : ['bKash', 'Nagad', 'Rocket', 'Bank Transfer', 'Cash on Delivery']
                ).map((methodLabel) => (
                  <span
                    key={methodLabel}
                    className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/10 text-[11px] font-semibold text-blue-100"
                  >
                    {methodLabel}
                  </span>
                ))}
              </div>
            )}
            {liveSettings?.business_hours && (
              <p className="text-[11px] text-slate-300 mt-3">Hours: {liveSettings.business_hours}</p>
            )}
            {footerCfg.show_social_links !== false && (
              <div className="flex flex-wrap gap-3 mt-3 text-[11px] text-blue-200">
                {liveSettings?.facebook_page && /^https?:\/\//i.test(liveSettings.facebook_page.trim()) && (
                  <a href={liveSettings.facebook_page.trim()} target="_blank" rel="noopener noreferrer" className="hover:underline">
                    Facebook
                  </a>
                )}
                {liveSettings?.whatsapp_number && <span>WhatsApp: {liveSettings.whatsapp_number}</span>}
                {liveSettings?.telegram_link && /^https?:\/\//i.test(liveSettings.telegram_link.trim()) && (
                  <a href={liveSettings.telegram_link.trim()} target="_blank" rel="noopener noreferrer" className="hover:underline">
                    Telegram
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="max-w-[1320px] mx-auto px-4 lg:px-6 pt-6 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-300">
          <span>{footerCfg.copyright_text}</span>
          <span className="tabular-nums">
            {ui.footerActiveSummary(bootstrap?.stats?.total_products ?? 0, bootstrap?.categories?.length || 0)}
          </span>
        </div>
      </footer>

      {cartOpen && (
        <Suspense fallback={null}>
          <CartDrawer
            open={cartOpen}
            items={cartItems}
            lang={activeLang}
            onClose={() => setCartOpen(false)}
            onUpdateQty={handleUpdateCartQty}
            onRemoveItem={handleRemoveCartItem}
            onViewFullCart={() => navigate({ name: 'cart' })}
            onProceedToCheckout={() => navigate({ name: 'checkout' })}
            onContinueShopping={() => navigate({ name: 'catalog' })}
          />
        </Suspense>
      )}

      {quickViewProduct && (
        <Suspense fallback={null}>
          <QuickViewModal
            product={quickViewProduct}
            lang={activeLang}
            onClose={() => setQuickViewProduct(null)}
            onAddToCart={(p, qty) => handleAddToCart(p, qty, 'Standard')}
            onOpenProduct={(slug) => navigate({ name: 'product', slug })}
          />
        </Suspense>
      )}

      {authModalOpen && (
        <Suspense fallback={null}>
          <NexoraAuth
            variant="modal"
            open={authModalOpen}
            initialMode={authModalMode}
            adminNeedsClaim={adminNeedsClaim}
            adminNeedsSetup={adminNeedsSetup}
            adminHasEnvPasscode={adminHasEnvPasscode}
            googleOAuthEnabled={googleOAuthEnabled}
            settings={liveSettings}
            lang={activeLang}
            onClose={() => setAuthModalOpen(false)}
            onSuccess={handleAuthSuccess}
          />
        </Suspense>
      )}

      {aiChatRequested ? (
        <ErrorBoundary sectionName="NEXORA AI Assistant">
          <Suspense fallback={null}>
            <NexoraAiPro
              user={user}
              lang={activeLang}
              defaultOpen
              recentlyViewedIds={recentlyViewed.map((p) => p.id)}
              paymentMethods={bootstrap?.paymentMethods || []}
              settings={liveSettings}
              onAddProductToCart={(p) => handleAddToCart(p, 1, 'Standard')}
              onOpenProduct={(slug) => navigate({ name: 'product', slug })}
              onNavigate={navigate}
            />
          </Suspense>
        </ErrorBoundary>
      ) : (
        <div className="fixed bottom-16 md:bottom-5 right-4 z-40">
          <button
            type="button"
            onClick={() => setAiChatRequested(true)}
            onMouseEnter={() => {
              import('./components/NexoraAiPro.tsx').catch(() => {});
            }}
            onFocus={() => {
              import('./components/NexoraAiPro.tsx').catch(() => {});
            }}
            aria-label="Open NEXORA AI Support Assistant"
            className="relative px-4 py-2.5 rounded-xl bg-[#1746A2] hover:bg-[#123985] text-white border border-blue-400/30 shadow-xl flex items-center gap-2 text-xs font-bold tracking-tight cursor-pointer transition-transform active:scale-95"
          >
            <Sparkles className="w-4 h-4 text-[#F97316] shrink-0" aria-hidden="true" />
            <span>{activeLang === 'bn' ? 'NEXORA সাপোর্ট' : 'NEXORA AI'}</span>
          </button>
        </div>
      )}
    </div>
    {recoveryOverlayNode}
    </>
  );
}
