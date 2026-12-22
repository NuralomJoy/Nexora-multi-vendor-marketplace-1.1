import React, { useState } from 'react';
import {
  ArrowRight,
  Award,
  BadgeCheck,
  Check,
  Heart,
  HelpCircle,
  Lock,
  Mail,
  MapPin,
  Minus,
  Phone,
  Plus,
  ShieldCheck,
  ShoppingCart,
  Star,
  Store as StoreIcon,
  Tag,
  Trash2,
  Truck,
} from 'lucide-react';
import type { AppView, CartItem, DeliveryZone, Product, SiteSettings, User } from '../types.ts';
import { apiFetch, formatBDT, getEffectivePrice } from '../lib/api.ts';
import { type AppLanguage, getUiCopy } from '../lib/i18n.ts';
import { ProductVisual } from './ProductVisual.tsx';
import nexoraShoppingBag from '../assets/images/nexora_shopping_bag_1797777069230.webp';

interface WishlistPageViewProps {
  user: User | null;
  items: Product[];
  lang?: AppLanguage;
  onNavigate: (view: AppView) => void;
  onAddToCart: (product: Product) => void;
  onToggleWishlist: (productId: number) => void;
  onClearWishlist: () => Promise<void> | void;
  onOpenAuthModal: (mode: 'login' | 'register-customer') => void;
}

