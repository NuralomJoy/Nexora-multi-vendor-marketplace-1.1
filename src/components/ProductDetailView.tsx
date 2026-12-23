import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Heart,
  Maximize2,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Star,
  Store as StoreIcon,
  Truck,
  X,
  ZoomIn,
} from 'lucide-react';
import type { AppView, DeliveryZone, Product, Review, SiteSettings, User } from '../types.ts';
import { apiFetch, formatBDT, getEffectivePrice, spaLinkHandler } from '../lib/api.ts';
import { type AppLanguage, getUiCopy } from '../lib/i18n.ts';
import { realtimeClient } from '../lib/realtime.ts';
import { ProductVisual } from './ProductVisual.tsx';
import { ProductCard } from './ProductCard.tsx';

interface ProductDetailViewProps {
  slug: string;
  user: User | null;
  deliveryZones: DeliveryZone[];
  recentlyViewed: Product[];
  wishlistIds: Set<number>;
  compareIds: Set<number>;
  settings?: SiteSettings;
  lang?: AppLanguage;
  onNavigate: (view: AppView) => void;
  onBack?: () => void;
  onViewedProduct: (product: Product) => void;
  onQuickView: (product: Product) => void;
  onAddToCart: (product: Product, quantity: number, variantLabel: string) => void;
  onBuyNow: (product: Product, quantity: number, variantLabel: string) => void;
  onToggleWishlist: (productId: number) => void;
  onToggleCompare: (product: Product) => void;
  onOpenAuthModal: (mode: 'login') => void;
}

