import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Clock,
  Flame,
  Gift,
  Grid2x2,
  Heart,
  Home,
  LayoutDashboard,
  Menu,
  Package,
  Search,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Store,
  TrendingUp,
  User as UserIcon,
  X,
} from 'lucide-react';
import type { AppView, AuthModalMode, Category, NavLinkConfig, Product, SiteSettings, User } from '../types.ts';
import { apiFetch, formatBDT, getEffectivePrice, spaLinkHandler } from '../lib/api.ts';
import { type AppLanguage, getUiCopy, localizeNavLabel } from '../lib/i18n.ts';
import { CategoryIcon, ProductVisual } from './ProductVisual.tsx';

interface HeaderAndNavProps {
  user: User | null;
  categories: Category[];
  announcements: string[];
  settings?: SiteSettings;
  firstStoreSlug?: string;
  cartCount: number;
  wishlistCount: number;
  unreadNotificationCount?: number;
  currentView: AppView;
  lang?: AppLanguage;
  showBack?: boolean;
  onBack?: () => void;
  onNavigate: (view: AppView) => void;
  onOpenCart: () => void;
  onOpenAuthModal: (defaultMode?: AuthModalMode) => void;
  onToggleLanguage?: () => void;
}

const DEFAULT_PRIMARY_NAV: NavLinkConfig[] = [
  { id: 'home', label: 'Home', view: 'home', enabled: true },
  { id: 'shop', label: 'Shop', view: 'catalog', enabled: true },
  { id: 'flash', label: 'Flash Sale', view: 'catalog', flag: 'flash', enabled: true },
  { id: 'best', label: 'Best Sellers', view: 'catalog', flag: 'best', enabled: true },
  { id: 'about', label: 'About', view: 'about', enabled: true },
  { id: 'contact', label: 'Contact', view: 'contact', enabled: true },
];

function BangladeshFlag() {
  return (
    <svg viewBox="0 0 24 16" className="w-5 h-3.5 rounded-[2px] shrink-0 shadow-2xs" aria-label="Bangladesh">
      <rect width="24" height="16" fill="#006A4E" />
      <circle cx="10.5" cy="8" r="4.5" fill="#F42A41" />
    </svg>
  );
}