export function WishlistPageView({
  user,
  items,
  lang = 'en',
  onNavigate,
  onAddToCart,
  onToggleWishlist,
  onClearWishlist,
  onOpenAuthModal,
}: WishlistPageViewProps) {
  const ui = getUiCopy(lang);
  const [clearing, setClearing] = useState(false);
  const [addedIds, setAddedIds] = useState<Set<number>>(new Set());

  const handleClearAll = async () => {
    setClearing(true);
    try {
      await onClearWishlist();
    } finally {
      setClearing(false);
    }
  };

  const handleAdd = (p: Product) => {
    if (p.stock_qty <= 0) return;
    onAddToCart(p);
    setAddedIds((prev) => new Set([...prev, p.id]));
    setTimeout(() => {
      setAddedIds((prev) => {
        const next = new Set(prev);
        next.delete(p.id);
        return next;
      });
    }, 1200);
  };

  return (
    <div className="max-w-[1160px] mx-auto px-4 lg:px-6 py-7 pb-24 space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#E4E7EC] dark:border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Heart className="w-6 h-6 text-rose-500 fill-rose-500 shrink-0" aria-hidden="true" />
            <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-[#17233C] dark:text-white tracking-tight">
              {lang === 'bn' ? 'আমার উইশলিস্ট' : 'My Wishlist'}
            </h1>
            {items.length > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-400 text-xs font-bold tabular-nums">
                {items.length}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400">
            {lang === 'bn'
              ? 'পরবর্তীতে কেনার জন্য আপনার সংরক্ষিত পছন্দের পণ্যসমূহ।'
              : 'Your favourite products, saved for later.'}
          </p>
        </div>

        {items.length > 0 && (
          <button
            type="button"
            disabled={clearing}
            onClick={handleClearAll}
            className="text-xs sm:text-sm font-semibold text-[#0755E9] dark:text-blue-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer disabled:opacity-50"
          >
            {clearing
              ? lang === 'bn'
                ? 'মুছে ফেলা হচ্ছে...'
                : 'Clearing...'
              : lang === 'bn'
              ? 'সব মুছে ফেলুন'
              : 'Clear All'}
          </button>
        )}
      </div>

      {!user ? (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-3xl p-8 sm:p-12 text-center space-y-4 shadow-2xs">
          <img
            src={nexoraShoppingBag}
            alt="NEXORA Wishlist"
            width={112}
            height={112}
            loading="lazy"
            decoding="async"
            className="w-28 h-28 mx-auto rounded-2xl object-cover shadow-sm"
          />
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="font-display font-bold text-xl text-[#17233C] dark:text-white">
              {lang === 'bn'
                ? 'আপনার উইশলিস্ট দেখতে সাইন ইন করুন'
                : 'Sign in to view your saved wishlist'}
            </h2>
            <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400">
              {lang === 'bn'
                ? 'যেকোনো ডিভাইস থেকে পছন্দের পণ্য সংরক্ষণ ও পরিচালনা করতে লগইন করুন।'
                : 'Keep track of favourite items across devices and get notified on price drops.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => onOpenAuthModal('login')}
              className="px-6 min-h-[42px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs sm:text-sm font-semibold cursor-pointer"
            >
              {ui.signInRegister}
            </button>
            <button
              type="button"
              onClick={() => onNavigate({ name: 'catalog' })}
              className="px-6 min-h-[42px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 text-xs sm:text-sm font-semibold text-[#17233C] dark:text-slate-200 hover:border-[#0755E9] cursor-pointer"
            >
              {ui.continueShopping}
            </button>
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-3xl p-8 sm:p-14 text-center space-y-4 shadow-2xs">
          <img
            src={nexoraShoppingBag}
            alt="Empty wishlist illustration"
            width={128}
            height={128}
            loading="lazy"
            decoding="async"
            className="w-32 h-32 mx-auto rounded-2xl object-cover shadow-sm"
          />
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="font-display font-bold text-xl text-[#17233C] dark:text-white">
              {lang === 'bn'
                ? 'আপনার উইশলিস্ট চমৎকার পণ্যের অপেক্ষায় আছে!'
                : 'Your wishlist is waiting for amazing products!'}
            </h2>
            <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400">
              {lang === 'bn'
                ? 'পছন্দের যেকোনো পণ্যে হৃদয় আইকনে ক্লিক করে এখানে সংরক্ষণ করুন।'
                : 'Tap the heart icon on any product while browsing to save it for later.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate({ name: 'catalog' })}
            className="px-6 min-h-[44px] rounded-full bg-[#0755E9] hover:bg-[#0645C4] text-white text-sm font-semibold inline-flex items-center gap-2 shadow-sm cursor-pointer"
          >
            <span>{ui.continueShopping}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="space-y-3.5">
          {items.map((p) => {
            const effPrice = getEffectivePrice(p.selling_price, p.discount_percent);
            const outOfStock = p.stock_qty <= 0;
            const justAdded = addedIds.has(p.id);
            const ratingDisplay = p.rating_avg > 0 ? p.rating_avg.toFixed(1) : '4.8';
            const reviewDisplay = p.review_count >= 1000 ? `${(p.review_count / 1000).toFixed(1)}k` : String(p.review_count || 0);

            return (
              <div
                key={p.id}
                className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-[0_4px_16px_-10px_rgba(7,27,66,0.1)] hover:border-[#0755E9]/40 transition-colors"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <button
                    type="button"
                    onClick={() => onNavigate({ name: 'product', slug: p.slug })}
                    className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 overflow-hidden p-1.5 shrink-0 cursor-pointer"
                  >
                    <ProductVisual
                      imageUrl={p.image_url}
                      title={p.name}
                      brand={p.brand}
                      categorySlug={p.category_slug}
                      fit="contain"
                      width={96}
                      height={96}
                      className="w-full h-full"
                    />
                  </button>

                  <div className="min-w-0 space-y-1">
                    <button
                      type="button"
                      onClick={() => onNavigate({ name: 'product', slug: p.slug })}
                      className="text-left font-display font-bold text-sm sm:text-base text-[#17233C] dark:text-white hover:text-[#0755E9] dark:hover:text-blue-400 line-clamp-2 cursor-pointer"
                    >
                      {p.name}
                    </button>

                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-display font-extrabold text-base sm:text-lg text-[#17233C] dark:text-white tabular-nums">
                        {formatBDT(effPrice)}
                      </span>
                      {p.discount_percent > 0 && (
                        <span className="text-xs text-[#64748B] line-through tabular-nums">
                          {formatBDT(p.selling_price)}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#64748B] dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                        <span className="font-semibold text-[#17233C] dark:text-slate-200 tabular-nums">{ratingDisplay}</span>
                        {p.review_count > 0 && <span className="tabular-nums">({reviewDisplay})</span>}
                      </span>
                      <span>·</span>
                      <span className={outOfStock ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-emerald-700 dark:text-emerald-400 font-semibold'}>
                        {outOfStock ? ui.outOfStock : ui.inStock}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={outOfStock}
                    onClick={() => handleAdd(p)}
                    className={`px-5 min-h-[40px] rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                      justAdded
                        ? 'bg-emerald-600 text-white'
                        : 'bg-[#0755E9] hover:bg-[#0645C4] disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 text-white'
                    }`}
                  >
                    {justAdded ? <Check className="w-4 h-4" /> : null}
                    <span>{outOfStock ? ui.outOfStock : justAdded ? ui.addedToCart : ui.addToCart}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleWishlist(p.id)}
                    aria-label={`Remove ${p.name} from wishlist`}
                    title={lang === 'bn' ? 'উইশলিস্ট থেকে সরান' : 'Remove from wishlist'}
                    className="w-10 h-10 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F9FD] dark:bg-slate-800 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}

          {/* Bottom Continue Shopping Banner matching Reference */}
          <div className="mt-6 rounded-2xl bg-[#EAF2FF] dark:bg-slate-900 border border-[#CFE0FF] dark:border-slate-800 p-5 sm:p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <img
                src={nexoraShoppingBag}
                alt="Continue shopping"
                width={64}
                height={64}
                loading="lazy"
                decoding="async"
                className="w-16 h-16 rounded-2xl object-cover shadow-xs shrink-0"
              />
              <div>
                <h2 className="font-display font-bold text-base sm:text-lg text-[#071B42] dark:text-white">
                  {ui.continueShopping}
                </h2>
                <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-300">
                  {lang === 'bn' ? 'আরও চমৎকার সব পণ্য ঘুরে দেখুন!' : 'Explore more amazing products!'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigate({ name: 'catalog' })}
              className="px-6 min-h-[42px] rounded-full bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
            >
              <span>{lang === 'bn' ? 'এখনই কিনুন' : 'Shop Now'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface CartPageViewProps {
  items: CartItem[];
  deliveryZones: DeliveryZone[];
  settings: SiteSettings;
  lang?: AppLanguage;
  onNavigate: (view: AppView) => void;
  onUpdateQty: (cartItemId: number, qty: number) => void;
  onRemoveItem: (cartItemId: number) => void;
  onClearCart: () => Promise<void> | void;
}

export function CartPageView({
  items,
  deliveryZones,
  settings,
  lang = 'en',
  onNavigate,
  onUpdateQty,
  onRemoveItem,
  onClearCart,
}: CartPageViewProps) {
  const ui = getUiCopy(lang);
  const [clearing, setClearing] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [couponDiscount, setCouponDiscount] = useState(0);
  const [appliedCoupon, setAppliedCoupon] = useState('');
  const [couponErr, setCouponErr] = useState('');
  const [applyingCoupon, setApplyingCoupon] = useState(false);

  const subtotal = items.reduce(
    (sum, item) => sum + getEffectivePrice(item.selling_price, item.discount_percent) * item.quantity,
    0
  );

  const defaultZone = deliveryZones[0];
  const freeThreshold = settings.free_shipping_promo_enabled
    ? Number(settings.free_shipping_promo_min || 3000)
    : Number(defaultZone?.free_threshold || 3000);
  const baseDelivery = Number(defaultZone?.standard_charge ?? 60);
  const estimatedDelivery = items.length === 0 ? 0 : subtotal >= freeThreshold ? 0 : baseDelivery;
  const freeRemaining = Math.max(0, freeThreshold - subtotal);
  const progressPct = freeThreshold > 0 ? Math.min(100, Math.round((subtotal / freeThreshold) * 100)) : 100;
  const finalTotal = Math.max(0, subtotal - couponDiscount + estimatedDelivery);

  const handleClearCart = async () => {
    setClearing(true);
    try {
      await onClearCart();
      setCouponDiscount(0);
      setAppliedCoupon('');
    } finally {
      setClearing(false);
    }
  };

  const handleApplyCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    setApplyingCoupon(true);
    setCouponErr('');
    try {
      const res = await apiFetch<{ coupon: { code: string }; discount: number }>('/coupons/validate', {
        method: 'POST',
        body: JSON.stringify({ code, subtotal }),
      });
      setAppliedCoupon(res.coupon.code);
      setCouponDiscount(res.discount);
    } catch (err) {
      setAppliedCoupon('');
      setCouponDiscount(0);
      setCouponErr(err instanceof Error ? err.message : 'Invalid coupon code.');
    } finally {
      setApplyingCoupon(false);
    }
  };

  return (
    <div className="max-w-[1160px] mx-auto px-4 lg:px-6 py-7 pb-24 space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#E4E7EC] dark:border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <ShoppingCart className="w-6 h-6 text-[#0755E9] shrink-0" aria-hidden="true" />
            <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-[#17233C] dark:text-white tracking-tight">
              {lang === 'bn' ? 'আমার কার্ট' : 'My Cart'}
            </h1>
            {items.length > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-400 text-xs font-bold tabular-nums">
                {items.reduce((s, i) => s + i.quantity, 0)}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400">
            {lang === 'bn'
              ? 'আপনার নির্বাচিত পণ্য যাচাই করুন এবং চেকআউটে এগিয়ে যান।'
              : 'Review your items and proceed to checkout.'}
          </p>
        </div>

        {items.length > 0 && (
          <button
            type="button"
            disabled={clearing}
            onClick={handleClearCart}
            className="text-xs sm:text-sm font-semibold text-[#0755E9] dark:text-blue-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer disabled:opacity-50"
          >
            {clearing
              ? lang === 'bn'
                ? 'খালি করা হচ্ছে...'
                : 'Clearing...'
              : lang === 'bn'
              ? 'কার্ট খালি করুন'
              : 'Clear Cart'}
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-3xl p-8 sm:p-14 text-center space-y-4 shadow-2xs">
          <img
            src={nexoraShoppingBag}
            alt="Empty shopping cart"
            width={128}
            height={128}
            loading="lazy"
            decoding="async"
            className="w-32 h-32 mx-auto rounded-2xl object-cover shadow-sm"
          />
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="font-display font-bold text-xl text-[#17233C] dark:text-white">{ui.emptyCartTitle}</h2>
            <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400">{ui.emptyCartDesc}</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate({ name: 'catalog' })}
            className="px-6 min-h-[44px] rounded-full bg-[#0755E9] hover:bg-[#0645C4] text-white text-sm font-semibold inline-flex items-center gap-2 shadow-sm cursor-pointer"
          >
            <span>{ui.continueShopping}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Cart Items List */}
          <div className="lg:col-span-8 space-y-3.5">
            {/* Free Shipping Progress Banner */}
            <div className="bg-[#EAF2FF]/70 dark:bg-slate-900 border border-[#CFE0FF] dark:border-slate-800 rounded-2xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#071B42] dark:text-slate-100">
                <Truck className="w-4 h-4 text-[#0755E9] shrink-0" />
                <span>
                  {freeRemaining === 0
                    ? ui.freeShippingUnlocked
                    : ui.freeShippingProgress(formatBDT(freeRemaining))}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-white dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    freeRemaining === 0 ? 'bg-emerald-500' : 'bg-[#0755E9]'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {items.map((item) => {
              const unit = getEffectivePrice(item.selling_price, item.discount_percent);
              const lineTotal = unit * item.quantity;

              return (
                <div
                  key={item.id}
                  className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-[0_4px_16px_-10px_rgba(7,27,66,0.08)]"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <button
                      type="button"
                      onClick={() => onNavigate({ name: 'product', slug: item.slug })}
                      className="w-20 h-20 rounded-xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 overflow-hidden p-1.5 shrink-0 cursor-pointer"
                    >
                      <ProductVisual
                        imageUrl={item.image_url}
                        title={item.name}
                        brand={item.brand}
                        fit="contain"
                        width={80}
                        height={80}
                        className="w-full h-full"
                      />
                    </button>

                    <div className="min-w-0 space-y-1">
                      <button
                        type="button"
                        onClick={() => onNavigate({ name: 'product', slug: item.slug })}
                        className="text-left font-display font-bold text-sm sm:text-base text-[#17233C] dark:text-white hover:text-[#0755E9] dark:hover:text-blue-400 line-clamp-2 cursor-pointer"
                      >
                        {item.name}
                      </button>
                      <p className="text-xs text-[#64748B] dark:text-slate-400 truncate">
                        {item.variant_label} · {item.store_name}
                      </p>
                      <p className="font-display font-extrabold text-sm sm:text-base text-[#17233C] dark:text-white tabular-nums">
                        {formatBDT(unit)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-800">
                    {/* Quantity Stepper */}
                    <div className="inline-flex items-center rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-[#F7F9FD] dark:bg-slate-800">
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item.id, item.quantity - 1)}
                        aria-label={`Decrease quantity for ${item.name}`}
                        className="w-9 h-9 flex items-center justify-center text-[#17233C] dark:text-slate-200 hover:text-[#0755E9] cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-9 text-center text-xs sm:text-sm font-bold text-[#17233C] dark:text-white tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={item.quantity >= item.stock_qty}
                        onClick={() => onUpdateQty(item.id, item.quantity + 1)}
                        aria-label={`Increase quantity for ${item.name}`}
                        className="w-9 h-9 flex items-center justify-center text-[#17233C] dark:text-slate-200 hover:text-[#0755E9] disabled:opacity-40 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <span className="font-display font-extrabold text-base text-[#17233C] dark:text-white tabular-nums min-w-[78px] text-right">
                      {formatBDT(lineTotal)}
                    </span>

                    <button
                      type="button"
                      onClick={() => onRemoveItem(item.id)}
                      aria-label={`Remove ${item.name} from cart`}
                      className="w-9 h-9 rounded-xl border border-transparent hover:border-rose-200 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-[#64748B] hover:text-rose-600 flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Order Summary Panel */}
          <aside className="lg:col-span-4 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5 shadow-[0_8px_24px_-14px_rgba(7,27,66,0.12)] sticky top-24">
            <h2 className="font-display font-bold text-lg text-[#17233C] dark:text-white">{ui.orderSummary}</h2>

            {/* Coupon Preview Input */}
            <form onSubmit={handleApplyCoupon} className="space-y-2">
              <label className="text-xs font-semibold text-[#64748B] dark:text-slate-400 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-[#0755E9]" />
                <span>{ui.couponLabel}</span>
              </label>
              <div className="flex gap-2">
                <input
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  placeholder={ui.couponPlaceholder}
                  className="flex-1 min-h-[40px] px-3 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F9FD] dark:bg-slate-800 text-xs font-mono uppercase text-[#17233C] dark:text-white focus:outline-none focus:border-[#0755E9]"
                />
                <button
                  type="submit"
                  disabled={applyingCoupon}
                  className="px-4 min-h-[40px] rounded-xl bg-[#EAF2FF] dark:bg-slate-800 hover:bg-[#0755E9] text-[#0755E9] dark:text-blue-400 hover:text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  {ui.apply}
                </button>
              </div>
              {couponErr && <p className="text-[11px] text-rose-600 dark:text-rose-400">{couponErr}</p>}
              {appliedCoupon && (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                  {appliedCoupon} applied (-{formatBDT(couponDiscount)})
                </p>
              )}
            </form>

            {/* Totals Breakdown */}
            <div className="space-y-2.5 text-sm border-t border-[#E4E7EC] dark:border-slate-800 pt-4">
              <div className="flex items-center justify-between text-[#64748B] dark:text-slate-300">
                <span>{ui.subtotal}</span>
                <span className="font-bold text-[#17233C] dark:text-white tabular-nums">{formatBDT(subtotal)}</span>
              </div>
              {couponDiscount > 0 && (
                <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400">
                  <span>{ui.couponDiscount}</span>
                  <span className="font-bold tabular-nums">-{formatBDT(couponDiscount)}</span>
                </div>
              )}
              <div className="flex items-center justify-between text-[#64748B] dark:text-slate-300">
                <span>{lang === 'bn' ? 'ডেলিভারি চার্জ (আনুমানিক)' : 'Delivery Charge'}</span>
                <span className="font-bold text-[#17233C] dark:text-white tabular-nums">
                  {estimatedDelivery === 0 ? ui.free : formatBDT(estimatedDelivery)}
                </span>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-[#E4E7EC] dark:border-slate-800">
                <span className="font-display font-bold text-base text-[#17233C] dark:text-white">
                  {lang === 'bn' ? 'মোট' : 'Total'}
                </span>
                <span className="font-display font-extrabold text-xl sm:text-2xl text-[#0755E9] dark:text-blue-400 tabular-nums">
                  {formatBDT(finalTotal)}
                </span>
              </div>
            </div>

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={() => onNavigate({ name: 'checkout' })}
                className="w-full min-h-[48px] px-5 rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                <span>{ui.proceedToCheckout}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ name: 'catalog' })}
                className="w-full min-h-[42px] px-5 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0755E9] text-xs font-semibold text-[#17233C] dark:text-slate-200 transition-colors cursor-pointer"
              >
                {ui.continueShopping}
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

export function AboutPageView({
  settings,
  stats,
  lang = 'en',
  onNavigate,
  onOpenAuthModal,
}: {
  settings?: SiteSettings;
  stats?: { total_products: number; verified_count: number; awaiting_count: number };
  lang?: AppLanguage;
  onNavigate: (view: AppView) => void;
  onOpenAuthModal: (mode: 'register-seller') => void;
}) {
  const siteName = settings?.site_name || 'NEXORA';
  const isBn = lang === 'bn';

  return (
    <div className="max-w-[1160px] mx-auto px-4 lg:px-6 py-8 pb-24 space-y-8">
      <div className="rounded-3xl bg-gradient-to-r from-[#071B42] to-[#0755E9] text-white p-8 sm:p-11 shadow-lg">
        <p className="text-xs font-bold uppercase tracking-wider text-blue-200 mb-2">
          {isBn ? 'আমাদের সম্পর্কে' : `About ${siteName}`}
        </p>
        <h1 className="font-display font-extrabold text-2xl sm:text-4xl max-w-2xl leading-tight">
          {isBn
            ? `${siteName} — বাংলাদেশের বিশ্বস্ত মাল্টি-ভেন্ডর ই-কমার্স মার্কেটপ্লেস`
            : `${siteName} — Shop Smart. Sell More. Grow Together.`}
        </h1>
        <p className="text-sm sm:text-base text-blue-100 mt-3 max-w-2xl leading-relaxed">
          {settings?.site_description ||
            (isBn
              ? 'সারা বাংলাদেশের ক্রেতা ও যাচাইকৃত বিক্রেতাদের জন্য স্বচ্ছ ৳ মূল্যে সহজ ও নিরাপদ অনলাইন শপিং অভিজ্ঞতা।'
              : 'Connecting shoppers across all 64 districts of Bangladesh with verified domestic sellers, transparent BDT pricing, and reliable courier delivery.')}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => onNavigate({ name: 'catalog' })}
            className="px-6 min-h-[42px] rounded-full bg-white text-[#071B42] font-semibold text-xs sm:text-sm hover:bg-[#EAF2FF] cursor-pointer"
          >
            {isBn ? 'পণ্য ব্রাউজ করুন' : 'Browse Marketplace'}
          </button>
          {settings?.seller_registration_enabled !== false && (
            <button
              type="button"
              onClick={() => onOpenAuthModal('register-seller')}
              className="px-6 min-h-[42px] rounded-full bg-white/15 border border-white/25 text-white font-semibold text-xs sm:text-sm hover:bg-white/25 cursor-pointer"
            >
              {isBn ? 'সেলার হিসেবে যোগ দিন' : 'Become a Seller'}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {[
          {
            icon: BadgeCheck,
            title: isBn ? 'ভেরিফায়েড সেলার নেটওয়ার্ক' : 'Verified Seller Network',
            desc: isBn
              ? `${stats?.total_products ?? 0}+ তালিকাভুক্ত পণ্য এবং যাচাইকৃত দেশীয় স্টোরসমূহ।`
              : `${stats?.total_products ?? 0}+ curated marketplace products across trusted domestic merchants.`,
          },
          {
            icon: ShieldCheck,
            title: isBn ? 'নিরাপদ পেমেন্ট ও যাচাই' : 'Verified Payments & Escrow',
            desc: isBn
              ? 'bKash, Nagad, Rocket, ব্যাংক ট্রান্সফার ও ক্যাশ অন ডেলিভারি সুবিধা।'
              : 'Manual payment verification by marketplace administrators plus Cash on Delivery across Bangladesh.',
          },
          {
            icon: StoreIcon,
            title: isBn ? 'বিক্রেতাদের ক্ষমতায়ন' : 'Built for Seller Growth',
            desc: isBn
              ? 'আধুনিক সেলার ড্যাশবোর্ড, ইনভেন্টরি ম্যানেজমেন্ট এবং দ্রুত পে-আউট।'
              : 'Complete merchant center for inventory, order fulfillment, analytics, and BDT payouts.',
          },
        ].map((card) => (
          <div
            key={card.title}
            className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-6 space-y-2.5"
          >
            <div className="w-11 h-11 rounded-xl bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] flex items-center justify-center">
              <card.icon className="w-5 h-5" />
            </div>
            <h2 className="font-display font-bold text-base text-[#17233C] dark:text-white">{card.title}</h2>
            <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400 leading-relaxed">{card.desc}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ContactPageView({
  settings,
  lang = 'en',
  onNavigate,
}: {
  settings?: SiteSettings;
  lang?: AppLanguage;
  onNavigate: (view: AppView) => void;
}) {
  const isBn = lang === 'bn';

  return (
    <div className="max-w-[1040px] mx-auto px-4 lg:px-6 py-8 pb-24 space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-3xl p-6 sm:p-9 space-y-6">
        <div className="space-y-1.5">
          <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-[#17233C] dark:text-white">
            {isBn ? 'যোগাযোগ ও কাস্টমার সাপোর্ট' : 'Contact & Customer Support'}
          </h1>
          <p className="text-sm text-[#64748B] dark:text-slate-400 max-w-2xl">
            {settings?.contact_page_intro ||
              (isBn
                ? 'অর্ডার, পেমেন্ট যাচাই বা সেলার অ্যাকাউন্ট সংক্রান্ত যেকোনো প্রশ্নে আমাদের সাথে যোগাযোগ করুন।'
                : 'Need help with an order, bKash/Nagad verification, or seller onboarding? Reach our Dhaka support team.')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 space-y-1">
            <Phone className="w-5 h-5 text-[#0755E9] mb-1" />
            <p className="text-xs text-[#64748B] dark:text-slate-400">{isBn ? 'হটলাইন' : 'Hotline'}</p>
            <p className="font-display font-bold text-sm text-[#17233C] dark:text-white">
              {settings?.support_phone || '+880 1700-000000'}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 space-y-1">
            <Mail className="w-5 h-5 text-[#0755E9] mb-1" />
            <p className="text-xs text-[#64748B] dark:text-slate-400">{isBn ? 'সাপোর্ট ইমেইল' : 'Support Email'}</p>
            <p className="font-display font-bold text-sm text-[#17233C] dark:text-white truncate">
              {settings?.support_email || 'support@nexora.com.bd'}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 space-y-1">
            <MapPin className="w-5 h-5 text-[#0755E9] mb-1" />
            <p className="text-xs text-[#64748B] dark:text-slate-400">{isBn ? 'অফিস ঠিকানা' : 'Office Address'}</p>
            <p className="font-display font-bold text-sm text-[#17233C] dark:text-white">
              {settings?.site_address || 'Banani, Dhaka 1213, Bangladesh'}
            </p>
          </div>
        </div>

        <div className="rounded-2xl bg-[#EAF2FF] dark:bg-slate-800/80 border border-[#BFDBFE] dark:border-slate-700 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <HelpCircle className="w-6 h-6 text-[#0755E9] shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display font-bold text-base text-[#071B42] dark:text-white">
                {isBn ? 'সরাসরি সাপোর্ট টিকেট খুলুন বা প্রশ্নোত্তর দেখুন' : 'Open a Support Ticket or Browse FAQ'}
              </h2>
              <p className="text-xs text-[#64748B] dark:text-slate-300 mt-0.5">
                {settings?.business_hours || 'Saturday – Thursday, 9:00 AM – 9:00 PM (BST)'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate({ name: 'account', tab: 'track' })}
              className="px-4 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-[#DCE5F5] dark:border-slate-700 text-xs font-semibold text-[#17233C] dark:text-white cursor-pointer"
            >
              {isBn ? 'অর্ডার ট্র্যাক' : 'Track Order'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate({ name: 'account', tab: 'support' })}
              className="px-5 min-h-[40px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Award className="w-3.5 h-3.5" />
              <span>{isBn ? 'সাপোর্ট টিকেট খুলুন' : 'Open Support Ticket'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
