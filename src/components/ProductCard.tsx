import React, { useState } from 'react';
import { BadgeCheck, Check, Eye, GitCompareArrows, Heart, ShoppingCart, Star, Store } from 'lucide-react';
import type { Product } from '../types.ts';
import { formatBDT, getEffectivePrice, spaLinkHandler } from '../lib/api.ts';
import { type AppLanguage, getUiCopy } from '../lib/i18n.ts';
import { ProductVisual } from './ProductVisual.tsx';

interface ProductCardProps {
  product: Product;
  lang?: AppLanguage;
  isWished: boolean;
  isCompared: boolean;
  onOpenProduct: (slug: string) => void;
  onOpenBrand?: (brand: string) => void;
  onOpenStore?: (slug: string) => void;
  onQuickView: (product: Product) => void;
  onAddToCart: (product: Product) => void;
  onToggleWishlist: (productId: number) => void;
  onToggleCompare: (product: Product) => void;
}

export const ProductCard = React.memo(function ProductCard({
  product,
  lang = 'en',
  isWished,
  isCompared,
  onOpenProduct,
  onOpenBrand,
  onOpenStore,
  onQuickView,
  onAddToCart,
  onToggleWishlist,
  onToggleCompare,
}: ProductCardProps) {
  const ui = getUiCopy(lang);
  const [justAdded, setJustAdded] = useState(false);

  const effectivePrice = getEffectivePrice(product.selling_price, product.discount_percent);
  const outOfStock = product.stock_qty <= 0;
  const hasRealRating = product.review_count > 0 && product.rating_avg > 0;
  const ratingDisplay = hasRealRating ? product.rating_avg.toFixed(1) : '';
  const reviewDisplay =
    product.review_count >= 1000
      ? `${(product.review_count / 1000).toFixed(1)}k`
      : String(product.review_count);
  const productHref = `/product/${encodeURIComponent(product.slug)}`;
  const brandHref = product.brand ? `/brand/${encodeURIComponent(product.brand)}` : '';
  const isRealBrand = Boolean(product.brand && product.brand.trim().toLowerCase() !== 'generic');

  const handleAdd = () => {
    if (outOfStock) return;
    onAddToCart(product);
    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 1200);
  };

  return (
    <article className="group bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-3 flex flex-col justify-between gap-3 hover:border-[#0755E9]/40 dark:hover:border-blue-500/40 hover:-translate-y-0.5 hover:shadow-[0_12px_28px_-14px_rgba(7,27,66,0.18)] transition-[transform,border-color,box-shadow] duration-200 h-full">
      {/* Clean Studio Product Visual Stage */}
      <div className="relative aspect-[4/3] bg-[#F7F9FD] dark:bg-slate-800/80 rounded-xl overflow-hidden p-2.5">
        <a
          href={productHref}
          onClick={spaLinkHandler(() => onOpenProduct(product.slug))}
          className="w-full h-full block rounded-lg overflow-hidden bg-white dark:bg-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0755E9]"
          aria-label={product.name}
        >
          <ProductVisual
            imageUrl={product.image_url}
            title={product.name}
            brand={product.brand}
            categorySlug={product.category_slug}
            fit="contain"
            width={400}
            height={300}
            sizes="(max-width: 640px) 46vw, (max-width: 1280px) 30vw, 240px"
            className="w-full h-full group-hover:scale-[1.04] transition-transform duration-200"
            iconSize="w-9 h-9"
          />
        </a>

        {/* Top-Left Discount / Stock Status */}
        {outOfStock ? (
          <span className="absolute top-2.5 left-2.5 bg-[#071B42] text-white text-[11px] font-semibold px-2 py-0.5 rounded-md">
            {ui.outOfStock}
          </span>
        ) : product.discount_percent > 0 ? (
          <span className="absolute top-2.5 left-2.5 bg-[#0755E9] text-white text-[11px] font-bold px-2 py-0.5 rounded-md tabular-nums shadow-xs">
            -{product.discount_percent}%
          </span>
        ) : null}

        {/* Top-Right Wishlist & Hover Quick Actions */}
        <div className="absolute top-2.5 right-2.5 flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => onToggleWishlist(product.id)}
            aria-label={isWished ? ui.savedInWishlist : ui.saveToWishlist}
            className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors shadow-xs cursor-pointer ${
              isWished
                ? 'bg-rose-500 border-rose-500 text-white'
                : 'bg-white/95 dark:bg-slate-900/95 border-slate-200 dark:border-slate-700 text-[#0755E9] dark:text-blue-400 hover:bg-[#EAF2FF] hover:text-rose-500'
            }`}
          >
            <Heart className="w-4 h-4" fill={isWished ? 'currentColor' : 'none'} />
          </button>

          <button
            type="button"
            onClick={() => onQuickView(product)}
            aria-label={`${ui.quickView}: ${product.name}`}
            className="w-8 h-8 rounded-full bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 text-[#64748B] dark:text-slate-200 hover:text-[#0755E9] flex items-center justify-center transition-opacity opacity-95 lg:opacity-0 lg:group-hover:opacity-100 lg:focus:opacity-100 shadow-xs cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onToggleCompare(product)}
            aria-label={isCompared ? `${ui.addedToCompare}: ${product.name}` : `${ui.compareProduct}: ${product.name}`}
            className={`w-8 h-8 rounded-full border flex items-center justify-center transition-opacity opacity-95 lg:opacity-0 lg:group-hover:opacity-100 lg:focus:opacity-100 shadow-xs cursor-pointer ${
              isCompared
                ? 'bg-[#071B42] border-[#071B42] text-white'
                : 'bg-white/95 dark:bg-slate-900/95 border-slate-200 dark:border-slate-700 text-[#64748B] dark:text-slate-200 hover:text-[#0755E9]'
            }`}
          >
            <GitCompareArrows className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Product Title, Price & Add-to-Cart */}
      <div className="flex flex-col flex-1 justify-between gap-2 px-0.5">
        <div className="space-y-1">
          {product.brand && (
            isRealBrand ? (
              <a
                href={brandHref}
                onClick={onOpenBrand ? spaLinkHandler(() => onOpenBrand(product.brand)) : undefined}
                className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 hover:text-[#0755E9] dark:hover:text-blue-400 truncate block transition-colors"
              >
                {product.brand}
              </a>
            ) : (
              <p className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 truncate">
                {product.brand}
              </p>
            )
          )}
          <a
            href={productHref}
            onClick={spaLinkHandler(() => onOpenProduct(product.slug))}
            className="block text-left w-full font-display font-semibold text-[13px] sm:text-sm leading-snug text-[#17233C] dark:text-slate-100 hover:text-[#0755E9] dark:hover:text-blue-400 line-clamp-2 min-h-[2.45rem] transition-colors"
          >
            {product.name}
          </a>
          {product.store_name && (
            <div className="flex items-center gap-1 min-w-0 text-[11px] text-[#64748B] dark:text-slate-400">
              <Store className="w-3 h-3 shrink-0 text-[#0755E9]/70 dark:text-blue-400/80" aria-hidden="true" />
              {product.store_slug && onOpenStore ? (
                <a
                  href={`/store/${encodeURIComponent(product.store_slug)}`}
                  onClick={spaLinkHandler(() => onOpenStore(product.store_slug!))}
                  className="truncate hover:text-[#0755E9] dark:hover:text-blue-400 transition-colors"
                >
                  {product.store_name}
                </a>
              ) : (
                <span className="truncate">{product.store_name}</span>
              )}
              {Number(product.store_verified) === 1 && (
                <BadgeCheck className="w-3.5 h-3.5 shrink-0 text-[#0755E9] dark:text-blue-400" aria-label={lang === 'bn' ? 'যাচাইকৃত সেলার' : 'Verified seller'} />
              )}
            </div>
          )}
        </div>

        <div className="flex items-end justify-between gap-2 pt-1">
          <div className="min-w-0 space-y-1">
            <div className="flex items-baseline gap-1.5 flex-wrap">
              <span className="font-display font-extrabold text-[15px] sm:text-base text-[#17233C] dark:text-white tabular-nums leading-none">
                {formatBDT(effectivePrice)}
              </span>
              {product.discount_percent > 0 && (
                <span className="text-[11px] text-[#64748B] dark:text-slate-500 line-through tabular-nums">
                  {formatBDT(product.selling_price)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-[#64748B] dark:text-slate-400">
              {hasRealRating && (
                <span className="inline-flex items-center gap-0.5 shrink-0">
                  <Star className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" aria-hidden="true" />
                  <span className="font-semibold text-[#17233C] dark:text-slate-200 tabular-nums">{ratingDisplay}</span>
                  <span className="tabular-nums">({reviewDisplay})</span>
                </span>
              )}
              {outOfStock ? (
                <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                  {ui.outOfStock}
                </span>
              ) : product.stock_qty <= 5 ? (
                <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                  {lang === 'bn' ? `মাত্র ${product.stock_qty}টি বাকি` : `Only ${product.stock_qty} left`}
                </span>
              ) : (
                <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                  {ui.inStock}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={outOfStock}
            onClick={handleAdd}
            aria-label={outOfStock ? ui.outOfStock : justAdded ? ui.addedToCart : `${ui.addToCart}: ${product.name}`}
            title={outOfStock ? ui.outOfStock : justAdded ? ui.addedToCart : ui.addToCart}
            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              justAdded
                ? 'bg-emerald-600 text-white'
                : 'bg-[#0755E9] hover:bg-[#0645C4] disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 text-white shadow-xs'
            }`}
          >
            {justAdded ? <Check className="w-4 h-4" aria-hidden="true" /> : <ShoppingCart className="w-4 h-4" aria-hidden="true" />}
          </button>
        </div>
      </div>
    </article>
  );
});
