import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, BadgeCheck, GitCompareArrows, Minus, Plus, ShoppingBag, Star, Store as StoreIcon, Truck, X } from 'lucide-react';
import type { AppView, Product, Store } from '../types.ts';
import { apiFetch, formatBDT, getEffectivePrice, spaLinkHandler } from '../lib/api.ts';
import { type AppLanguage, getUiCopy } from '../lib/i18n.ts';
import { realtimeClient } from '../lib/realtime.ts';
import { ProductVisual } from './ProductVisual.tsx';
import { ProductCard } from './ProductCard.tsx';

export const StorefrontView = React.memo(function StorefrontView({
  slug,
  wishlistIds,
  compareIds,
  lang = 'bn',
  onNavigate,
  onBack,
  onQuickView,
  onAddToCart,
  onToggleWishlist,
  onToggleCompare,
}: {
  slug: string;
  wishlistIds: Set<number>;
  compareIds: Set<number>;
  lang?: AppLanguage;
  onNavigate: (view: AppView) => void;
  onBack?: () => void;
  onQuickView: (p: Product) => void;
  onAddToCart: (p: Product) => void;
  onToggleWishlist: (id: number) => void;
  onToggleCompare: (p: Product) => void;
}) {
  const ui = getUiCopy(lang);
  const [store, setStore] = useState<Store | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchStore = (silent = false) => {
      if (!silent) setLoading(true);
      apiFetch<{ store: Store; products: Product[] }>(`/stores/${encodeURIComponent(slug)}`)
        .then((res) => {
          setStore(res.store);
          setProducts(res.products);
        })
        .catch(() => setStore(null))
        .finally(() => {
          if (!silent) setLoading(false);
        });
    };

    fetchStore(false);
    const unsubscribe = realtimeClient.subscribe((msg) => {
      if (
        msg.type === 'product:created' ||
        msg.type === 'product:updated' ||
        msg.type === 'product:deleted' ||
        msg.type === 'store:changed' ||
        msg.type === 'reconnected'
      ) {
        fetchStore(true);
      }
    });
    return () => {
      unsubscribe();
    };
  }, [slug]);

  const handleOpenProduct = useCallback(
    (s: string) => onNavigate({ name: 'product', slug: s }),
    [onNavigate]
  );

  if (loading) {
    return (
      <div className="max-w-[1320px] mx-auto px-4 lg:px-6 py-8 space-y-6">
        <div className="h-40 rounded-2xl bg-slate-900/80 border border-[#E4E7EC] dark:border-slate-800 animate-pulse" />
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-64 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (!store) {
    return (
      <div className="max-w-[1320px] mx-auto px-4 py-16">
        <div className="max-w-md mx-auto bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-8 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#EFF6FF] dark:bg-slate-800 text-[#1746A2] dark:text-blue-400 flex items-center justify-center">
            <StoreIcon className="w-6 h-6" />
          </div>
          <h1 className="font-display font-bold text-xl text-[#0B1F3A] dark:text-white">
            {lang === 'bn' ? 'স্টোর পাওয়া যায়নি' : 'Storefront Not Found'}
          </h1>
          <p className="text-xs text-[#475467] dark:text-slate-400">
            {lang === 'bn' ? 'এই সেলার স্টোরটি বর্তমানে উপলব্ধ নেই।' : 'This seller storefront is currently unavailable.'}
          </p>
          <a
            href="/catalog"
            onClick={spaLinkHandler(() => onNavigate({ name: 'catalog' }))}
            className="px-5 min-h-[40px] rounded-xl bg-[#1746A2] hover:bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center"
          >
            {ui.browseMarketplace}
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1320px] mx-auto px-4 lg:px-6 py-8 pb-24 space-y-6">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 hover:border-[#1746A2] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{ui.back}</span>
        </button>
      )}
      <div className="bg-gradient-to-r from-[#0B1F3A] via-[#1746A2] to-[#2563EB] text-white rounded-2xl p-6 md:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="flex items-start gap-4">
          <div className="w-14 h-14 rounded-2xl bg-white/15 border border-white/15 flex items-center justify-center shrink-0">
            <StoreIcon className="w-7 h-7" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display font-bold text-2xl">{store.name}</h1>
              {store.verified === 1 && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-200">
                  <BadgeCheck className="w-4 h-4 text-blue-300" />
                  <span>{ui.verifiedSeller}</span>
                </span>
              )}
            </div>
            <p className="text-sm text-blue-100 mt-1 max-w-2xl">{store.description}</p>
            <p className="text-xs text-blue-200 mt-2 tabular-nums">
              {store.district}, {store.division}
              {Number(store.rating_avg || 0) > 0 ? ` · ${Number(store.rating_avg).toFixed(1)}★` : ''} · {ui.productsCount(products.length)}
            </p>
          </div>
        </div>
      </div>

      {products.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-10 text-center space-y-3">
          <p className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">{ui.noProductsTitle}</p>
          <button
            type="button"
            onClick={() => onNavigate({ name: 'catalog' })}
            className="px-5 min-h-[40px] rounded-xl bg-[#1746A2] text-white text-xs font-semibold cursor-pointer"
          >
            {ui.browseMarketplace}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
          {products.map((p) => (
            <ProductCard
              key={p.id}
              product={p}
              lang={lang}
              isWished={wishlistIds.has(p.id)}
              isCompared={compareIds.has(p.id)}
              onOpenProduct={handleOpenProduct}
              onOpenBrand={(brand) => onNavigate({ name: 'catalog', brand })}
              onQuickView={onQuickView}
              onAddToCart={onAddToCart}
              onToggleWishlist={onToggleWishlist}
              onToggleCompare={onToggleCompare}
            />
          ))}
        </div>
      )}
    </div>
  );
});