export function ProductDetailView({
  slug,
  user,
  deliveryZones,
  recentlyViewed,
  wishlistIds,
  compareIds,
  settings,
  lang = 'bn',
  onNavigate,
  onBack,
  onViewedProduct,
  onQuickView,
  onAddToCart,
  onBuyNow,
  onToggleWishlist,
  onToggleCompare,
  onOpenAuthModal,
}: ProductDetailViewProps) {
  const ui = getUiCopy(lang);
  const [product, setProduct] = useState<Product | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [related, setRelated] = useState<Product[]>([]);
  const [frequentlyBought, setFrequentlyBought] = useState<Product[]>([]);
  const [recommended, setRecommended] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [activeImgIdx, setActiveImgIdx] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [zoomOrigin, setZoomOrigin] = useState<{ x: number; y: number }>({ x: 50, y: 50 });
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxZoomed, setLightboxZoomed] = useState(false);
  const [selectedVariant, setSelectedVariant] = useState('Standard');
  const [quantity, setQuantity] = useState(1);
  const [selectedDivision, setSelectedDivision] = useState(user?.division || 'Dhaka');
  const [activeTab, setActiveTab] = useState<'description' | 'specs' | 'reviews' | 'delivery'>('description');
  const [justAdded, setJustAdded] = useState(false);

  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewMsg, setReviewMsg] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  const currentProductRef = useRef<Product | null>(null);
  currentProductRef.current = product;

  const loadProduct = async (silent = false, signal?: AbortSignal) => {
    if (!silent) {
      setLoading(true);
      setLoadError('');
    }
    try {
      const res = await apiFetch<{
        product: Product;
        reviews: Review[];
        related: Product[];
        frequentlyBought: Product[];
      }>(`/products/${encodeURIComponent(slug)}`, {
        cacheMode: silent ? 'no-store' : 'default',
        signal,
      });
      if (signal?.aborted) return;
      setProduct(res.product);
      setReviews(res.reviews);
      setRelated(res.related);
      setFrequentlyBought(res.frequentlyBought);
      onViewedProduct(res.product);

      if (!silent) {
        const vars = safeParseJson<string[]>(res.product.variants_json, ['Standard']);
        setSelectedVariant(vars[0] || 'Standard');
        setActiveImgIdx(0);
        setQuantity(1);
      }
    } catch (err) {
      if (!signal?.aborted) {
        setProduct(null);
        setLoadError(err instanceof Error ? err.message : '');
      }
    } finally {
      if (!silent && !signal?.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    void loadProduct(false, controller.signal);
    apiFetch<{ items: Product[] }>(`/recommendations?viewedSlugs=${encodeURIComponent(slug)}&limit=6`, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted && Array.isArray(res.items)) {
          setRecommended(res.items);
        }
      })
      .catch(() => {});
    window.scrollTo({ top: 0, behavior: 'smooth' });

    const unsubscribe = realtimeClient.subscribe((msg) => {
      const current = currentProductRef.current;
      if (msg.type === 'product:updated') {
        const updated = msg.payload?.product as Product | undefined;
        if (updated && (updated.slug === slug || (current && updated.id === current.id))) {
          if (updated.status !== 'approved' && updated.status !== 'published') {
            setProduct(null);
          } else {
            setProduct(updated);
            loadProduct(true).catch(() => {});
          }
        } else {
          loadProduct(true).catch(() => {});
        }
      } else if (msg.type === 'product:deleted') {
        const deletedId = Number(msg.payload?.id);
        if (current && deletedId === current.id) {
          setProduct(null);
        }
      } else if (msg.type === 'reconnected') {
        loadProduct(true).catch(() => {});
      }
    });

    return () => {
      controller.abort();
      unsubscribe();
    };
  }, [slug]);

  useEffect(() => {
    if (!lightboxOpen || !product) return;
    const parsed = safeParseJson<string[]>(product.gallery_json, []).map((u) => String(u || '').trim()).filter(Boolean);
    const total = Math.max(1, parsed.length || (product.image_url ? 1 : 0));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false);
      } else if (e.key === 'ArrowLeft' && total > 1) {
        setLightboxZoomed(false);
        setActiveImgIdx((i) => (i - 1 + total) % total);
      } else if (e.key === 'ArrowRight' && total > 1) {
        setLightboxZoomed(false);
        setActiveImgIdx((i) => (i + 1) % total);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen, product]);

  if (loading) {
    return (
      <div className="max-w-[1320px] mx-auto px-4 lg:px-6 py-8 space-y-6">
        <div className="h-5 w-48 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-6 space-y-3">
            <div className="aspect-[4/3] bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl animate-pulse" />
            <div className="flex gap-2.5">
              {[0, 1, 2].map((i) => (
                <div key={i} className="w-20 h-16 rounded-xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 animate-pulse" />
              ))}
            </div>
          </div>
          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-6 space-y-4">
            <div className="h-4 w-28 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
            <div className="h-7 w-3/4 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
            <div className="h-20 w-full bg-slate-100 dark:bg-slate-800 rounded-xl animate-pulse" />
            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="h-12 bg-slate-200 dark:bg-slate-800 rounded-xl animate-pulse" />
              <div className="h-12 bg-slate-200 dark:bg-slate-800 rounded-xl animate-pulse" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="max-w-[1320px] mx-auto px-4 py-16">
        <div className="max-w-md mx-auto bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-8 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#EFF6FF] dark:bg-slate-800 text-[#1746A2] dark:text-blue-400 flex items-center justify-center">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h1 className="font-display font-bold text-xl text-[#0B1F3A] dark:text-white">
            {lang === 'bn' ? 'পণ্যটি পাওয়া যায়নি' : 'Product Not Found'}
          </h1>
          <p className="text-xs text-[#475467] dark:text-slate-400">
            {loadError || (lang === 'bn' ? 'এই পণ্যটি বর্তমানে অনুপলব্ধ অথবা সরিয়ে ফেলা হয়েছে।' : 'This listing is currently unavailable or has been removed.')}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => void loadProduct(false)}
              className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}</span>
            </button>
            <a
              href="/catalog"
              onClick={spaLinkHandler(() => onNavigate({ name: 'catalog' }))}
              className="px-5 min-h-[40px] rounded-xl bg-[#1746A2] hover:bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center"
            >
              {ui.browseMarketplace}
            </a>
          </div>
        </div>
      </div>
    );
  }

  const parsedGallery = safeParseJson<string[]>(product.gallery_json, []).map((u) => String(u || '').trim()).filter(Boolean);
  const gallery =
    parsedGallery.length > 0
      ? product.image_url && !parsedGallery.includes(product.image_url)
        ? [product.image_url, ...parsedGallery]
        : parsedGallery
      : [product.image_url || ''];
  const safeImgIdx = Math.min(activeImgIdx, Math.max(0, gallery.length - 1));
  const currentGalleryImage = gallery[safeImgIdx] || product.image_url || '';
  const variants = safeParseJson<string[]>(product.variants_json, ['Standard']);
  const specs = safeParseJson<Record<string, string>>(product.specifications_json, {});
  const effectivePrice = getEffectivePrice(product.selling_price, product.discount_percent);
  const deliveryZone = deliveryZones.find((z) => z.division === selectedDivision) || deliveryZones[0];
  const isWished = wishlistIds.has(product.id);
  const isCompared = compareIds.has(product.id);

  const handleAdd = () => {
    onAddToCart(product, quantity, selectedVariant);
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 1200);
  };

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuthModal('login');
      return;
    }
    setSubmittingReview(true);
    setReviewMsg('');
    try {
      await apiFetch(`/products/${product.id}/reviews`, {
        method: 'POST',
        body: JSON.stringify({ rating: reviewRating, comment: reviewComment }),
      });
      setReviewComment('');
      setReviewMsg(lang === 'bn' ? 'ধন্যবাদ! আপনার রিভিউ প্রকাশিত হয়েছে।' : 'Thank you! Your review has been published.');
      await loadProduct();
    } catch (err) {
      setReviewMsg(err instanceof Error ? err.message : lang === 'bn' ? 'রিভিউ পাঠানো যায়নি।' : 'Unable to submit review.');
    } finally {
      setSubmittingReview(false);
    }
  };

  return (
    <div className="max-w-[1320px] mx-auto px-4 lg:px-6 py-6 pb-32 md:pb-12">
      {/* Back Button + Breadcrumbs */}
      <div className="flex flex-wrap items-center gap-3 mb-5">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 hover:border-[#1746A2] hover:text-[#1746A2] cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{ui.back}</span>
          </button>
        )}
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-[#667085] dark:text-slate-400 flex-wrap">
          <a href="/" onClick={spaLinkHandler(() => onNavigate({ name: 'home' }))} className="hover:text-[#1746A2] dark:hover:text-blue-400">
            {ui.home}
          </a>
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          <a
            href={product.category_slug ? `/category/${encodeURIComponent(product.category_slug)}` : '/catalog'}
            onClick={spaLinkHandler(() => onNavigate({ name: 'catalog', category: product.category_slug }))}
            className="hover:text-[#1746A2] dark:hover:text-blue-400"
          >
            {product.category_name || 'Catalog'}
          </a>
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          <span className="font-medium text-[#101828] dark:text-slate-100 truncate max-w-[220px] sm:max-w-xs">{product.name}</span>
        </nav>
      </div>

      {/* Main Split Module */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-8 items-start">
        {/* Left: Interactive Gallery, Pointer Zoom & Lightbox */}
        <div className="lg:col-span-6 space-y-3 lg:sticky lg:top-32">
          <div
            className="relative bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl overflow-hidden aspect-[4/3] group select-none"
            onMouseMove={(e) => {
              if (!zoomed) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
              const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
              setZoomOrigin({ x, y });
            }}
          >
            <div
              role="button"
              tabIndex={0}
              aria-label={zoomed ? 'Reset product image zoom' : 'Zoom product image'}
              className={`w-full h-full transition-transform duration-200 ${zoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'}`}
              style={{
                transform: zoomed ? 'scale(2)' : 'scale(1)',
                transformOrigin: `${zoomOrigin.x}% ${zoomOrigin.y}%`,
              }}
              onClick={() => setZoomed((z) => !z)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setZoomed((z) => !z);
                }
              }}
            >
              <ProductVisual
                imageUrl={currentGalleryImage}
                title={product.name}
                brand={product.brand}
                categorySlug={product.category_slug}
                priority
                width={640}
                height={480}
                sizes="(max-width: 1024px) 94vw, 600px"
                className="w-full h-full"
                iconSize="w-16 h-16"
                fit="contain"
              />
            </div>

            {gallery.length > 1 && (
              <span className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-[#0B1F3A]/80 text-white text-[11px] font-semibold tabular-nums">
                {safeImgIdx + 1} / {gallery.length}
              </span>
            )}

            <div className="absolute bottom-3 right-3 flex items-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setZoomed((z) => !z);
                }}
                aria-label="Toggle image zoom"
                className="px-3 min-h-[38px] rounded-lg bg-white/95 dark:bg-slate-900/95 border border-[#E4E7EC] dark:border-slate-700 text-xs font-medium text-[#101828] dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <ZoomIn className="w-4 h-4" />
                <span>{zoomed ? (lang === 'bn' ? 'রিসেট' : 'Reset') : lang === 'bn' ? 'জুম' : 'Zoom'}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxZoomed(false);
                  setLightboxOpen(true);
                }}
                aria-label="Open fullscreen gallery"
                className="min-w-[38px] min-h-[38px] rounded-lg bg-white/95 dark:bg-slate-900/95 border border-[#E4E7EC] dark:border-slate-700 text-[#101828] dark:text-slate-100 inline-flex items-center justify-center cursor-pointer shadow-xs"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>

            {gallery.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setZoomed(false);
                    setActiveImgIdx((i) => (i - 1 + gallery.length) % gallery.length);
                  }}
                  aria-label="Previous image"
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/95 dark:bg-slate-900/95 border border-[#E4E7EC] dark:border-slate-700 text-[#101828] dark:text-slate-100 flex items-center justify-center cursor-pointer shadow-xs"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setZoomed(false);
                    setActiveImgIdx((i) => (i + 1) % gallery.length);
                  }}
                  aria-label="Next image"
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/95 dark:bg-slate-900/95 border border-[#E4E7EC] dark:border-slate-700 text-[#101828] dark:text-slate-100 flex items-center justify-center cursor-pointer shadow-xs"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}
          </div>

          {gallery.length > 1 && (
            <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
              {gallery.map((img, idx) => (
                <button
                  key={`${img}-${idx}`}
                  type="button"
                  onClick={() => {
                    setZoomed(false);
                    setActiveImgIdx(idx);
                  }}
                  className={`w-20 h-16 rounded-xl overflow-hidden border-2 shrink-0 cursor-pointer bg-white dark:bg-slate-900 transition-colors ${
                    safeImgIdx === idx ? 'border-[#1746A2] dark:border-blue-500' : 'border-[#E4E7EC] dark:border-slate-700'
                  }`}
                >
                  <ProductVisual
                    imageUrl={img}
                    title={`${product.name} view ${idx + 1}`}
                    brand={product.brand}
                    categorySlug={product.category_slug}
                    width={80}
                    height={64}
                    className="w-full h-full"
                    iconSize="w-6 h-6"
                  />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Fullscreen Product Gallery Lightbox */}
        {lightboxOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Product fullscreen image gallery"
            className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex flex-col justify-between p-4 sm:p-6 animate-nx-fade-in"
            onClick={() => setLightboxOpen(false)}
          >
            <div className="flex items-center justify-between text-white max-w-5xl w-full mx-auto" onClick={(e) => e.stopPropagation()}>
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{product.name}</p>
                <p className="text-xs text-white/70 tabular-nums">
                  {safeImgIdx + 1} / {gallery.length}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setLightboxZoomed((z) => !z)}
                  className="px-3 min-h-[36px] rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                  <span>{lightboxZoomed ? '100%' : 'Zoom 1.6x'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxOpen(false)}
                  aria-label="Close gallery lightbox"
                  className="w-9 h-9 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div
              className="relative flex-1 flex items-center justify-center max-w-5xl w-full mx-auto my-4 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div
                role="button"
                tabIndex={0}
                aria-label={lightboxZoomed ? 'Reset fullscreen zoom' : 'Zoom fullscreen image'}
                className={`max-h-[72vh] w-full h-full flex items-center justify-center transition-transform duration-200 ${
                  lightboxZoomed ? 'scale-150 cursor-zoom-out' : 'scale-100 cursor-zoom-in'
                }`}
                onClick={() => setLightboxZoomed((z) => !z)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setLightboxZoomed((z) => !z);
                  }
                }}
              >
                <ProductVisual
                  imageUrl={currentGalleryImage}
                  title={product.name}
                  brand={product.brand}
                  categorySlug={product.category_slug}
                  className="max-h-[70vh] max-w-full rounded-xl"
                  iconSize="w-20 h-20"
                  fit="contain"
                />
              </div>

              {gallery.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setLightboxZoomed(false);
                      setActiveImgIdx((i) => (i - 1 + gallery.length) % gallery.length);
                    }}
                    aria-label="Previous fullscreen image"
                    className="absolute left-2 sm:left-4 w-10 h-10 rounded-full bg-white/90 text-[#101828] flex items-center justify-center cursor-pointer shadow-md"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLightboxZoomed(false);
                      setActiveImgIdx((i) => (i + 1) % gallery.length);
                    }}
                    aria-label="Next fullscreen image"
                    className="absolute right-2 sm:right-4 w-10 h-10 rounded-full bg-white/90 text-[#101828] flex items-center justify-center cursor-pointer shadow-md"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>

            {gallery.length > 1 && (
              <div
                className="flex items-center justify-center gap-2 overflow-x-auto max-w-5xl w-full mx-auto pb-1"
                onClick={(e) => e.stopPropagation()}
              >
                {gallery.map((img, idx) => (
                  <button
                    key={`${img}-lb-${idx}`}
                    type="button"
                    onClick={() => {
                      setLightboxZoomed(false);
                      setActiveImgIdx(idx);
                    }}
                    className={`w-16 h-14 rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer bg-white ${
                      safeImgIdx === idx ? 'border-[#3B82F6]' : 'border-white/30'
                    }`}
                  >
                    <ProductVisual
                      imageUrl={img}
                      title={`${product.name} thumbnail ${idx + 1}`}
                      brand={product.brand}
                      categorySlug={product.category_slug}
                      className="w-full h-full"
                      iconSize="w-5 h-5"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Right: Contiguous Purchase Module */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 sm:p-6 md:p-7 space-y-5">
          <div>
            <div className="flex items-center justify-between gap-2 text-xs text-[#667085] dark:text-slate-400 mb-1.5">
              {product.brand && product.brand.trim().toLowerCase() !== 'generic' ? (
                <a
                  href={`/brand/${encodeURIComponent(product.brand)}`}
                  onClick={spaLinkHandler(() => onNavigate({ name: 'catalog', brand: product.brand }))}
                  className="font-semibold text-[#1746A2] dark:text-blue-400 uppercase tracking-wide hover:underline"
                >
                  {product.brand}
                </a>
              ) : (
                <span className="font-semibold text-[#1746A2] dark:text-blue-400 uppercase tracking-wide">{product.brand}</span>
              )}
              <span>{product.subcategory || product.category_name}</span>
            </div>

            <h1 className="font-display font-bold text-2xl md:text-[28px] leading-tight text-[#0B1F3A] dark:text-white text-balance">
              {product.name}
            </h1>

            <div className="mt-2.5 flex flex-wrap items-center gap-2.5 text-xs text-[#667085] dark:text-slate-400">
              <div className="flex items-center gap-1">
                <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
                <span className="font-semibold text-[#101828] dark:text-slate-100 tabular-nums">
                  {product.rating_avg > 0 ? product.rating_avg.toFixed(1) : lang === 'bn' ? 'নতুন' : 'New'}
                </span>
                <span className="tabular-nums">
                  ({product.review_count} {lang === 'bn' ? 'রিভিউ' : 'reviews'})
                </span>
              </div>
              <span aria-hidden="true">·</span>
              <span className={product.stock_qty > 0 ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-red-600 dark:text-red-400 font-semibold'}>
                {product.stock_qty > 0
                  ? `${ui.inStock} (${product.stock_qty})`
                  : ui.outOfStock}
              </span>
              {Number(product.sold_count || 0) > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{ui.soldCount(Number(product.sold_count || 0))}</span>
                </>
              )}
              {product.verification_status === 'verified_reference' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#1746A2] dark:text-blue-400 font-medium">
                    {lang === 'bn' ? 'ভেরিফায়েড পণ্য' : 'Verified Listing'}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Pricing Block */}
          <div className="p-4 rounded-xl bg-[#F5F9FF] dark:bg-slate-800/80 border border-[#E4E7EC] dark:border-slate-700">
            <div className="flex flex-wrap items-baseline gap-3">
              <span className="font-display font-extrabold text-3xl text-[#1746A2] dark:text-blue-400 tabular-nums">
                {formatBDT(effectivePrice)}
              </span>
              {product.discount_percent > 0 && (
                <>
                  <span className="text-sm text-[#475467] dark:text-slate-400 line-through tabular-nums">
                    {formatBDT(product.selling_price)}
                  </span>
                  <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                    -{product.discount_percent}%
                  </span>
                </>
              )}
            </div>
            <p className="text-xs text-[#475467] dark:text-slate-300 mt-1">
              {lang === 'bn'
                ? 'স্বচ্ছ BDT মূল্য · চেকআউটে কোনো গোপন চার্জ নেই'
                : 'Transparent BDT pricing · No hidden checkout surcharges'}
            </p>
          </div>

          {/* Variants */}
          {variants.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-[#101828] dark:text-slate-100 mb-2">
                {ui.selectOption}: <span className="text-[#1746A2] dark:text-blue-400">{selectedVariant}</span>
              </p>
              <div className="flex flex-wrap gap-2">
                {variants.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setSelectedVariant(v)}
                    className={`px-3.5 min-h-[38px] rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      selectedVariant === v
                        ? 'bg-[#EFF6FF] dark:bg-slate-800 border-[#1746A2] dark:border-blue-500 text-[#1746A2] dark:text-blue-400 font-semibold'
                        : 'bg-white dark:bg-slate-900 border-[#E4E7EC] dark:border-slate-700 text-[#101828] dark:text-slate-200 hover:border-[#1746A2]'
                    }`}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Quantity + Action Buttons */}
          <div className="space-y-3 pt-1">
            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold text-[#101828] dark:text-slate-100">{ui.quantity}</span>
              <div className="inline-flex items-center border border-[#E4E7EC] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  aria-label="Decrease quantity"
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center text-[#101828] dark:text-slate-200 hover:text-[#1746A2] cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="px-3.5 text-sm font-semibold tabular-nums text-[#101828] dark:text-slate-100">{quantity}</span>
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.min(Math.max(1, product.stock_qty), q + 1))}
                  aria-label="Increase quantity"
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center text-[#101828] dark:text-slate-200 hover:text-[#1746A2] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={product.stock_qty <= 0}
                onClick={handleAdd}
                className={`min-h-[46px] px-5 rounded-xl text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-45 ${
                  justAdded ? 'bg-emerald-600' : 'bg-[#1746A2] hover:bg-[#2563EB]'
                }`}
              >
                {justAdded ? <Check className="w-4 h-4" /> : <ShoppingBag className="w-4 h-4" />}
                <span>{justAdded ? ui.addedToCart : product.stock_qty <= 0 ? ui.outOfStock : ui.addToCart}</span>
              </button>
              <button
                type="button"
                disabled={product.stock_qty <= 0}
                onClick={() => onBuyNow(product, quantity, selectedVariant)}
                className="min-h-[46px] px-5 rounded-xl bg-[#0B1F3A] dark:bg-slate-700 hover:bg-[#1746A2] dark:hover:bg-blue-600 disabled:opacity-45 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {ui.buyNow}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onToggleWishlist(product.id)}
                className={`inline-flex items-center gap-1.5 min-h-[36px] text-xs font-medium cursor-pointer ${
                  isWished ? 'text-[#1746A2] dark:text-blue-400' : 'text-[#667085] dark:text-slate-400 hover:text-[#1746A2]'
                }`}
              >
                <Heart className="w-4 h-4" fill={isWished ? 'currentColor' : 'none'} />
                <span>{isWished ? ui.savedInWishlist : ui.saveToWishlist}</span>
              </button>
              <span className="text-[#E4E7EC] dark:text-slate-700">|</span>
              <button
                type="button"
                onClick={() => onToggleCompare(product)}
                className={`min-h-[36px] text-xs font-medium cursor-pointer ${
                  isCompared ? 'text-[#1746A2] dark:text-blue-400' : 'text-[#667085] dark:text-slate-400 hover:text-[#1746A2]'
                }`}
              >
                {isCompared ? ui.addedToCompare : ui.compareProduct}
              </button>
            </div>
          </div>

          {/* Delivery Estimator */}
          <div className="pt-4 border-t border-[#E4E7EC] dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#101828] dark:text-slate-100">
                <Truck className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
                <span>{ui.deliveryEstimate}</span>
              </div>
              <select
                aria-label="Select delivery division"
                value={selectedDivision}
                onChange={(e) => setSelectedDivision(e.target.value)}
                className="px-2.5 min-h-[36px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs bg-[#F8FAFC] dark:bg-slate-800 text-[#101828] dark:text-slate-100"
              >
                {deliveryZones.map((z) => (
                  <option key={z.id} value={z.division}>
                    {z.division}
                  </option>
                ))}
              </select>
            </div>
            {deliveryZone && (() => {
              const promoMin = settings?.free_shipping_promo_enabled ? Number(settings.free_shipping_promo_min || 0) : 0;
              const effectiveThreshold =
                settings?.free_shipping_promo_enabled && promoMin > 0
                  ? Math.min(deliveryZone.free_threshold, promoMin)
                  : deliveryZone.free_threshold;
              return (
                <div className="text-xs text-[#667085] dark:text-slate-400 flex items-center justify-between">
                  <span>
                    {lang === 'bn' ? `স্ট্যান্ডার্ড ডেলিভারি (${deliveryZone.estimated_days})` : `Standard Delivery (${deliveryZone.estimated_days})`}
                  </span>
                  <span className="font-semibold text-[#101828] dark:text-slate-100 tabular-nums">
                    {effectivePrice * quantity >= effectiveThreshold
                      ? ui.free
                      : formatBDT(deliveryZone.standard_charge)}
                  </span>
                </div>
              );
            })()}
            <div className="flex items-center gap-2 text-xs text-[#667085] dark:text-slate-400">
              <ShieldCheck className="w-4 h-4 text-[#1746A2] dark:text-blue-400 shrink-0" />
              <span>
                {lang === 'bn'
                  ? 'ক্যাশ অন ডেলিভারি ও যাচাইকৃত মোবাইল ব্যাংকিং সমর্থিত'
                  : 'Cash on Delivery & verified local mobile banking supported'}
              </span>
            </div>
          </div>

          {/* Seller Card */}
          <div className="pt-4 border-t border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#EFF6FF] dark:bg-slate-800 text-[#1746A2] dark:text-blue-400 flex items-center justify-center shrink-0">
                <StoreIcon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-display font-semibold text-sm text-[#101828] dark:text-slate-100 truncate">
                    {product.store_name}
                  </span>
                  {product.store_verified === 1 && <BadgeCheck className="w-4 h-4 text-[#1746A2] dark:text-blue-400 shrink-0" />}
                </div>
                <p className="text-xs text-[#667085] dark:text-slate-400 truncate">
                  {product.store_division || 'Bangladesh'}
                  {Number(product.store_rating || 0) > 0 ? ` · ${Number(product.store_rating).toFixed(1)}★` : ''}
                </p>
              </div>
            </div>
            {product.store_slug ? (
              <a
                href={`/store/${encodeURIComponent(product.store_slug)}`}
                onClick={spaLinkHandler(() => onNavigate({ name: 'store', slug: product.store_slug! }))}
                className="px-3.5 min-h-[38px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 hover:border-[#1746A2] text-xs font-semibold text-[#1746A2] dark:text-blue-400 whitespace-nowrap inline-flex items-center"
              >
                {ui.visitStore}
              </a>
            ) : null}
          </div>
        </div>
      </div>

      {/* Tabs: Description, Specifications, Reviews, Delivery */}
      <section className="defer-section mt-10 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-hidden">
        <div role="tablist" aria-label="Product information tabs" className="flex items-center gap-1 border-b border-[#E4E7EC] dark:border-slate-800 px-4 pt-3 overflow-x-auto">
          {[
            { id: 'description', label: ui.description },
            { id: 'specs', label: ui.specifications },
            { id: 'reviews', label: ui.reviewsTab(reviews.length) },
            { id: 'delivery', label: ui.deliveryAndReturns },
          ].map((t) => (
            <button
              key={t.id}
              id={`tab-${t.id}`}
              role="tab"
              type="button"
              aria-selected={activeTab === t.id}
              aria-controls={`tabpanel-${t.id}`}
              onClick={() => setActiveTab(t.id as typeof activeTab)}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === t.id
                  ? 'border-[#1746A2] text-[#1746A2] dark:text-blue-400'
                  : 'border-transparent text-[#475467] dark:text-slate-400 hover:text-[#101828] dark:hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div id={`tabpanel-${activeTab}`} role="tabpanel" aria-labelledby={`tab-${activeTab}`} className="p-6 md:p-8">
          {activeTab === 'description' && (
            <div className="max-w-3xl space-y-4">
              <h2 className="font-display font-bold text-lg text-[#0B1F3A] dark:text-white">
                {lang === 'bn' ? 'পণ্যের বিস্তারিত বিবরণ' : 'Product Overview'}
              </h2>
              <p className="text-sm text-[#101828] dark:text-slate-200 leading-relaxed">{product.description}</p>
            </div>
          )}

          {activeTab === 'specs' && (
            <div className="max-w-2xl">
              <h2 className="font-display font-bold text-lg text-[#0B1F3A] dark:text-white mb-4">
                {ui.specifications}
              </h2>
              <div className="border border-[#E4E7EC] dark:border-slate-800 rounded-xl divide-y divide-[#E4E7EC] dark:divide-slate-800">
                <div className="grid grid-cols-3 px-4 py-2.5 text-xs">
                  <span className="font-semibold text-[#667085] dark:text-slate-400">{ui.brand}</span>
                  <span className="col-span-2 text-[#101828] dark:text-slate-100 font-medium">
                    {product.brand && product.brand.trim().toLowerCase() !== 'generic' ? (
                      <a
                        href={`/brand/${encodeURIComponent(product.brand)}`}
                        onClick={spaLinkHandler(() => onNavigate({ name: 'catalog', brand: product.brand }))}
                        className="text-[#1746A2] dark:text-blue-400 hover:underline"
                      >
                        {product.brand}
                      </a>
                    ) : (
                      product.brand
                    )}
                  </span>
                </div>
                <div className="grid grid-cols-3 px-4 py-2.5 text-xs">
                  <span className="font-semibold text-[#667085] dark:text-slate-400">{ui.department}</span>
                  <span className="col-span-2 text-[#101828] dark:text-slate-100 font-medium">{product.category_name}</span>
                </div>
                {Object.entries(specs).map(([k, v]) => (
                  <div key={k} className="grid grid-cols-3 px-4 py-2.5 text-xs">
                    <span className="font-semibold text-[#667085] dark:text-slate-400">{k}</span>
                    <span className="col-span-2 text-[#101828] dark:text-slate-200">{v}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'reviews' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-7 space-y-4">
                <h2 className="font-display font-bold text-lg text-[#0B1F3A] dark:text-white">{ui.customerReviews}</h2>
                {reviews.length === 0 ? (
                  <p className="text-sm text-[#667085] dark:text-slate-400">
                    {lang === 'bn'
                      ? 'এই পণ্যে এখনো কোনো রিভিউ নেই। প্রথম ভেরিফায়েড ক্রেতা হিসেবে রিভিউ দিন।'
                      : 'No reviews yet for this product. Be the first verified buyer to review it.'}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {reviews.map((rev) => (
                      <div key={rev.id} className="p-4 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700">
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="font-semibold text-sm text-[#101828] dark:text-slate-100">{rev.user_name}</span>
                          <div className="flex items-center gap-0.5 text-amber-500">
                            {Array.from({ length: rev.rating }).map((_, idx) => (
                              <Star key={idx} className="w-3.5 h-3.5 fill-amber-500" />
                            ))}
                          </div>
                        </div>
                        <p className="text-sm text-[#101828] dark:text-slate-200">{rev.comment}</p>
                        <p className="text-[11px] text-[#667085] dark:text-slate-400 mt-2">{rev.created_at.slice(0, 10)}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="lg:col-span-5">
                <form onSubmit={submitReview} className="p-5 rounded-xl bg-[#F5F9FF] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 space-y-3">
                  <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                    {lang === 'bn' ? 'রিভিউ লিখুন' : 'Write a Review'}
                  </h3>
                  <div>
                    <label className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                      {ui.productRating}
                    </label>
                    <select
                      value={reviewRating}
                      onChange={(e) => setReviewRating(Number(e.target.value))}
                      className="w-full px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#101828] dark:text-slate-100"
                    >
                      {[5, 4, 3, 2, 1].map((r) => (
                        <option key={r} value={r}>
                          {r} {lang === 'bn' ? 'স্টার' : 'Stars'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                      {lang === 'bn' ? 'আপনার মতামত' : 'Your Feedback'}
                    </label>
                    <textarea
                      required
                      rows={3}
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                      placeholder={lang === 'bn' ? 'পণ্যের মান, প্যাকেজিং বা ডেলিভারি অভিজ্ঞতা শেয়ার করুন...' : 'Share product quality, packaging, or delivery experience...'}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#101828] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                  {reviewMsg && <p className="text-xs font-medium text-[#1746A2] dark:text-blue-400">{reviewMsg}</p>}
                  <button
                    type="submit"
                    disabled={submittingReview}
                    className="w-full min-h-[40px] rounded-lg bg-[#1746A2] hover:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
                  >
                    {user
                      ? submittingReview
                        ? lang === 'bn' ? 'জমা হচ্ছে...' : 'Submitting...'
                        : lang === 'bn' ? 'রিভিউ জমা দিন' : 'Submit Review'
                      : lang === 'bn' ? 'রিভিউ দিতে সাইন ইন করুন' : 'Sign In to Review'}
                  </button>
                </form>
              </div>
            </div>
          )}

          {activeTab === 'delivery' && (
            <div className="max-w-2xl space-y-3 text-sm text-[#101828] dark:text-slate-200">
              <h2 className="font-display font-bold text-lg text-[#0B1F3A] dark:text-white">{ui.deliveryAndReturns}</h2>
              <p className="text-[#667085] dark:text-slate-400">
                {lang === 'bn'
                  ? 'ঢাকা মেট্রোর মধ্যে সাধারণত ১-২ কর্মদিবস এবং ঢাকার বাইরে ২-৫ কর্মদিবসের মধ্যে ডেলিভারি পৌঁছায়।'
                  : 'Orders within Dhaka Metro typically arrive in 1–2 business days. Outside Dhaka divisions arrive within 2–5 business days.'}
              </p>
              <p className="text-[#667085] dark:text-slate-400">
                {settings?.order_return_policy ||
                  settings?.return_shipping_policy ||
                  (lang === 'bn'
                    ? `পণ্য ত্রুটিপূর্ণ বা ক্ষতিগ্রস্ত হলে ডেলিভারির ${settings?.order_return_window_days ?? 7} দিনের মধ্যে আপনার অ্যাকাউন্ট থেকে সরাসরি রিটার্ন অনুরোধ করতে পারবেন।`
                    : `Delivered items with manufacturing defects or transit damage are eligible for return requests directly from your NEXORA Customer Orders dashboard within ${
                        settings?.order_return_window_days ?? 7
                      } days.`)}
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Frequently Bought Together */}
      {frequentlyBought.length > 0 && (
        <section className="mt-10">
          <h2 className="font-display font-bold text-xl text-[#101828] dark:text-white mb-4">{ui.fromSameStore}</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
            {frequentlyBought.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                lang={lang}
                isWished={wishlistIds.has(p.id)}
                isCompared={compareIds.has(p.id)}
                onOpenProduct={(s) => onNavigate({ name: 'product', slug: s })}
                onOpenBrand={(b) => onNavigate({ name: 'catalog', brand: b })}
                onQuickView={onQuickView}
                onAddToCart={(item) => onAddToCart(item, 1, 'Standard')}
                onToggleWishlist={onToggleWishlist}
                onToggleCompare={onToggleCompare}
              />
            ))}
          </div>
        </section>
      )}

      {/* Related Products */}
      {related.length > 0 && (
        <section className="mt-10">
          <h2 className="font-display font-bold text-xl text-[#101828] dark:text-white mb-4">{ui.relatedProducts}</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
            {related.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                lang={lang}
                isWished={wishlistIds.has(p.id)}
                isCompared={compareIds.has(p.id)}
                onOpenProduct={(s) => onNavigate({ name: 'product', slug: s })}
                onOpenBrand={(b) => onNavigate({ name: 'catalog', brand: b })}
                onQuickView={onQuickView}
                onAddToCart={(item) => onAddToCart(item, 1, 'Standard')}
                onToggleWishlist={onToggleWishlist}
                onToggleCompare={onToggleCompare}
              />
            ))}
          </div>
        </section>
      )}

      {/* Personalized Recommendations */}
      {recommended.filter((r) => r.id !== product.id).length > 0 && (
        <section className="mt-10">
          <h2 className="font-display font-bold text-xl text-[#101828] dark:text-white mb-4">
            {lang === 'bn' ? 'আপনার জন্য নির্বাচিত' : 'Recommended For You'}
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
            {recommended
              .filter((r) => r.id !== product.id)
              .slice(0, 5)
              .map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  lang={lang}
                  isWished={wishlistIds.has(p.id)}
                  isCompared={compareIds.has(p.id)}
                  onOpenProduct={(s) => onNavigate({ name: 'product', slug: s })}
                  onOpenBrand={(b) => onNavigate({ name: 'catalog', brand: b })}
                  onQuickView={onQuickView}
                  onAddToCart={(item) => onAddToCart(item, 1, 'Standard')}
                  onToggleWishlist={onToggleWishlist}
                  onToggleCompare={onToggleCompare}
                />
              ))}
          </div>
        </section>
      )}

      {/* Recently Viewed */}
      {recentlyViewed.filter((r) => r.id !== product.id).length > 0 && (
        <section className="mt-10">
          <h2 className="font-display font-bold text-xl text-[#101828] dark:text-white mb-4">{ui.recentlyViewed}</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
            {recentlyViewed
              .filter((r) => r.id !== product.id)
              .slice(0, 5)
              .map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  lang={lang}
                  isWished={wishlistIds.has(p.id)}
                  isCompared={compareIds.has(p.id)}
                  onOpenProduct={(s) => onNavigate({ name: 'product', slug: s })}
                  onOpenBrand={(b) => onNavigate({ name: 'catalog', brand: b })}
                  onQuickView={onQuickView}
                  onAddToCart={(item) => onAddToCart(item, 1, 'Standard')}
                  onToggleWishlist={onToggleWishlist}
                  onToggleCompare={onToggleCompare}
                />
              ))}
          </div>
        </section>
      )}

      {/* Android / Mobile Sticky Quick Purchase Bar */}
      <div className="fixed bottom-16 inset-x-0 z-30 md:hidden bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-[#E4E7EC] dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2.5 shadow-lg">
        <div className="min-w-0">
          <p className="text-[11px] text-[#667085] dark:text-slate-400 truncate">{product.name}</p>
          <p className="font-display font-extrabold text-base text-[#1746A2] dark:text-blue-400 tabular-nums">
            {formatBDT(effectivePrice * quantity)}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={product.stock_qty <= 0}
            onClick={handleAdd}
            className={`px-3.5 min-h-[40px] rounded-xl text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-45 ${
              justAdded ? 'bg-emerald-600' : 'bg-[#1746A2]'
            }`}
          >
            {justAdded ? <Check className="w-3.5 h-3.5" /> : <ShoppingBag className="w-3.5 h-3.5" />}
            <span>{justAdded ? ui.addedToCart : ui.addToCart}</span>
          </button>
          <button
            type="button"
            disabled={product.stock_qty <= 0}
            onClick={() => onBuyNow(product, quantity, selectedVariant)}
            className="px-3.5 min-h-[40px] rounded-xl bg-[#0B1F3A] dark:bg-slate-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-45 whitespace-nowrap"
          >
            {ui.buyNow}
          </button>
        </div>
      </div>
    </div>
  );
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