export function NexoraBrandMark({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const dim = size === 'sm' ? 'w-7 h-7 rounded-lg' : 'w-9 h-9 rounded-xl';
  const textSize = size === 'sm' ? 'text-sm' : 'text-base';
  return (
    <span
      className={`${dim} bg-gradient-to-br from-[#0755E9] to-[#063BB8] text-white inline-flex items-center justify-center shadow-xs relative shrink-0`}
      aria-hidden="true"
    >
      <ShoppingBag className={size === 'sm' ? 'w-4 h-4' : 'w-5 h-5'} strokeWidth={2.2} />
      <span className={`absolute font-display font-black ${textSize} leading-none tracking-tighter translate-y-[2px] text-[10px]`}>
        N
      </span>
    </span>
  );
}

export const HeaderAndNav = React.memo(function HeaderAndNav({
  user,
  categories,
  announcements,
  settings,
  firstStoreSlug,
  cartCount,
  wishlistCount,
  unreadNotificationCount = 0,
  currentView,
  lang = 'en',
  showBack,
  onBack,
  onNavigate,
  onOpenCart,
  onOpenAuthModal,
  onToggleLanguage,
}: HeaderAndNavProps) {
  const ui = getUiCopy(lang);
  const [announcementIdx, setAnnouncementIdx] = useState(0);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCat, setSelectedCat] = useState('');
  const [suggestions, setSuggestions] = useState<Product[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchHistory, setSearchHistory] = useState<string[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [catMenuOpen, setCatMenuOpen] = useState(false);
  const [activeParentId, setActiveParentId] = useState<number | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const catMenuRef = useRef<HTMLDivElement>(null);

  const siteName = settings?.site_name || 'NEXORA';
  const primaryColor = settings?.primary_color || '#0755E9';
  const headerCfg = settings?.header_config || {
    show_announcements: true,
    show_category_bar: true,
    show_seller_cta: true,
    sticky_header: true,
  };
  const sellerRegEnabled = settings?.seller_registration_enabled !== false;

  const navLinks = useMemo(() => {
    const configured = settings?.nav_links;
    if (configured && configured.length > 0) {
      const enabled = configured.filter((item) => item.enabled !== false);
      const hasShopOrCats = enabled.some((l) => l.view === 'catalog' && !l.flag);
      const hasAbout = enabled.some((l) => l.view === 'about');
      const hasContact = enabled.some((l) => l.view === 'contact');
      const list = [...enabled];
      if (!hasShopOrCats) list.splice(1, 0, { id: 'shop', label: 'Shop', view: 'catalog', enabled: true });
      if (!hasAbout) list.push({ id: 'about', label: 'About', view: 'about', enabled: true });
      if (!hasContact) list.push({ id: 'contact', label: 'Contact', view: 'contact', enabled: true });
      return list.slice(0, 7);
    }
    return DEFAULT_PRIMARY_NAV;
  }, [settings?.nav_links]);

  const { parentCategories, childrenByParent } = useMemo(() => {
    const parents = categories.filter((c) => !c.parent_id);
    const map = new Map<number, Category[]>();
    for (const c of categories) {
      if (c.parent_id) {
        const list = map.get(c.parent_id) || [];
        list.push(c);
        map.set(c.parent_id, list);
      }
    }
    return { parentCategories: parents.length > 0 ? parents : categories, childrenByParent: map };
  }, [categories]);

  const hasNestedChildren = childrenByParent.size > 0;
  const activeMegaParent = useMemo(
    () => parentCategories.find((p) => p.id === activeParentId) || parentCategories[0] || null,
    [parentCategories, activeParentId]
  );

  useEffect(() => {
    setLogoError(false);
  }, [settings?.site_logo_url]);

  useEffect(() => {
    setAvatarError(false);
  }, [user?.avatar_url]);

  useEffect(() => {
    if (announcements.length <= 1) return;
    const timer = setInterval(() => {
      setAnnouncementIdx((prev) => (prev + 1) % announcements.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [announcements.length]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
      if (catMenuRef.current && !catMenuRef.current.contains(e.target as Node)) {
        setCatMenuOpen(false);
      }
    };
    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setCatMenuOpen(false);
        setMobileDrawerOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    window.addEventListener('keydown', keyHandler);
    return () => {
      document.removeEventListener('mousedown', handler);
      window.removeEventListener('keydown', keyHandler);
    };
  }, []);

  useEffect(() => {
    const trimmed = searchTerm.trim();
    if (!trimmed) {
      setSuggestions([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch<{ items: Product[] }>(
          `/products?q=${encodeURIComponent(trimmed)}&category=${encodeURIComponent(selectedCat)}&limit=6&includeFacets=0`,
          { cacheMode: 'default', signal: controller.signal }
        );
        if (!controller.signal.aborted) {
          setSuggestions(res.items);
        }
      } catch {
        if (!controller.signal.aborted) {
          setSuggestions([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchTerm, selectedCat]);

  const submitSearch = (e?: React.FormEvent, overrideTerm?: string) => {
    if (e) e.preventDefault();
    const q = (overrideTerm ?? searchTerm).trim();
    if (q) {
      setSearchHistory((prev) => [q, ...prev.filter((item) => item !== q)].slice(0, 6));
    }
    setSearchOpen(false);
    onNavigate({ name: 'catalog', query: q || undefined, category: selectedCat || undefined });
  };

  const getNavHref = (link: NavLinkConfig): string => {
    if (link.view === 'home') return '/';
    if (link.view === 'catalog') return link.flag ? `/catalog?flag=${encodeURIComponent(link.flag)}` : '/catalog';
    if (link.view === 'compare') return '/compare';
    if (link.view === 'track') return '/track';
    if (link.view === 'support') return '/support';
    if (link.view === 'about') return '/about';
    if (link.view === 'contact') return '/contact';
    return '/';
  };

  const navigateFromConfig = (link: NavLinkConfig) => {
    setMobileDrawerOpen(false);
    if (link.view === 'home') onNavigate({ name: 'home' });
    else if (link.view === 'catalog') onNavigate({ name: 'catalog', flag: link.flag || undefined });
    else if (link.view === 'compare') onNavigate({ name: 'compare' });
    else if (link.view === 'track') onNavigate({ name: 'account', tab: 'track' });
    else if (link.view === 'support') onNavigate({ name: 'account', tab: 'support' });
    else if (link.view === 'about') onNavigate({ name: 'about' });
    else if (link.view === 'contact') onNavigate({ name: 'contact' });
  };

  const getLinkDisplayLabel = (link: NavLinkConfig) => {
    if (link.id === 'categories' || link.id === 'shop') {
      return lang === 'bn' ? 'শপ' : 'Shop';
    }
    if (link.id === 'about') return lang === 'bn' ? 'আমাদের সম্পর্কে' : 'About';
    if (link.id === 'contact') return lang === 'bn' ? 'যোগাযোগ' : 'Contact';
    return localizeNavLabel(link.id, link.label, lang);
  };

  const isLinkActive = (link: NavLinkConfig) => {
    if (link.view === 'home') return currentView.name === 'home';
    if (link.view === 'about') return currentView.name === 'about';
    if (link.view === 'contact') return currentView.name === 'contact';
    if (link.view === 'compare') return currentView.name === 'compare';
    if (link.view === 'track') return currentView.name === 'account' && currentView.tab === 'track';
    if (link.view === 'support') return currentView.name === 'account' && currentView.tab === 'support';
    if (link.view === 'catalog') {
      return currentView.name === 'catalog' && (link.flag ? currentView.flag === link.flag : !currentView.flag);
    }
    return false;
  };

  const defaultPromoText =
    lang === 'bn' ? '৳৯৯৯+ অর্ডারে ফ্রি ডেলিভারি!' : 'Free Delivery on Orders Over ৳999!';
  const activeAnnouncement = announcements[announcementIdx] || defaultPromoText;

  return (
    <>
      {/* 1. Slim Dark-Navy Announcement & Utility Top Bar */}
      {headerCfg.show_announcements !== false && (
        <div className="bg-[#071B42] text-white text-[11px] sm:text-xs py-2 px-3 sm:px-6">
          <div className="max-w-[1320px] mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Gift className="w-3.5 h-3.5 text-blue-300 shrink-0" aria-hidden="true" />
              <p className="font-medium truncate">{activeAnnouncement}</p>
            </div>

            <div className="flex items-center gap-3 sm:gap-4 shrink-0 text-[11px] text-slate-200">
              <a
                href="/support"
                onClick={spaLinkHandler(() => onNavigate({ name: 'account', tab: 'support' }))}
                className="hover:text-white transition-colors hidden sm:inline"
              >
                {lang === 'bn' ? 'সহায়তা' : 'Help'}
              </a>
              <span className="hidden sm:inline text-white/25" aria-hidden="true">|</span>
              <a
                href="/track"
                onClick={spaLinkHandler(() => onNavigate({ name: 'account', tab: 'track' }))}
                className="hover:text-white transition-colors whitespace-nowrap"
              >
                {ui.trackOrder}
              </a>
              <span className="hidden sm:inline text-white/25" aria-hidden="true">|</span>
              <a
                href="/contact"
                onClick={spaLinkHandler(() => onNavigate({ name: 'contact' }))}
                className="hover:text-white transition-colors hidden sm:inline"
              >
                {lang === 'bn' ? 'যোগাযোগ' : 'Contact'}
              </a>
              <span className="hidden sm:inline text-white/25" aria-hidden="true">|</span>
              <a
                href={user?.role === 'admin' ? '/admin/dashboard' : '/admin/login'}
                onClick={spaLinkHandler(() => {
                  if (user?.role === 'admin') onNavigate({ name: 'admin' });
                  else onOpenAuthModal('admin');
                })}
                className="inline-flex items-center gap-1 text-blue-200 hover:text-white font-semibold transition-colors whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {user?.role === 'admin'
                    ? ui.adminPanel
                    : lang === 'bn'
                      ? 'অ্যাডমিন লগইন'
                      : 'Admin Login'}
                </span>
              </a>
              <span className="inline-flex items-center gap-1.5 pl-1 border-l border-white/20">
                <BangladeshFlag />
                <span className="text-[10px] font-bold tracking-wider text-white hidden md:inline">BD</span>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 2. Main Header */}
      <header
        className={`${
          headerCfg.sticky_header !== false ? 'sticky top-0' : ''
        } z-40 bg-white dark:bg-slate-900 md:bg-white/95 md:dark:bg-slate-900/95 md:backdrop-blur-md border-b border-[#E4E7EC] dark:border-slate-800 shadow-[0_2px_10px_-6px_rgba(7,27,66,0.12)] transition-colors`}
      >
        <div className="max-w-[1320px] mx-auto px-3 sm:px-4 lg:px-6 h-14 sm:h-[68px] flex items-center justify-between gap-2 sm:gap-4 md:gap-6 min-w-0">
          {/* Mobile Menu Trigger + Back + NEXORA Logo */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label={ui.categories}
              className="md:hidden inline-flex items-center justify-center min-w-[38px] min-h-[38px] rounded-xl text-[#17233C] dark:text-slate-200 hover:bg-[#EAF2FF] dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            {showBack && onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label={ui.back}
                title={ui.back}
                className="inline-flex items-center gap-1 px-2 sm:px-2.5 min-h-[36px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F9FD] dark:bg-slate-800 text-xs font-semibold text-[#17233C] dark:text-slate-100 hover:border-[#0755E9] hover:text-[#0755E9] transition-colors cursor-pointer whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">{ui.back}</span>
              </button>
            )}

            <a
              href="/"
              onClick={spaLinkHandler(() => onNavigate({ name: 'home' }))}
              className="font-display font-extrabold text-lg sm:text-2xl tracking-tight text-[#071B42] dark:text-white whitespace-nowrap shrink-0 flex items-center gap-2"
            >
              {settings?.site_logo_url && !logoError ? (
                <img
                  src={settings.site_logo_url}
                  alt={siteName}
                  width={120}
                  height={32}
                  decoding="async"
                  onError={() => setLogoError(true)}
                  className="h-7 sm:h-8 w-auto max-w-[96px] sm:max-w-[140px] object-contain"
                />
              ) : (
                <NexoraBrandMark size="sm" />
              )}
              <span>{siteName}</span>
            </a>
          </div>

          {/* Search Bar + Live Suggestions */}
          <div ref={searchBoxRef} className="relative flex-1 min-w-0 max-w-2xl">
            <form
              onSubmit={(e) => submitSearch(e)}
              className="flex items-center w-full min-w-0 bg-[#F7F9FD] dark:bg-slate-800/90 border border-[#DCE5F5] dark:border-slate-700 focus-within:border-[#0755E9] focus-within:bg-white dark:focus-within:bg-slate-900 rounded-xl overflow-hidden transition-colors shadow-2xs"
            >
              <select
                aria-label="Filter search by category"
                value={selectedCat}
                onChange={(e) => setSelectedCat(e.target.value)}
                className="hidden lg:block bg-transparent text-xs font-medium text-[#17233C] dark:text-slate-100 pl-3.5 pr-2 py-2.5 border-r border-[#DCE5F5] dark:border-slate-700 focus:outline-none max-w-[155px] truncate cursor-pointer"
              >
                <option value="">{ui.allCategories}</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </select>

              <input
                type="search"
                value={searchTerm}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setSearchOpen(true);
                }}
                placeholder={lang === 'bn' ? 'পণ্য খুঁজুন...' : 'Search products...'}
                className="flex-1 w-full min-w-0 bg-transparent px-3 sm:px-4 py-2 text-sm text-[#17233C] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-400 focus:outline-none"
              />

              {searchTerm && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setSuggestions([]);
                  }}
                  aria-label={ui.clearSearch}
                  className="p-1.5 text-[#64748B] hover:text-[#17233C] dark:hover:text-slate-200 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="submit"
                aria-label="Search products"
                style={{ backgroundColor: primaryColor }}
                className="px-3 sm:px-4 py-2.5 hover:opacity-95 text-white transition-opacity flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Search className="w-4 h-4" />
              </button>
            </form>

            {/* Live Search Suggestions */}
            {searchOpen && (searchTerm.trim().length > 0 || searchHistory.length > 0) && (
              <div className="animate-nx-scale-in absolute left-0 right-0 top-full mt-1.5 max-w-[calc(100vw-16px)] bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl shadow-xl overflow-hidden z-50">
                {searchTerm.trim() ? (
                  searching ? (
                    <div className="p-3 space-y-2">
                      {[1, 2, 3].map((i) => (
                        <div key={i} className="h-12 rounded-xl bg-[#F7F9FD] dark:bg-slate-800 animate-pulse" />
                      ))}
                    </div>
                  ) : suggestions.length > 0 ? (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {suggestions.map((p) => {
                        const eff = getEffectivePrice(p.selling_price, p.discount_percent);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              onNavigate({ name: 'product', slug: p.slug });
                            }}
                            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#EAF2FF]/60 dark:hover:bg-slate-800/80 text-left transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-lg bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 overflow-hidden shrink-0">
                                <ProductVisual
                                  imageUrl={p.image_url}
                                  title={p.name}
                                  categorySlug={p.category_slug}
                                  width={44}
                                  height={44}
                                  fit="contain"
                                  className="w-full h-full"
                                  iconSize="w-4 h-4"
                                />
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-[#17233C] dark:text-slate-100 truncate">{p.name}</p>
                                <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                                  {p.brand} · {p.category_name} ·{' '}
                                  <span className={p.stock_qty > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                                    {p.stock_qty > 0 ? ui.inStock : ui.outOfStock}
                                  </span>
                                </p>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="text-sm font-bold text-[#0755E9] dark:text-blue-400 tabular-nums block">
                                {formatBDT(eff)}
                              </span>
                              {p.discount_percent > 0 && (
                                <span className="text-[11px] text-[#64748B] line-through tabular-nums block">
                                  {formatBDT(p.selling_price)}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => submitSearch()}
                        className="w-full px-4 py-2.5 text-xs font-semibold text-[#0755E9] dark:text-blue-400 bg-[#F7F9FD] dark:bg-slate-800/80 hover:bg-[#EAF2FF] dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <span>{ui.viewAllResults(searchTerm.trim())}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="p-5 text-center space-y-2">
                      <p className="text-xs font-semibold text-[#17233C] dark:text-slate-200">
                        {ui.noSearchMatches(searchTerm.trim())}
                      </p>
                      <div className="flex items-center justify-center gap-3">
                        <button
                          type="button"
                          onClick={() => submitSearch()}
                          className="text-xs font-semibold text-[#0755E9] dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          {ui.viewAllResults(searchTerm.trim())}
                        </button>
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <button
                          type="button"
                          onClick={() => setSearchTerm('')}
                          className="text-xs font-medium text-[#64748B] dark:text-slate-400 hover:text-[#17233C] cursor-pointer"
                        >
                          {ui.clearSearch}
                        </button>
                      </div>
                    </div>
                  )
                ) : searchHistory.length > 0 ? (
                  <div className="p-3.5">
                    <p className="text-[11px] font-semibold text-[#64748B] dark:text-slate-400 mb-2 px-1">{ui.recentSearches}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {searchHistory.map((item) => (
                        <button
                          key={item}
                          type="button"
                          onClick={() => {
                            setSearchTerm(item);
                            submitSearch(undefined, item);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#F7F9FD] dark:bg-slate-800 hover:bg-[#EAF2FF] dark:hover:bg-slate-700 text-xs text-[#17233C] dark:text-slate-200 border border-[#E4E7EC] dark:border-slate-700 cursor-pointer"
                        >
                          <Clock className="w-3 h-3 text-[#64748B]" />
                          <span>{item}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          {/* Right Utility Actions: Language, Wishlist, Cart, Seller/Admin, Profile Avatar */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {onToggleLanguage && (
              <button
                type="button"
                onClick={onToggleLanguage}
                aria-label={lang === 'bn' ? 'Switch language to English' : 'Switch language to Bengali'}
                title={lang === 'bn' ? 'Switch to English' : 'বাংলায় দেখুন'}
                className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] px-2.5 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F9FD] dark:bg-slate-800 text-[11px] font-bold text-[#17233C] dark:text-slate-100 hover:border-[#0755E9] hover:text-[#0755E9] transition-colors shrink-0 cursor-pointer"
              >
                {ui.langLabel}
              </button>
            )}

            {/* Wishlist Heart -> Dedicated /wishlist page */}
            <button
              type="button"
              onClick={() => onNavigate({ name: 'wishlist' })}
              aria-label={ui.wishlist}
              title={ui.wishlist}
              className={`hidden sm:inline-flex items-center justify-center w-10 h-10 rounded-full transition-colors relative cursor-pointer ${
                currentView.name === 'wishlist'
                  ? 'bg-[#EAF2FF] text-[#0755E9] dark:bg-slate-800 dark:text-blue-400'
                  : 'text-[#17233C] dark:text-slate-100 hover:bg-[#EAF2FF] dark:hover:bg-slate-800 hover:text-[#0755E9]'
              }`}
            >
              <Heart className="w-5 h-5" fill={wishlistCount > 0 && currentView.name === 'wishlist' ? 'currentColor' : 'none'} />
              {wishlistCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-2xs">
                  {wishlistCount}
                </span>
              )}
            </button>

            {/* Cart Icon -> Dedicated /cart page (with quick drawer triggered separately when desired) */}
            <button
              type="button"
              onClick={() => onNavigate({ name: 'cart' })}
              aria-label={ui.cart}
              title={ui.cart}
              className={`inline-flex items-center justify-center w-10 h-10 rounded-full transition-colors relative cursor-pointer ${
                currentView.name === 'cart'
                  ? 'bg-[#EAF2FF] text-[#0755E9] dark:bg-slate-800 dark:text-blue-400'
                  : 'text-[#17233C] dark:text-slate-100 hover:bg-[#EAF2FF] dark:hover:bg-slate-800 hover:text-[#0755E9]'
              }`}
            >
              <ShoppingCart className="w-5 h-5" />
              <span
                style={{ backgroundColor: cartCount > 0 ? '#0755E9' : '#64748B' }}
                className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-2xs"
              >
                {cartCount}
              </span>
            </button>

            {user?.role === 'admin' ? (
              <button
                type="button"
                onClick={() => onNavigate({ name: 'admin' })}
                title={ui.adminPanel}
                className="hidden md:inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl bg-[#071B42] text-white text-xs font-semibold hover:bg-[#0755E9] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
                <span>{ui.adminPanel}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onOpenAuthModal('admin')}
                title={lang === 'bn' ? 'অ্যাডমিন লগইন' : 'Admin Login'}
                className="hidden lg:inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-[#F8FAFF] dark:bg-slate-800 hover:bg-[#071B42] hover:border-[#071B42] hover:text-white text-[#071B42] dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>{lang === 'bn' ? 'অ্যাডমিন লগইন' : 'Admin Login'}</span>
              </button>
            )}

            {user?.role === 'seller' && (
              <button
                type="button"
                onClick={() => onNavigate({ name: 'seller' })}
                title={ui.sellerCenter}
                style={{ backgroundColor: primaryColor }}
                className="hidden md:inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl text-white text-xs font-semibold hover:opacity-95 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Store className="w-3.5 h-3.5" />
                <span>{ui.sellerCenter}</span>
              </button>
            )}

            {/* User Avatar / Sign In */}
            {user ? (
              <button
                type="button"
                onClick={() => onNavigate({ name: 'account', tab: 'profile' })}
                aria-label={ui.account}
                title={user.name}
                className="hidden sm:inline-flex items-center gap-2 pl-1 pr-2.5 h-10 rounded-full border border-[#DCE5F5] dark:border-slate-700 bg-[#EAF2FF]/70 dark:bg-slate-800 hover:border-[#0755E9] transition-colors relative cursor-pointer shrink-0"
              >
                <span className="w-8 h-8 rounded-full bg-[#0755E9] text-white font-display font-bold text-xs flex items-center justify-center shrink-0 overflow-hidden">
                  {user.avatar_url && !avatarError ? (
                    <img
                      src={user.avatar_url}
                      alt={user.name}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarError(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    user.name.trim().charAt(0).toUpperCase() || 'U'
                  )}
                </span>
                <span className="hidden xl:inline text-xs font-semibold text-[#17233C] dark:text-slate-100 max-w-[84px] truncate">
                  {user.name.split(' ')[0]}
                </span>
                {unreadNotificationCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold tabular-nums">
                    {unreadNotificationCount}
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onOpenAuthModal('login')}
                className="hidden sm:inline-flex items-center gap-2 px-3.5 min-h-[38px] rounded-xl bg-[#EAF2FF] dark:bg-slate-800 hover:bg-[#0755E9] text-[#0755E9] dark:text-blue-300 hover:text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <UserIcon className="w-4 h-4" />
                <span>{ui.signIn}</span>
              </button>
            )}
          </div>
        </div>

        {/* 3. Desktop Secondary Navigation Bar */}
        {headerCfg.show_category_bar !== false && (
          <>
            <nav aria-label="Main marketplace navigation" className="hidden md:block border-t border-[#EDF2FA] dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="max-w-[1320px] mx-auto px-4 lg:px-6 h-12 flex items-center justify-between gap-6">
                <div className="flex items-center gap-6 min-w-0 flex-1 text-[13px] font-medium text-[#17233C] dark:text-slate-200">
                  {/* Blue Pill All Categories Trigger + Mega Menu */}
                  <div ref={catMenuRef} className="relative shrink-0">
                    <button
                      type="button"
                      aria-expanded={catMenuOpen}
                      aria-haspopup="true"
                      onClick={() => setCatMenuOpen((v) => !v)}
                      style={{ backgroundColor: primaryColor }}
                      className="inline-flex items-center gap-2 px-4 h-9 rounded-lg text-white text-xs font-semibold shadow-2xs hover:opacity-95 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Menu className="w-4 h-4" aria-hidden="true" />
                      <span>{ui.allCategories}</span>
                      <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-150 ${catMenuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                    </button>

                    {catMenuOpen && (
                      <div
                        onMouseLeave={() => setCatMenuOpen(false)}
                        className="animate-nx-fade-up absolute left-0 top-full mt-2 w-[780px] max-w-[92vw] bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden z-50 grid grid-cols-12"
                      >
                        <div className="col-span-4 bg-[#F7F9FD] dark:bg-slate-800/70 border-r border-[#E4E7EC] dark:border-slate-700 p-3 max-h-[440px] overflow-y-auto space-y-1">
                          <p className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
                            {ui.curatedCollections}
                          </p>
                          {[
                            { label: localizeNavLabel('flash', 'Flash Sale', lang), flag: 'flash', icon: Flame },
                            { label: localizeNavLabel('best', 'Best Sellers', lang), flag: 'best', icon: TrendingUp },
                            { label: localizeNavLabel('new', 'New Arrivals', lang), flag: 'new', icon: Sparkles },
                          ].map((col) => (
                            <a
                              key={col.flag}
                              href={`/catalog?flag=${encodeURIComponent(col.flag)}`}
                              onClick={spaLinkHandler(() => {
                                setCatMenuOpen(false);
                                onNavigate({ name: 'catalog', flag: col.flag });
                              })}
                              className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-semibold text-[#17233C] dark:text-slate-100 hover:bg-white dark:hover:bg-slate-800 hover:text-[#0755E9] flex items-center gap-2 transition-colors"
                            >
                              <col.icon className="w-3.5 h-3.5 text-[#0755E9] shrink-0" />
                              <span className="truncate">{col.label}</span>
                            </a>
                          ))}

                          {hasNestedChildren && (
                            <>
                              <p className="px-2.5 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
                                {ui.browseDepartments}
                              </p>
                              {parentCategories.map((pCat) => (
                                <a
                                  key={pCat.id}
                                  href={`/category/${encodeURIComponent(pCat.slug)}`}
                                  onMouseEnter={() => setActiveParentId(pCat.id)}
                                  onClick={spaLinkHandler(() => {
                                    setCatMenuOpen(false);
                                    onNavigate({ name: 'catalog', category: pCat.slug });
                                  })}
                                  className={`w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium flex items-center justify-between gap-2 transition-colors ${
                                    activeMegaParent?.id === pCat.id
                                      ? 'bg-white dark:bg-slate-900 text-[#0755E9] dark:text-blue-400 font-semibold shadow-2xs'
                                      : 'text-[#17233C] dark:text-slate-200 hover:bg-white/80 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  <span className="truncate">{pCat.name}</span>
                                  <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
                                </a>
                              ))}
                            </>
                          )}
                        </div>

                        <div className="col-span-8 p-4 max-h-[440px] overflow-y-auto">
                          <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-100 dark:border-slate-800">
                            <span className="font-display font-bold text-xs text-[#071B42] dark:text-white">
                              {hasNestedChildren && activeMegaParent ? activeMegaParent.name : ui.browseDepartments}
                            </span>
                            <a
                              href={
                                hasNestedChildren && activeMegaParent
                                  ? `/category/${encodeURIComponent(activeMegaParent.slug)}`
                                  : '/catalog'
                              }
                              onClick={spaLinkHandler(() => {
                                setCatMenuOpen(false);
                                onNavigate(
                                  hasNestedChildren && activeMegaParent
                                    ? { name: 'catalog', category: activeMegaParent.slug }
                                    : { name: 'catalog' }
                                );
                              })}
                              className="text-xs font-semibold text-[#0755E9] dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                            >
                              <span>{ui.viewAll}</span>
                              <ArrowRight className="w-3 h-3" />
                            </a>
                          </div>

                          <div className="grid grid-cols-2 gap-1.5">
                            {(hasNestedChildren && activeMegaParent && (childrenByParent.get(activeMegaParent.id)?.length || 0) > 0
                              ? childrenByParent.get(activeMegaParent.id)!
                              : categories
                            ).map((cat) => (
                              <a
                                key={cat.id}
                                href={`/category/${encodeURIComponent(cat.slug)}`}
                                onClick={spaLinkHandler(() => {
                                  setCatMenuOpen(false);
                                  onNavigate({ name: 'catalog', category: cat.slug });
                                })}
                                className="px-2.5 py-2 rounded-xl text-left hover:bg-[#EAF2FF] dark:hover:bg-slate-800 flex items-center justify-between gap-2 text-xs text-[#17233C] dark:text-slate-200 hover:text-[#0755E9] dark:hover:text-blue-400 transition-colors"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <span className="w-6 h-6 rounded-lg bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-400 flex items-center justify-center shrink-0">
                                    <CategoryIcon name={cat.icon_name || 'Package'} className="w-3.5 h-3.5" />
                                  </span>
                                  <span className="truncate font-medium">{cat.name}</span>
                                </span>
                                <span className="text-[11px] text-[#64748B] tabular-nums shrink-0">{cat.product_count}</span>
                              </a>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Clean Center/Left Primary Nav Links */}
                  <div className="flex items-center gap-6 overflow-x-auto no-scrollbar min-w-0">
                    {navLinks.map((link) => {
                      const active = isLinkActive(link);
                      return (
                        <a
                          key={link.id}
                          href={getNavHref(link)}
                          onClick={spaLinkHandler(() => navigateFromConfig(link))}
                          className={`relative py-3 whitespace-nowrap shrink-0 hover:text-[#0755E9] dark:hover:text-blue-400 transition-colors ${
                            active
                              ? 'text-[#0755E9] dark:text-blue-400 font-semibold'
                              : 'text-[#17233C] dark:text-slate-200'
                          }`}
                        >
                          <span>{getLinkDisplayLabel(link)}</span>
                          {active && (
                            <span
                              style={{ backgroundColor: primaryColor }}
                              className="absolute bottom-0 inset-x-0 h-[2.5px] rounded-full"
                              aria-hidden="true"
                            />
                          )}
                        </a>
                      );
                    })}
                  </div>
                </div>

                {/* Right Merchant / Utility Shortcuts */}
                <div className="flex items-center gap-4 text-xs text-[#64748B] dark:text-slate-300 shrink-0">
                  {firstStoreSlug && (
                    <a
                      href={`/store/${encodeURIComponent(firstStoreSlug)}`}
                      onClick={spaLinkHandler(() => onNavigate({ name: 'store', slug: firstStoreSlug }))}
                      className="hover:text-[#0755E9] dark:hover:text-blue-400 font-medium whitespace-nowrap hidden xl:inline"
                    >
                      {ui.stores}
                    </a>
                  )}
                  {headerCfg.show_seller_cta !== false && sellerRegEnabled && user?.role !== 'seller' && (
                    <button
                      type="button"
                      onClick={() => onOpenAuthModal('register-seller')}
                      className="hover:text-[#0755E9] dark:hover:text-blue-400 font-semibold text-[#0755E9] dark:text-blue-400 whitespace-nowrap cursor-pointer"
                    >
                      {ui.becomeSeller}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenCart}
                    className="hover:text-[#0755E9] dark:hover:text-blue-400 font-medium whitespace-nowrap cursor-pointer hidden lg:inline"
                  >
                    {lang === 'bn' ? 'কুইক ব্যাগ' : 'Quick Bag'} ({cartCount})
                  </button>
                </div>
              </div>
            </nav>

            {/* Mobile Horizontal Quick Links */}
            <nav
              aria-label="Quick marketplace links"
              className="md:hidden border-t border-[#EDF2FA] dark:border-slate-800 bg-white dark:bg-slate-900"
            >
              <div className="w-full px-3 h-10 flex items-center gap-4 overflow-x-auto no-scrollbar text-xs font-medium text-[#64748B] dark:text-slate-300">
                {navLinks.map((link) => (
                  <a
                    key={link.id}
                    href={getNavHref(link)}
                    onClick={spaLinkHandler(() => navigateFromConfig(link))}
                    className={`whitespace-nowrap shrink-0 py-1 ${
                      isLinkActive(link) ? 'text-[#0755E9] dark:text-blue-400 font-semibold' : ''
                    }`}
                  >
                    {getLinkDisplayLabel(link)}
                  </a>
                ))}
                {headerCfg.show_seller_cta !== false && sellerRegEnabled && (
                  <button
                    type="button"
                    onClick={() => onOpenAuthModal('register-seller')}
                    className="whitespace-nowrap shrink-0 cursor-pointer py-1 text-[#0755E9] font-semibold"
                  >
                    {ui.becomeSeller}
                  </button>
                )}
              </div>
            </nav>
          </>
        )}
      </header>

      {/* Mobile Slide-Over Navigation & Category Drawer */}
      {mobileDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={ui.browseDepartments}
          className="fixed inset-0 z-50 bg-black/50 md:hidden flex"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <div
            className="w-80 max-w-[86vw] bg-white dark:bg-slate-900 h-full flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 bg-[#071B42] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <NexoraBrandMark size="sm" />
                <span className="font-display font-bold text-sm">{siteName}</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close navigation menu"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {user && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    onNavigate({ name: 'account', tab: 'profile' });
                  }}
                  className="w-full p-3 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#DCE5F5] dark:border-slate-700 flex items-center gap-3 text-left cursor-pointer"
                >
                  <span className="w-10 h-10 rounded-full bg-[#0755E9] text-white font-display font-bold text-sm flex items-center justify-center shrink-0 overflow-hidden">
                    {user.avatar_url && !avatarError ? (
                      <img
                        src={user.avatar_url}
                        alt={user.name}
                        referrerPolicy="no-referrer"
                        onError={() => setAvatarError(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      user.name.trim().charAt(0).toUpperCase() || 'U'
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[#071B42] dark:text-white truncate">{user.name}</p>
                    <p className="text-[11px] text-[#0755E9] dark:text-blue-400 truncate">{user.email}</p>
                  </div>
                </button>
              )}

              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400 px-1">
                  {ui.curatedCollections}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {navLinks.map((link) => (
                    <a
                      key={link.id}
                      href={getNavHref(link)}
                      onClick={spaLinkHandler(() => navigateFromConfig(link))}
                      className="px-3 min-h-[42px] rounded-xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#17233C] dark:text-slate-100 flex items-center truncate"
                    >
                      {getLinkDisplayLabel(link)}
                    </a>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400 px-1">
                  {ui.categoriesHeading(categories.length)}
                </p>
                <div className="space-y-1">
                  {categories.map((cat) => (
                    <a
                      key={cat.id}
                      href={`/category/${encodeURIComponent(cat.slug)}`}
                      onClick={spaLinkHandler(() => {
                        setMobileDrawerOpen(false);
                        onNavigate({ name: 'catalog', category: cat.slug });
                      })}
                      className="w-full px-3 min-h-[42px] rounded-xl hover:bg-[#EAF2FF] dark:hover:bg-slate-800 flex items-center justify-between gap-2 text-xs text-[#17233C] dark:text-slate-200"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <CategoryIcon name={cat.icon_name || 'Package'} className="w-4 h-4 text-[#0755E9] dark:text-blue-400 shrink-0" />
                        <span className="truncate font-medium">{cat.name}</span>
                      </span>
                      <span className="text-[11px] text-[#64748B] tabular-nums">{cat.product_count}</span>
                    </a>
                  ))}
                </div>
              </div>
            </div>

            <div className="p-3.5 border-t border-[#E4E7EC] dark:border-slate-800 bg-[#F7F9FD] dark:bg-slate-800/70 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    onNavigate({ name: 'account', tab: 'track' });
                  }}
                  className="min-h-[42px] px-3 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#17233C] dark:text-slate-100 cursor-pointer"
                >
                  {ui.trackOrder}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    if (user?.role === 'seller') onNavigate({ name: 'seller' });
                    else onOpenAuthModal('seller-login');
                  }}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0755E9] text-white text-xs font-semibold cursor-pointer"
                >
                  {ui.sellerCenter}
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  if (user?.role === 'admin') onNavigate({ name: 'admin' });
                  else onOpenAuthModal('admin');
                }}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#071B42] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>
                  {user?.role === 'admin'
                    ? ui.adminPanel
                    : lang === 'bn'
                      ? 'অ্যাডমিন লগইন'
                      : 'Admin Login'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-[#E4E7EC] dark:border-slate-800 grid grid-cols-5 h-14"
      >
        <a
          href="/"
          onClick={spaLinkHandler(() => onNavigate({ name: 'home' }))}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium min-h-[44px] border-t-2 transition-colors ${
            currentView.name === 'home'
              ? 'border-[#0755E9] text-[#0755E9] dark:text-blue-400'
              : 'border-transparent text-[#64748B] dark:text-slate-300'
          }`}
        >
          <Home className="w-4 h-4" aria-hidden="true" />
          <span>{ui.home}</span>
        </a>
        <a
          href="/catalog"
          onClick={spaLinkHandler(() => onNavigate({ name: 'catalog' }))}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium min-h-[44px] border-t-2 transition-colors ${
            currentView.name === 'catalog'
              ? 'border-[#0755E9] text-[#0755E9] dark:text-blue-400'
              : 'border-transparent text-[#64748B] dark:text-slate-300'
          }`}
        >
          <Grid2x2 className="w-4 h-4" aria-hidden="true" />
          <span>{ui.categories}</span>
        </a>
        <a
          href="/wishlist"
          onClick={spaLinkHandler(() => onNavigate({ name: 'wishlist' }))}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium min-h-[44px] border-t-2 transition-colors relative ${
            currentView.name === 'wishlist' || (currentView.name === 'account' && currentView.tab === 'wishlist')
              ? 'border-[#0755E9] text-[#0755E9] dark:text-blue-400'
              : 'border-transparent text-[#64748B] dark:text-slate-300'
          }`}
        >
          <Heart className="w-4 h-4" aria-hidden="true" />
          <span>{ui.wishlist}</span>
        </a>
        <a
          href="/cart"
          onClick={spaLinkHandler(() => onNavigate({ name: 'cart' }))}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium min-h-[44px] border-t-2 transition-colors relative ${
            currentView.name === 'cart'
              ? 'border-[#0755E9] text-[#0755E9] dark:text-blue-400'
              : 'border-transparent text-[#64748B] dark:text-slate-300'
          }`}
        >
          <ShoppingCart className="w-4 h-4" aria-hidden="true" />
          <span>{ui.cart} ({cartCount})</span>
        </a>
        <button
          type="button"
          onClick={() => (user ? onNavigate({ name: 'account', tab: 'profile' }) : onOpenAuthModal('login'))}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium min-h-[44px] border-t-2 transition-colors ${
            currentView.name === 'account' && currentView.tab !== 'wishlist'
              ? 'border-[#0755E9] text-[#0755E9] dark:text-blue-400'
              : 'border-transparent text-[#64748B] dark:text-slate-300'
          }`}
        >
          <UserIcon className="w-4 h-4" aria-hidden="true" />
          <span>{ui.account}</span>
        </button>
      </nav>
    </>
  );
});