export function QuickViewModal({
  product,
  lang = 'bn',
  onClose,
  onAddToCart,
  onOpenProduct,
}: {
  product: Product | null;
  lang?: AppLanguage;
  onClose: () => void;
  onAddToCart: (p: Product, quantity: number) => void;
  onOpenProduct: (slug: string) => void;
}) {
  const [qty, setQty] = useState(1);

  useEffect(() => {
    setQty(1);
  }, [product?.id]);

  useEffect(() => {
    if (!product) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [product, onClose]);

  if (!product) return null;
  const ui = getUiCopy(lang);
  const effective = getEffectivePrice(product.selling_price, product.discount_percent);
  const maxStock = Math.max(1, product.stock_qty);
  const soldCount = Number(product.sold_count || 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-view-title"
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4 animate-nx-fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-[18px] border border-[#E4E7EC] dark:border-slate-800 overflow-hidden shadow-2xl grid grid-cols-1 md:grid-cols-2 animate-nx-scale-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative aspect-[4/3] md:aspect-auto bg-white dark:bg-slate-900 border-b md:border-b-0 md:border-r border-[#E4E7EC] dark:border-slate-800 p-6 flex items-center justify-center">
          <ProductVisual
            imageUrl={product.image_url}
            title={product.name}
            brand={product.brand}
            categorySlug={product.category_slug}
            width={360}
            height={270}
            sizes="(max-width:768px) 100vw, 320px"
            className="w-full h-full max-h-[280px]"
            iconSize="w-12 h-12"
            fit="contain"
          />
          {product.discount_percent > 0 && (
            <span className="absolute top-3 left-3 px-2.5 py-1 rounded-md bg-[#C2410C] text-white text-xs font-bold tabular-nums">
              -{product.discount_percent}%
            </span>
          )}
          {product.free_delivery === 1 && (
            <span className="absolute bottom-3 left-3 px-2 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-semibold inline-flex items-center gap-1">
              <Truck className="w-3.5 h-3.5" />
              {ui.freeDelivery}
            </span>
          )}
        </div>
        <div className="p-6 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-bold text-[#1746A2] dark:text-blue-400 uppercase tracking-wide">{product.brand}</span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close quick view"
                className="text-[#475467] dark:text-slate-400 hover:text-[#101828] dark:hover:text-white cursor-pointer p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <h2 id="quick-view-title" className="font-display font-bold text-lg text-[#101828] dark:text-white mt-1 leading-snug">{product.name}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#475467] dark:text-slate-400">
              <span className="inline-flex items-center gap-1 font-semibold text-[#1F2937] dark:text-slate-100">
                <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                {product.rating_avg > 0 ? product.rating_avg.toFixed(1) : lang === 'bn' ? 'নতুন' : 'New'}
              </span>
              {product.review_count > 0 && <span className="tabular-nums">({product.review_count})</span>}
              {soldCount > 0 && (
                <>
                  <span>·</span>
                  <span className="tabular-nums">{ui.soldCount(soldCount)}</span>
                </>
              )}
              <span>·</span>
              <span className={product.stock_qty > 0 ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-red-600 dark:text-red-400 font-medium'}>
                {product.stock_qty > 0 ? `${ui.inStock} (${product.stock_qty})` : ui.outOfStock}
              </span>
            </div>
            <div className="mt-3 flex items-baseline gap-2.5">
              <span className="font-display font-extrabold text-2xl text-[#101828] dark:text-white tabular-nums">{formatBDT(effective)}</span>
              {product.discount_percent > 0 && (
                <span className="text-sm text-[#475467] dark:text-slate-400 line-through tabular-nums">{formatBDT(product.selling_price)}</span>
              )}
            </div>
            <p className="text-xs text-[#475467] dark:text-slate-300 mt-3 line-clamp-3 leading-relaxed">{product.description}</p>
          </div>

          <div className="space-y-3 pt-2 border-t border-[#E4E7EC] dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#1F2937] dark:text-slate-200">{ui.quantity}</span>
              <div className="inline-flex items-center border border-[#E4E7EC] dark:border-slate-700 rounded-lg overflow-hidden bg-[#F7F8FA] dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.max(1, q - 1))}
                  disabled={qty <= 1 || product.stock_qty <= 0}
                  aria-label="Decrease quantity"
                  className="px-2.5 py-1.5 text-[#1F2937] dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="px-3.5 py-1.5 text-xs font-bold text-[#101828] dark:text-slate-100 bg-white dark:bg-slate-900 tabular-nums min-w-[36px] text-center">
                  {qty}
                </span>
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.min(maxStock, q + 1))}
                  disabled={qty >= maxStock || product.stock_qty <= 0}
                  aria-label="Increase quantity"
                  className="px-2.5 py-1.5 text-[#1F2937] dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={product.stock_qty <= 0}
                onClick={() => {
                  onAddToCart(product, qty);
                  onClose();
                }}
                className="min-h-[40px] px-4 rounded-xl bg-[#1746A2] hover:bg-[#2563EB] disabled:opacity-45 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>{ui.addToCart}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenProduct(product.slug);
                }}
                className="min-h-[40px] px-4 rounded-xl border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 hover:border-[#1746A2] hover:text-[#1746A2] dark:hover:text-blue-400 cursor-pointer transition-colors whitespace-nowrap"
              >
                {lang === 'bn' ? 'বিস্তারিত দেখুন' : 'View Details'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CompareView({
  items,
  lang = 'bn',
  onRemove,
  onAddToCart,
  onNavigate,
  onBack,
}: {
  items: Product[];
  lang?: AppLanguage;
  onRemove: (id: number) => void;
  onAddToCart: (p: Product) => void;
  onNavigate: (view: AppView) => void;
  onBack?: () => void;
}) {
  const ui = getUiCopy(lang);
  return (
    <div className="max-w-[1320px] mx-auto px-4 lg:px-6 py-8 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 hover:border-[#1746A2] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{ui.back}</span>
            </button>
          )}
          <h1 className="font-display font-bold text-2xl text-[#0B1F3A] dark:text-white flex items-center gap-2">
            <GitCompareArrows className="w-6 h-6 text-[#1746A2] dark:text-blue-400" />
            <span>
              {lang === 'bn' ? `পণ্য তুলনা (${items.length})` : `Product Comparison (${items.length})`}
            </span>
          </h1>
        </div>
        <a
          href="/catalog"
          onClick={spaLinkHandler(() => onNavigate({ name: 'catalog' }))}
          className="text-xs font-semibold text-[#1746A2] dark:text-blue-400 hover:underline"
        >
          {ui.browseMarketplace}
        </a>
      </div>

      {items.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-12 text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#EFF6FF] dark:bg-slate-800 text-[#1746A2] dark:text-blue-400 flex items-center justify-center">
            <GitCompareArrows className="w-6 h-6" />
          </div>
          <p className="text-sm text-[#475467] dark:text-slate-400">
            {lang === 'bn'
              ? 'যেকোনো পণ্যের কার্ড থেকে তুলনা আইকনে ক্লিক করে সর্বোচ্চ ৪টি পণ্য একসাথে তুলনা করুন।'
              : 'Select up to 4 products using the Compare icon on product cards.'}
          </p>
          <button
            type="button"
            onClick={() => onNavigate({ name: 'catalog' })}
            className="px-5 min-h-[40px] rounded-xl bg-[#1746A2] text-white text-xs font-semibold cursor-pointer"
          >
            {ui.exploreProducts}
          </button>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E4E7EC] dark:border-slate-800">
                <th className="p-4 text-[#475467] dark:text-slate-400 w-40">{ui.specifications}</th>
                {items.map((p) => (
                  <th key={p.id} className="p-4 min-w-[220px] align-top">
                    <div className="flex justify-between items-start gap-2 mb-2">
                      <span className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white line-clamp-2">{p.name}</span>
                      <button
                        type="button"
                        onClick={() => onRemove(p.id)}
                        aria-label={`Remove ${p.name} from comparison`}
                        className="text-[#475467] dark:text-slate-400 hover:text-red-600 p-1 cursor-pointer shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="aspect-[4/3] rounded-lg overflow-hidden bg-[#F5F9FF] dark:bg-slate-800 mb-3">
                      <ProductVisual imageUrl={p.image_url} title={p.name} brand={p.brand} categorySlug={p.category_slug} width={240} height={180} />
                    </div>
                    <button
                      type="button"
                      disabled={p.stock_qty <= 0}
                      onClick={() => onAddToCart(p)}
                      className="w-full min-h-[38px] rounded-lg bg-[#1746A2] hover:bg-[#2563EB] disabled:opacity-45 text-white font-semibold cursor-pointer"
                    >
                      {p.stock_qty <= 0 ? ui.outOfStock : ui.addToCart}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
              <tr>
                <td className="p-4 font-semibold text-[#475467] dark:text-slate-400">{lang === 'bn' ? 'মূল্য (BDT)' : 'Price (BDT)'}</td>
                {items.map((p) => (
                  <td key={p.id} className="p-4 font-bold text-[#1746A2] dark:text-blue-400 tabular-nums">
                    {formatBDT(getEffectivePrice(p.selling_price, p.discount_percent))}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="p-4 font-semibold text-[#475467] dark:text-slate-400">{ui.brand}</td>
                {items.map((p) => (
                  <td key={p.id} className="p-4 text-[#101828] dark:text-slate-200">{p.brand}</td>
                ))}
              </tr>
              <tr>
                <td className="p-4 font-semibold text-[#475467] dark:text-slate-400">{ui.department}</td>
                {items.map((p) => (
                  <td key={p.id} className="p-4 text-[#101828] dark:text-slate-200">{p.category_name}</td>
                ))}
              </tr>
              <tr>
                <td className="p-4 font-semibold text-[#475467] dark:text-slate-400">{ui.sellerStore}</td>
                {items.map((p) => (
                  <td key={p.id} className="p-4 text-[#101828] dark:text-slate-200">{p.store_name}</td>
                ))}
              </tr>
              <tr>
                <td className="p-4 font-semibold text-[#475467] dark:text-slate-400">{lang === 'bn' ? 'স্টক' : 'Stock'}</td>
                {items.map((p) => (
                  <td key={p.id} className="p-4 tabular-nums text-[#101828] dark:text-slate-200">
                    {p.stock_qty > 0 ? `${p.stock_qty}` : ui.outOfStock}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
