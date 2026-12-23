import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  History,
  Link as LinkIcon,
  RefreshCw,
  Save,
  Search,
  Share2,
  Sparkles,
} from 'lucide-react';
import type { FacebookPublisherOverview, FacebookPublisherProductItem } from '../types.ts';
import { apiFetch, formatBDT } from '../lib/api.ts';
import { localizeStatus } from '../lib/i18n.ts';
import { ProductVisual } from './ProductVisual.tsx';

interface AdminFacebookPublisherProps {
  isBn: boolean;
  initialProductId?: number | null;
  onNotify: (msg: string) => void;
  onStatsChange?: (unpostedLiveCount: number) => void;
  onProductUpdated?: () => void;
}

export function AdminFacebookPublisher({
  isBn,
  initialProductId = null,
  onNotify,
  onStatsChange,
  onProductUpdated,
}: AdminFacebookPublisherProps) {
  const [overview, setOverview] = useState<FacebookPublisherOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageUrlInput, setPageUrlInput] = useState('');
  const [savingPageUrl, setSavingPageUrl] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'unposted' | 'posted'>('all');
  const [selectedId, setSelectedId] = useState<number | null>(initialProductId);

  const [activeLang, setActiveLang] = useState<'en' | 'bn'>('en');
  const [captionEn, setCaptionEn] = useState('');
  const [captionBn, setCaptionBn] = useState('');
  const [generatingCaption, setGeneratingCaption] = useState(false);
  const [savingCaption, setSavingCaption] = useState(false);

  const [fbPostUrlInput, setFbPostUrlInput] = useState('');
  const [postNoteInput, setPostNoteInput] = useState('');
  const [markingPosted, setMarkingPosted] = useState(false);

  const [copiedFlag, setCopiedFlag] = useState<'url' | 'caption' | null>(null);

  const loadOverview = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await apiFetch<FacebookPublisherOverview>('/admin/facebook-publisher/overview');
        setOverview(res);
        setPageUrlInput(res.facebookPageUrl || 'https://facebook.com/nexorabd');
        onStatsChange?.(Number(res.stats?.unpostedLiveCount || 0));

        setSelectedId((prev) => {
          if (initialProductId && res.products.some((p) => p.id === initialProductId)) {
            return initialProductId;
          }
          if (prev && res.products.some((p) => p.id === prev)) {
            return prev;
          }
          return res.products[0]?.id ?? null;
        });
      } catch (err) {
        if (!silent) {
          onNotify(err instanceof Error ? err.message : 'Unable to load Facebook Publishing Center.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [initialProductId, onNotify, onStatsChange]
  );

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  useEffect(() => {
    if (initialProductId && overview?.products.some((p) => p.id === initialProductId)) {
      setSelectedId(initialProductId);
    }
  }, [initialProductId, overview]);

  const filteredProducts = useMemo(() => {
    const list = overview?.products || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((p) => {
      const matchesQ =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.category_name.toLowerCase().includes(q);
      const isPosted = Number(p.fb_post_count || 0) > 0 || Boolean(p.fb_posted_at);
      if (filterMode === 'unposted') return matchesQ && !isPosted;
      if (filterMode === 'posted') return matchesQ && isPosted;
      return matchesQ;
    });
  }, [overview?.products, searchQuery, filterMode]);

  const selectedProduct: FacebookPublisherProductItem | null = useMemo(() => {
    const list = overview?.products || [];
    return list.find((p) => p.id === selectedId) || filteredProducts[0] || list[0] || null;
  }, [overview?.products, selectedId, filteredProducts]);

  useEffect(() => {
    if (!selectedProduct) {
      setCaptionEn('');
      setCaptionBn('');
      setFbPostUrlInput('');
      setPostNoteInput('');
      return;
    }
    const effectivePrice = Math.max(
      1,
      Math.round(selectedProduct.selling_price * (1 - (selectedProduct.discount_percent || 0) / 100))
    );
    const defaultEn = [
      `${selectedProduct.name}${selectedProduct.brand ? ` (${selectedProduct.brand})` : ''}`,
      `Price: ${formatBDT(effectivePrice)}${selectedProduct.free_delivery ? ' · Free Delivery' : ''}`,
      selectedProduct.stock_qty > 0 ? `Available Stock: ${selectedProduct.stock_qty}` : 'Limited availability',
      `Order from NEXORA: ${selectedProduct.product_url}`,
    ].join('\n');
    const defaultBn = [
      `${selectedProduct.name}${selectedProduct.brand ? ` (${selectedProduct.brand})` : ''}`,
      `মূল্য: ${formatBDT(effectivePrice)}${selectedProduct.free_delivery ? ' · ফ্রি ডেলিভারি' : ''}`,
      selectedProduct.stock_qty > 0 ? `স্টকে আছে: ${selectedProduct.stock_qty} টি` : 'স্টক সীমিত',
      `অর্ডার করুন NEXORA-তে: ${selectedProduct.product_url}`,
    ].join('\n');

    setCaptionEn(selectedProduct.fb_caption_en || defaultEn);
    setCaptionBn(selectedProduct.fb_caption_bn || defaultBn);
    setFbPostUrlInput(selectedProduct.fb_post_url || '');
    setPostNoteInput('');
  }, [selectedProduct]);

  const copyText = async (text: string, mode: 'url' | 'caption') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFlag(mode);
      onNotify(
        mode === 'url'
          ? isBn
            ? 'পণ্যের লিংক কপি হয়েছে!'
            : 'Product URL copied to clipboard!'
          : isBn
            ? 'ফেসবুক ক্যাপশন কপি হয়েছে!'
            : 'Facebook caption copied to clipboard!'
      );
      setTimeout(() => setCopiedFlag(null), 2200);
    } catch {
      onNotify(isBn ? 'ক্লিপবোর্ডে কপি করা যায়নি।' : 'Clipboard copy blocked by browser.');
    }
  };

  const handleSavePageUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPageUrl(true);
    try {
      const res = await apiFetch<{ facebookPageUrl: string }>('/admin/facebook-publisher/settings', {
        method: 'PUT',
        body: JSON.stringify({ facebookPageUrl: pageUrlInput.trim() }),
      });
      setPageUrlInput(res.facebookPageUrl);
      setOverview((prev) => (prev ? { ...prev, facebookPageUrl: res.facebookPageUrl } : prev));
      onNotify(isBn ? 'ফেসবুক পেজ লিংক সংরক্ষিত হয়েছে।' : 'Facebook Page URL saved.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save Facebook Page URL.');
    } finally {
      setSavingPageUrl(false);
    }
  };

  const handleGenerateCaptions = async () => {
    if (!selectedProduct) return;
    setGeneratingCaption(true);
    try {
      const res = await apiFetch<{
        captionEn: string;
        captionBn: string;
        modelUsed: string;
        usedFallback: boolean;
      }>(`/admin/facebook-publisher/captions/${selectedProduct.id}`, {
        method: 'POST',
        body: JSON.stringify({ generate: true }),
      });
      if (res.captionEn) setCaptionEn(res.captionEn);
      if (res.captionBn) setCaptionBn(res.captionBn);
      onNotify(
        isBn
          ? 'বাংলা ও ইংরেজি ফেসবুক ক্যাপশন তৈরি ও সংরক্ষণ হয়েছে।'
          : `Bilingual Facebook captions generated (${res.modelUsed}).`
      );
      await loadOverview(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to generate captions.');
    } finally {
      setGeneratingCaption(false);
    }
  };

  const handleSaveCaptions = async () => {
    if (!selectedProduct) return;
    setSavingCaption(true);
    try {
      await apiFetch(`/admin/facebook-publisher/captions/${selectedProduct.id}`, {
        method: 'POST',
        body: JSON.stringify({
          generate: false,
          captionEn: captionEn.trim(),
          captionBn: captionBn.trim(),
        }),
      });
      onNotify(isBn ? 'ক্যাপশন ড্রাফট সংরক্ষিত হয়েছে।' : 'Facebook caption drafts saved.');
      await loadOverview(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save caption drafts.');
    } finally {
      setSavingCaption(false);
    }
  };

  const handleMarkAsPosted = async () => {
    if (!selectedProduct) return;
    setMarkingPosted(true);
    try {
      const activeCaption = activeLang === 'bn' ? captionBn : captionEn;
      await apiFetch(`/admin/facebook-publisher/mark-posted/${selectedProduct.id}`, {
        method: 'POST',
        body: JSON.stringify({
          fbPostUrl: fbPostUrlInput.trim(),
          language: activeLang,
          captionText: activeCaption.trim(),
          captionEn: captionEn.trim(),
          captionBn: captionBn.trim(),
          note: postNoteInput.trim(),
        }),
      });
      onNotify(
        isBn
          ? `"${selectedProduct.name}" ফেসবুকে পোস্ট করা হিসেবে রেকর্ড হয়েছে!`
          : `"${selectedProduct.name}" marked as posted on Facebook!`
      );
      setPostNoteInput('');
      await loadOverview(true);
      onProductUpdated?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to record Facebook post.');
    } finally {
      setMarkingPosted(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="bg-slate-900/70 border border-white/10 rounded-2xl p-8 text-center text-xs text-slate-300">
        {isBn ? 'ফেসবুক পাবলিশিং সেন্টার লোড হচ্ছে...' : 'Loading Manual Facebook Publishing Center...'}
      </div>
    );
  }

  const activeCaptionValue = activeLang === 'bn' ? captionBn : captionEn;
  const pageHref = pageUrlInput.trim() || overview?.facebookPageUrl || 'https://facebook.com/nexorabd';

  return (
    <div className="space-y-5">
      {/* Header & Zero-Cost Manual Workflow Summary */}
      <div className="rounded-2xl border border-white/10 bg-[#0B1739]/80 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-bold text-[#38BDF8] uppercase tracking-wider">
              <Share2 className="w-4 h-4" />
              <span>{isBn ? 'ম্যানুয়াল ফেসবুক পাবলিশিং সেন্টার' : 'Manual Facebook Publishing Center'}</span>
            </div>
            <h2 className="font-display font-bold text-lg sm:text-xl text-white mt-1">
              {isBn
                ? 'ক্যাপশন ও লিংক কপি করে সরাসরি ফেসবুক পেজে পোস্ট করুন'
                : 'Copy Bilingual Captions & Share Directly to Your Facebook Page'}
            </h2>
            <p className="text-xs text-slate-300 mt-1 max-w-3xl">
              {isBn
                ? 'কোনো Meta App Secret বা পেইড API ছাড়াই সম্পূর্ণ নিরাপদে পণ্য নির্বাচন করুন, বাংলা/ইংরেজি ক্যাপশন তৈরি করুন এবং আপনার Android ফোন বা ডেস্কটপ থেকে পোস্ট করে রেকর্ড রাখুন।'
                : 'Zero paid APIs or Meta webhooks required. Pick any marketplace product, generate verified English & Bengali captions, copy the canonical link, open your Facebook Page, and mark the post as published.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadOverview(false)}
            className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
          </button>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              label: isBn ? 'লাইভ পণ্য' : 'Live Products',
              val: overview?.stats.liveReadyCount ?? 0,
              tone: 'text-sky-300',
            },
            {
              label: isBn ? 'পোস্ট বাকি' : 'Ready to Post',
              val: overview?.stats.unpostedLiveCount ?? 0,
              tone: 'text-amber-300',
            },
            {
              label: isBn ? 'পোস্ট সম্পন্ন পণ্য' : 'Posted Products',
              val: overview?.stats.postedLiveCount ?? 0,
              tone: 'text-emerald-300',
            },
            {
              label: isBn ? 'মোট পোস্ট হিস্ট্রি' : 'Posts Recorded',
              val: overview?.stats.totalPostsLogged ?? 0,
              tone: 'text-purple-300',
            },
          ].map((k) => (
            <div key={k.label} className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
              <p className="text-[11px] text-slate-400">{k.label}</p>
              <p className={`font-display font-bold text-2xl tabular-nums mt-0.5 ${k.tone}`}>{k.val}</p>
            </div>
          ))}
        </div>

        {/* Configurable Facebook Page URL Bar */}
        <form onSubmit={handleSavePageUrl} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-2 border-t border-white/10">
          <div className="flex-1 relative">
            <label htmlFor="fb-page-url-input" className="sr-only">
              Facebook Page URL
            </label>
            <LinkIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="fb-page-url-input"
              type="url"
              required
              value={pageUrlInput}
              onChange={(e) => setPageUrlInput(e.target.value)}
              placeholder="https://facebook.com/yourpage"
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-slate-900 border border-white/15 text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={savingPageUrl}
              className="min-h-[44px] px-4 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{savingPageUrl ? 'Saving...' : isBn ? 'পেজ লিংক সংরক্ষণ' : 'Save Page URL'}</span>
            </button>
            <a
              href={pageHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <ExternalLink className="w-4 h-4" />
              <span>{isBn ? 'ফেসবুক পেজ খুলুন' : 'Open Facebook Page'}</span>
            </a>
          </div>
        </form>
      </div>

      {/* Main Split Workspace: Mobile-First Single Column -> 12-Col Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Product Picker */}
        <div className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#0B1739]/80 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-bold text-sm text-white">
              {isBn ? 'পণ্য নির্বাচন করুন' : 'Select Product to Share'}
            </h3>
            <span className="text-[11px] text-slate-400 tabular-nums">{filteredProducts.length} items</span>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isBn ? 'নাম, ব্র্যান্ড বা ক্যাটাগরি দিয়ে খুঁজুন...' : 'Filter products by name, brand...'}
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-slate-900 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
            />
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'all', label: isBn ? 'সব' : 'All' },
                { id: 'unposted', label: isBn ? 'পোস্ট বাকি' : 'Unposted' },
                { id: 'posted', label: isBn ? 'পোস্ট হয়েছে' : 'Posted' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterMode(f.id)}
                className={`min-h-[38px] rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                  filterMode === f.id
                    ? 'bg-sky-600 text-white'
                    : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="max-h-[420px] overflow-y-auto space-y-2 pr-1">
            {filteredProducts.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                {isBn ? 'কোনো পণ্য পাওয়া যায়নি।' : 'No matching products found.'}
              </div>
            ) : (
              filteredProducts.map((p) => {
                const isSelected = selectedProduct?.id === p.id;
                const postCount = Number(p.fb_post_count || 0);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedId(p.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-all flex items-center gap-3 cursor-pointer ${
                      isSelected
                        ? 'bg-sky-500/15 border-sky-400'
                        : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="w-12 h-12 rounded-lg overflow-hidden shrink-0 bg-slate-900 border border-white/10">
                      <ProductVisual
                        imageUrl={p.image_url}
                        title={p.name}
                        brand={p.brand}
                        width={48}
                        height={48}
                        className="w-full h-full"
                        iconSize="w-4 h-4"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-white truncate">{p.name}</p>
                      <p className="text-[11px] text-slate-300 tabular-nums mt-0.5">
                        {formatBDT(p.selling_price)} · Stock: {p.stock_qty}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-semibold text-slate-200 capitalize">
                          {localizeStatus(p.status, isBn ? 'bn' : 'en')}
                        </span>
                        {postCount > 0 ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-[10px] font-semibold text-emerald-300 inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{postCount}× Posted</span>
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[10px] font-semibold text-amber-300">
                            Not posted
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Caption Composer, Copy & Mark Posted */}
        <div className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#0B1739]/80 p-4 sm:p-5 space-y-4">
          {!selectedProduct ? (
            <div className="p-8 text-center text-xs text-slate-400">
              {isBn
                ? 'ক্যাপশন তৈরি করতে বাম পাশ থেকে একটি পণ্য নির্বাচন করুন।'
                : 'Select a product to compose captions and publish to Facebook.'}
            </div>
          ) : (
            <>
              {/* Product Summary Header */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 pb-3 border-b border-white/10">
                <div className="w-16 h-16 rounded-xl overflow-hidden shrink-0 bg-slate-900 border border-white/15">
                  <ProductVisual
                    imageUrl={selectedProduct.image_url}
                    title={selectedProduct.name}
                    brand={selectedProduct.brand}
                    width={64}
                    height={64}
                    className="w-full h-full"
                    iconSize="w-5 h-5"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display font-bold text-base text-white truncate">{selectedProduct.name}</h3>
                    <span className="text-xs font-bold text-sky-300 tabular-nums">{formatBDT(selectedProduct.selling_price)}</span>
                  </div>
                  <p className="text-xs text-slate-300">
                    {selectedProduct.brand} · {selectedProduct.category_name} · {selectedProduct.store_name}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <code className="text-[11px] px-2 py-1 rounded bg-slate-900 border border-white/10 text-sky-200 truncate max-w-full">
                      {selectedProduct.product_url}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText(selectedProduct.product_url, 'url')}
                      className="min-h-[38px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedFlag === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{isBn ? 'লিংক কপি' : 'Copy URL'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Language Tabs & AI Regenerate */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-xl bg-slate-900 p-1 border border-white/10">
                  <button
                    type="button"
                    onClick={() => setActiveLang('en')}
                    className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold cursor-pointer ${
                      activeLang === 'en' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    English Caption
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveLang('bn')}
                    className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold cursor-pointer ${
                      activeLang === 'bn' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    বাংলা ক্যাপশন
                  </button>
                </div>

                <button
                  type="button"
                  disabled={generatingCaption}
                  onClick={handleGenerateCaptions}
                  className="min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-[#0066FF] to-[#7C3AED] hover:brightness-110 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {generatingCaption
                      ? isBn
                        ? 'তৈরি হচ্ছে...'
                        : 'Generating...'
                      : isBn
                        ? 'AI দিয়ে ক্যাপশন তৈরি করুন'
                        : 'AI Generate EN + BN'}
                  </span>
                </button>
              </div>

              {/* Editable Caption Box */}
              <div>
                <label htmlFor="fb-caption-editor" className="block text-xs font-semibold text-slate-200 mb-1.5">
                  {activeLang === 'bn' ? 'বাংলা ফেসবুক ক্যাপশন (এডিটযোগ্য)' : 'English Facebook Caption (Editable)'}
                </label>
                <textarea
                  id="fb-caption-editor"
                  rows={7}
                  value={activeCaptionValue}
                  onChange={(e) => (activeLang === 'bn' ? setCaptionBn(e.target.value) : setCaptionEn(e.target.value))}
                  className="w-full p-3.5 rounded-xl bg-slate-900 border border-white/15 text-xs sm:text-sm text-white leading-relaxed focus:outline-none focus:border-sky-400"
                />
              </div>

              {/* Quick Android Touch Action Row */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => copyText(activeCaptionValue, 'caption')}
                  className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {copiedFlag === 'caption' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{isBn ? 'ক্যাপশন কপি করুন' : 'Copy Caption'}</span>
                </button>
                <button
                  type="button"
                  disabled={savingCaption}
                  onClick={handleSaveCaptions}
                  className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-50 border border-white/15 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingCaption ? 'Saving...' : isBn ? 'ড্রাফট সেভ করুন' : 'Save Captions'}</span>
                </button>
                <a
                  href={pageHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>{isBn ? 'ফেসবুক খুলুন' : 'Open Facebook'}</span>
                </a>
              </div>

              {/* Record Manual Post Card */}
              <div className="rounded-xl bg-white/[0.04] border border-white/10 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold text-white">
                    {isBn ? 'ফেসবুকে পোস্ট করার পর স্ট্যাটাস আপডেট করুন' : 'Confirm Manual Post & Save History'}
                  </p>
                  {selectedProduct.fb_posted_at && (
                    <span className="text-[11px] text-emerald-300 tabular-nums">
                      Last posted: {selectedProduct.fb_posted_at.slice(0, 16)} ({selectedProduct.fb_post_count || 1}×)
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="fb-post-url-field" className="block text-[11px] text-slate-300 mb-1">
                      {isBn ? 'ফেসবুক পোস্ট URL (ঐচ্ছিক)' : 'Facebook Post URL (optional)'}
                    </label>
                    <input
                      id="fb-post-url-field"
                      type="url"
                      value={fbPostUrlInput}
                      onChange={(e) => setFbPostUrlInput(e.target.value)}
                      placeholder="https://facebook.com/nexorabd/posts/..."
                      className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                    />
                  </div>
                  <div>
                    <label htmlFor="fb-post-note-field" className="block text-[11px] text-slate-300 mb-1">
                      {isBn ? 'নোট (ঐচ্ছিক)' : 'Posting Note (optional)'}
                    </label>
                    <input
                      id="fb-post-note-field"
                      value={postNoteInput}
                      onChange={(e) => setPostNoteInput(e.target.value)}
                      placeholder={isBn ? 'যেমন: Boosted post / Weekend promo' : 'e.g. Weekend promo post'}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={markingPosted}
                  onClick={handleMarkAsPosted}
                  className="w-full min-h-[46px] px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:brightness-110 disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {markingPosted
                      ? isBn
                        ? 'সংরক্ষণ হচ্ছে...'
                        : 'Recording...'
                      : isBn
                        ? 'ফেসবুকে পোস্ট সম্পন্ন হিসেবে চিহ্নিত করুন'
                        : 'Mark as Posted on Facebook'}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Posting History Feed */}
      <div className="rounded-2xl border border-white/10 bg-[#0B1739]/80 p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display font-bold text-sm text-white inline-flex items-center gap-2">
            <History className="w-4 h-4 text-sky-400" />
            <span>{isBn ? 'ফেসবুক পোস্ট হিস্ট্রি' : 'Manual Facebook Posting History'}</span>
          </h3>
          <span className="text-xs text-slate-400 tabular-nums">{overview?.history.length ?? 0} entries</span>
        </div>

        {!overview || overview.history.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">
            {isBn
              ? 'এখনো কোনো ফেসবুক পোস্ট রেকর্ড করা হয়নি।'
              : 'No manual Facebook posts recorded yet. Copy a caption above and tap "Mark as Posted on Facebook".'}
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {overview.history.map((h) => (
              <div key={h.id} className="rounded-xl bg-white/[0.03] border border-white/10 p-3 flex items-start gap-3">
                <div className="w-11 h-11 rounded-lg overflow-hidden shrink-0 bg-slate-900 border border-white/10">
                  <ProductVisual
                    imageUrl={h.product_image_url || ''}
                    title={h.product_name || 'Product'}
                    width={44}
                    height={44}
                    className="w-full h-full"
                    iconSize="w-4 h-4"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-white truncate">{h.product_name || `Product #${h.product_id}`}</p>
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-[10px] font-bold text-sky-300 uppercase">
                      {h.language}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    {h.posted_by} · {h.created_at.slice(0, 16)}
                  </p>
                  {h.note && <p className="text-[11px] text-slate-300">{h.note}</p>}
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    {h.fb_post_url && (
                      <a
                        href={h.fb_post_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] font-semibold text-sky-400 hover:underline inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>View FB Post</span>
                      </a>
                    )}
                    {h.product_url && (
                      <button
                        type="button"
                        onClick={() => copyText(h.product_url || '', 'url')}
                        className="text-[11px] font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy Product Link</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
