import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Layers,
  Loader2,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Store as StoreIcon,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Category, Product, Store } from '../types.ts';
import { apiFetch, formatBDT } from '../lib/api.ts';
import { ProductImageManager } from './ProductImageManager.tsx';
import { ProductVisual } from './ProductVisual.tsx';

interface AdminFacebookImportCenterProps {
  isBn?: boolean;
  onNotify: (msg: string) => void;
  onStatsChange?: (draftAndPendingCount: number) => void;
  onProductChanged?: () => void;
  onOpenProductManager?: () => void;
}

interface ImportOverviewResponse {
  products: Product[];
  categories: Array<Pick<Category, 'id' | 'name' | 'slug'>>;
  stores: Array<Pick<Store, 'id' | 'name' | 'slug' | 'owner_user_id' | 'status' | 'verified'>>;
  pageNames: string[];
  stats: {
    total: number;
    draft: number;
    pending_review: number;
    approved: number;
    published: number;
    rejected: number;
  };
  permissions: {
    sellerProductUploadEnabled: boolean;
    productRequireAdminApproval: boolean;
  };
}

interface AiAssistantResult {
  improvedTitle: string;
  description: string;
  shortDescriptionEn: string;
  shortDescriptionBn: string;
  captionEn: string;
  captionBn: string;
  seoTitle: string;
  metaDescription: string;
  suggestedCategoryId: number | null;
  suggestedCategoryName: string;
  modelUsed: string;
  usedFallback: boolean;
}

interface DuplicateCheckResponse {
  duplicate: boolean;
  urlValid: boolean;
  normalizedUrl: string;
  match: {
    id: number;
    name: string;
    status: string;
    selling_price: number;
    reason: 'post_url' | 'name_and_store' | 'name_and_brand_price';
  } | null;
}

interface BulkRow {
  key: string;
  name: string;
  sellingPrice: string;
  discountPrice: string;
  stockQty: string;
  categoryId: string;
  brand: string;
  fbPageName: string;
  fbPostUrl: string;
  variants: string;
  description: string;
  condition: 'new' | 'refurbished';
}

interface BulkImportResponse {
  createdCount: number;
  skippedDuplicates: Array<{ rowIndex: number; name: string; reason: string; existingId: number }>;
  errors: Array<{ rowIndex: number; name: string; error: string }>;
  createdProducts: Product[];
}

type ImportSubTab = 'single' | 'bulk' | 'queue' | 'permissions';

function safeExternalUrl(raw?: string): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch {
    // invalid url
  }
  return null;
}

function parseJsonArray<T = string>(raw?: string): T[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function computeDiscountStats(sellingRaw: string, discountRaw: string): {
  valid: boolean;
  selling: number;
  discountPrice: number | null;
  percent: number;
  finalPrice: number;
  error: string;
} {
  const selling = Number(sellingRaw);
  if (!Number.isFinite(selling) || selling <= 0) {
    return { valid: false, selling: 0, discountPrice: null, percent: 0, finalPrice: 0, error: '' };
  }
  const cleanSell = Math.round(selling);
  if (!discountRaw.trim()) {
    return { valid: true, selling: cleanSell, discountPrice: null, percent: 0, finalPrice: cleanSell, error: '' };
  }
  const disc = Number(discountRaw);
  if (!Number.isFinite(disc) || disc <= 0) {
    return { valid: false, selling: cleanSell, discountPrice: null, percent: 0, finalPrice: cleanSell, error: 'Discount price must be greater than 0.' };
  }
  const cleanDisc = Math.round(disc);
  if (cleanDisc >= cleanSell) {
    return {
      valid: false,
      selling: cleanSell,
      discountPrice: cleanDisc,
      percent: 0,
      finalPrice: cleanSell,
      error: 'Discount price must be lower than the selling price.',
    };
  }
  const percent = Math.min(90, Math.max(1, Math.round(((cleanSell - cleanDisc) / cleanSell) * 100)));
  return { valid: true, selling: cleanSell, discountPrice: cleanDisc, percent, finalPrice: cleanDisc, error: '' };
}

function statusBadgeCls(status: string): string {
  switch (status) {
    case 'published':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800';
    case 'approved':
      return 'bg-blue-50 text-[#1746A2] border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800';
    case 'pending_review':
    case 'pending':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800';
    case 'rejected':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

function createEmptyBulkRow(defaultCatId: string, defaultPageName: string): BulkRow {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: '',
    sellingPrice: '',
    discountPrice: '',
    stockQty: '5',
    categoryId: defaultCatId,
    brand: 'Generic',
    fbPageName: defaultPageName,
    fbPostUrl: '',
    variants: 'Standard',
    description: '',
    condition: 'new',
  };
}

export function AdminFacebookImportCenter({
  isBn = false,
  onNotify,
  onStatsChange,
  onProductChanged,
  onOpenProductManager,
}: AdminFacebookImportCenterProps) {
  const [subTab, setSubTab] = useState<ImportSubTab>('single');
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<ImportOverviewResponse | null>(null);
  const [errorBanner, setErrorBanner] = useState('');
  const [successBanner, setSuccessBanner] = useState('');

  // Single import / edit form state
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [fbPageName, setFbPageName] = useState('');
  const [fbPostUrl, setFbPostUrl] = useState('');
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('Generic');
  const [description, setDescription] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [discountPrice, setDiscountPrice] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [storeId, setStoreId] = useState('');
  const [stockQty, setStockQty] = useState('10');
  const [variantsText, setVariantsText] = useState('');
  const [condition, setCondition] = useState<'new' | 'refurbished'>('new');
  const [freeDelivery, setFreeDelivery] = useState(false);
  const [images, setImages] = useState<string[]>([]);
  const [imagesUploading, setImagesUploading] = useState(false);
  const [seoTitle, setSeoTitle] = useState('');
  const [seoDescription, setSeoDescription] = useState('');
  const [fbCaptionEn, setFbCaptionEn] = useState('');
  const [fbCaptionBn, setFbCaptionBn] = useState('');
  const [saving, setSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  // Live duplicate check
  const [dupInfo, setDupInfo] = useState<DuplicateCheckResponse | null>(null);
  const [dupChecking, setDupChecking] = useState(false);
  const dupTimerRef = useRef<number | null>(null);

  // AI Assistance
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<AiAssistantResult | null>(null);

  // Bulk entry state
  const [bulkDefaultPage, setBulkDefaultPage] = useState('');
  const [bulkDefaultStoreId, setBulkDefaultStoreId] = useState('');
  const [bulkDefaultCatId, setBulkDefaultCatId] = useState('');
  const [bulkPasteText, setBulkPasteText] = useState('');
  const [bulkRows, setBulkRows] = useState<BulkRow[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkImportResponse | null>(null);

  // Queue filter state
  const [queueFilter, setQueueFilter] = useState<'all' | 'draft' | 'pending_review' | 'approved' | 'published' | 'rejected'>('all');
  const [queuePageFilter, setQueuePageFilter] = useState('');
  const [queueSearch, setQueueSearch] = useState('');
  const [actionBusyId, setActionBusyId] = useState<number | null>(null);
  const [rejectingId, setRejectingId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Permissions state
  const [permBusy, setPermBusy] = useState(false);
  const [sellerUploadEnabled, setSellerUploadEnabled] = useState(true);
  const [requireAdminApproval, setRequireAdminApproval] = useState(true);

  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await apiFetch<ImportOverviewResponse>('/admin/facebook-import/overview');
      setOverview(data);
      setSellerUploadEnabled(data.permissions.sellerProductUploadEnabled);
      setRequireAdminApproval(data.permissions.productRequireAdminApproval);
      onStatsChange?.(data.stats.draft + data.stats.pending_review);

      if (!categoryId && data.categories[0]) {
        setCategoryId(String(data.categories[0].id));
      }
      if (!bulkDefaultCatId && data.categories[0]) {
        setBulkDefaultCatId(String(data.categories[0].id));
      }
      if (!storeId && data.stores[0]) {
        const active = data.stores.find((s) => s.status === 'active') || data.stores[0];
        setStoreId(String(active.id));
      }
      if (!bulkDefaultStoreId && data.stores[0]) {
        const active = data.stores.find((s) => s.status === 'active') || data.stores[0];
        setBulkDefaultStoreId(String(active.id));
      }
      if (bulkRows.length === 0 && data.categories[0]) {
        setBulkRows([createEmptyBulkRow(String(data.categories[0].id), '')]);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load Facebook Product Import Center.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [categoryId, bulkDefaultCatId, storeId, bulkDefaultStoreId, bulkRows.length, onStatsChange]);

  useEffect(() => {
    loadOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced duplicate check on post URL or product name change
  useEffect(() => {
    if (dupTimerRef.current) window.clearTimeout(dupTimerRef.current);
    const trimmedUrl = fbPostUrl.trim();
    const trimmedName = name.trim();
    if (!trimmedUrl && trimmedName.length < 3) {
      setDupInfo(null);
      return;
    }
    dupTimerRef.current = window.setTimeout(async () => {
      setDupChecking(true);
      try {
        const res = await apiFetch<DuplicateCheckResponse>('/admin/facebook-import/check-duplicate', {
          method: 'POST',
          body: JSON.stringify({
            fbPostUrl: trimmedUrl,
            name: trimmedName,
            brand: brand.trim(),
            sellingPrice: Number(sellingPrice) || 0,
            storeId: storeId ? Number(storeId) : undefined,
            excludeId: editingProductId || undefined,
          }),
        });
        setDupInfo(res);
      } catch {
        // Ignore transient network errors on background duplicate check
      } finally {
        setDupChecking(false);
      }
    }, 550);
    return () => {
      if (dupTimerRef.current) window.clearTimeout(dupTimerRef.current);
    };
  }, [fbPostUrl, name, brand, sellingPrice, storeId, editingProductId]);

  const priceStats = useMemo(() => computeDiscountStats(sellingPrice, discountPrice), [sellingPrice, discountPrice]);
  const parsedVariants = useMemo(
    () =>
      variantsText
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
    [variantsText]
  );

  const selectedCategoryName = useMemo(
    () => overview?.categories.find((c) => String(c.id) === categoryId)?.name || '',
    [overview?.categories, categoryId]
  );
  const selectedStoreName = useMemo(
    () => overview?.stores.find((s) => String(s.id) === storeId)?.name || '',
    [overview?.stores, storeId]
  );

  const resetForm = () => {
    setEditingProductId(null);
    setFbPostUrl('');
    setName('');
    setBrand('Generic');
    setDescription('');
    setSellingPrice('');
    setDiscountPrice('');
    setStockQty('10');
    setVariantsText('');
    setCondition('new');
    setFreeDelivery(false);
    setImages([]);
    setSeoTitle('');
    setSeoDescription('');
    setFbCaptionEn('');
    setFbCaptionBn('');
    setAiResult(null);
    setDupInfo(null);
  };

  const handleLoadProductForEdit = (prod: Product) => {
    setErrorBanner('');
    setSuccessBanner('');
    setEditingProductId(prod.id);
    setFbPageName(prod.fb_page_name || '');
    setFbPostUrl(prod.fb_post_url || '');
    setName(prod.name || '');
    setBrand(prod.brand || 'Generic');
    setDescription(prod.description || '');
    setSellingPrice(String(prod.selling_price || ''));
    if (prod.discount_percent && prod.discount_percent > 0 && prod.selling_price > 0) {
      const dp = Math.max(1, Math.round(prod.selling_price * (1 - prod.discount_percent / 100)));
      setDiscountPrice(String(dp));
    } else {
      setDiscountPrice('');
    }
    setCategoryId(String(prod.category_id || ''));
    setStoreId(String(prod.store_id || ''));
    setStockQty(String(prod.stock_qty ?? 0));
    const vList = parseJsonArray<string>(prod.variants_json);
    setVariantsText(vList.filter((v) => v !== 'Standard').join(', '));
    setCondition(prod.condition === 'refurbished' ? 'refurbished' : 'new');
    setFreeDelivery(Boolean(prod.free_delivery));
    const gal = parseJsonArray<string>(prod.gallery_json);
    setImages(gal.length > 0 ? gal : prod.image_url ? [prod.image_url] : []);
    setSeoTitle(prod.seo_title || '');
    setSeoDescription(prod.seo_description || '');
    setFbCaptionEn(prod.fb_caption_en || '');
    setFbCaptionBn(prod.fb_caption_bn || '');
    setAiResult(null);
    setSubTab('single');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleRunAiAssist = async () => {
    setErrorBanner('');
    if (!name.trim()) {
      setErrorBanner(isBn ? 'AI সাজেশন নিতে আগে পণ্যের নাম লিখুন।' : 'Enter a product name first to run AI assistance.');
      return;
    }
    setAiBusy(true);
    try {
      const res = await apiFetch<{ assistant: AiAssistantResult }>('/ai/product-assistant', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          brand: brand.trim(),
          categoryId: categoryId ? Number(categoryId) : null,
          categoryName: selectedCategoryName,
          priceBdt: priceStats.selling > 0 ? priceStats.selling : null,
          discountPriceBdt: priceStats.discountPrice,
          discountPercent: priceStats.percent,
          stockQty: stockQty !== '' ? Number(stockQty) : null,
          condition,
          freeDelivery,
          notes: description.trim(),
          storeName: selectedStoreName,
          fbPageName: fbPageName.trim(),
          variants: parsedVariants,
        }),
      });
      setAiResult(res.assistant);
      setSuccessBanner(
        isBn
          ? 'AI সাজেশন প্রস্তুত! কোনো পণ্য স্বয়ংক্রিয়ভাবে প্রকাশিত হয়নি — পছন্দ হলে Apply চাপুন।'
          : 'AI suggestions ready. Nothing is auto-published — review and click Apply for any field you want.'
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to generate AI suggestions.');
    } finally {
      setAiBusy(false);
    }
  };

  const handleApplyAllAi = () => {
    if (!aiResult) return;
    if (aiResult.improvedTitle) setName(aiResult.improvedTitle);
    if (aiResult.description) setDescription(aiResult.description);
    if (aiResult.suggestedCategoryId) setCategoryId(String(aiResult.suggestedCategoryId));
    if (aiResult.seoTitle) setSeoTitle(aiResult.seoTitle);
    if (aiResult.metaDescription) setSeoDescription(aiResult.metaDescription);
    if (aiResult.captionEn) setFbCaptionEn(aiResult.captionEn);
    if (aiResult.captionBn) setFbCaptionBn(aiResult.captionBn);
    onNotify(isBn ? 'AI সাজেশন ফর্মে যোগ করা হয়েছে।' : 'Applied AI suggestions to the form. Review before saving.');
  };

  const handleSaveSingle = async (targetStatus: 'draft' | 'pending_review') => {
    setErrorBanner('');
    setSuccessBanner('');
    if (imagesUploading) {
      setErrorBanner(isBn ? 'ছবি আপলোড শেষ হওয়া পর্যন্ত অপেক্ষা করুন।' : 'Please wait for gallery image uploads to finish.');
      return;
    }
    if (!name.trim() || name.trim().length < 2) {
      setErrorBanner(isBn ? 'পণ্যের নাম লিখুন।' : 'Please enter a product name.');
      return;
    }
    if (!categoryId) {
      setErrorBanner(isBn ? 'একটি ক্যাটাগরি নির্বাচন করুন।' : 'Please select a product category.');
      return;
    }
    if (!priceStats.valid || priceStats.selling <= 0) {
      setErrorBanner(priceStats.error || (isBn ? 'সঠিক বিক্রয় মূল্য (BDT) দিন।' : 'Enter a valid selling price in BDT.'));
      return;
    }
    if (fbPostUrl.trim() && !safeExternalUrl(fbPostUrl.trim())) {
      setErrorBanner(isBn ? 'সঠিক Facebook পোস্ট URL দিন (https:// দিয়ে শুরু)।' : 'Facebook Post URL must start with https:// or http://.');
      return;
    }
    if (!editingProductId && dupInfo?.duplicate) {
      setErrorBanner(
        isBn
          ? `ডুপ্লিকেট পণ্য পাওয়া গেছে: "${dupInfo.match?.name}"। অনুগ্রহ করে আগের পণ্যটি এডিট করুন।`
          : `Duplicate product detected ("${dupInfo.match?.name}"). Edit the existing item instead of importing a duplicate.`
      );
      return;
    }

    setSaving(true);
    try {
      const payload = {
        fbPageName: fbPageName.trim(),
        fbPostUrl: fbPostUrl.trim(),
        name: name.trim(),
        brand: brand.trim() || 'Generic',
        description: description.trim(),
        sellingPrice: priceStats.selling,
        referencePrice: priceStats.selling,
        discountPrice: priceStats.discountPrice,
        discountPercent: priceStats.percent,
        categoryId: Number(categoryId),
        storeId: storeId ? Number(storeId) : undefined,
        stockQty: Math.max(0, Math.floor(Number(stockQty) || 0)),
        variants: parsedVariants.length > 0 ? parsedVariants : ['Standard'],
        condition,
        freeDelivery,
        images,
        seoTitle: seoTitle.trim(),
        seoDescription: seoDescription.trim(),
        fbCaptionEn: fbCaptionEn.trim(),
        fbCaptionBn: fbCaptionBn.trim(),
        status: targetStatus,
      };

      if (editingProductId) {
        await apiFetch(`/admin/products/${editingProductId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        const msg = isBn ? 'পণ্য সফলভাবে আপডেট হয়েছে।' : 'Imported product updated successfully.';
        setSuccessBanner(msg);
        onNotify(msg);
      } else {
        await apiFetch('/admin/facebook-import/items', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const msg =
          targetStatus === 'draft'
            ? isBn
              ? 'পণ্যটি খসড়া (Draft) হিসেবে সংরক্ষিত হয়েছে।'
              : 'Product imported and saved as Draft.'
            : isBn
              ? 'পণ্যটি রিভিউয়ের জন্য জমা দেওয়া হয়েছে।'
              : 'Product imported and queued for Admin review.';
        setSuccessBanner(msg);
        onNotify(msg);
      }
      resetForm();
      await loadOverview(true);
      onProductChanged?.();
      setSubTab('queue');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to save imported product.');
    } finally {
      setSaving(false);
    }
  };

  const handleParseBulkPaste = () => {
    setErrorBanner('');
    const lines = bulkPasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setErrorBanner('Paste one product per line using | separator.');
      return;
    }
    const cats = overview?.categories || [];
    const parsed: BulkRow[] = [];
    for (const line of lines) {
      const parts = line.split('|').map((p) => p.trim());
      if (parts.length < 2) continue;
      // Format: Name | SellingPrice | DiscountPrice | Stock | Category | Brand | PageName | PostUrl | Variants | Description
      const [rName, rPrice, rDisc = '', rStock = '5', rCat = '', rBrand = 'Generic', rPage = '', rUrl = '', rVar = 'Standard', rDesc = ''] = parts;
      if (!rName || rName.toLowerCase() === 'name') continue;
      const catMatch = cats.find(
        (c) => c.name.toLowerCase() === rCat.toLowerCase() || c.slug.toLowerCase() === rCat.toLowerCase()
      );
      parsed.push({
        key: `${Date.now()}-${parsed.length}-${Math.random().toString(36).slice(2, 6)}`,
        name: rName,
        sellingPrice: rPrice.replace(/[^\d.]/g, ''),
        discountPrice: rDisc.replace(/[^\d.]/g, ''),
        stockQty: rStock.replace(/[^\d]/g, '') || '0',
        categoryId: catMatch ? String(catMatch.id) : bulkDefaultCatId,
        brand: rBrand || 'Generic',
        fbPageName: rPage || bulkDefaultPage,
        fbPostUrl: rUrl,
        variants: rVar || 'Standard',
        description: rDesc,
        condition: 'new',
      });
    }
    if (parsed.length === 0) {
      setErrorBanner('Could not parse any rows. Format: Name | Price | DiscountPrice | Stock | Category | Brand | PageName | PostURL | Variants | Description');
      return;
    }
    setBulkRows(parsed.slice(0, 50));
    setSuccessBanner(`Parsed ${Math.min(parsed.length, 50)} rows into the bulk list. Review and tap Save All as Draft.`);
  };

  const handleBulkSubmit = async () => {
    setErrorBanner('');
    setSuccessBanner('');
    setBulkResult(null);
    const nonEmpty = bulkRows.filter((r) => r.name.trim());
    if (nonEmpty.length === 0) {
      setErrorBanner('Enter at least one product name and selling price.');
      return;
    }
    setBulkBusy(true);
    try {
      const res = await apiFetch<BulkImportResponse>('/admin/facebook-import/bulk', {
        method: 'POST',
        body: JSON.stringify({
          defaultStoreId: bulkDefaultStoreId ? Number(bulkDefaultStoreId) : undefined,
          defaultPageName: bulkDefaultPage.trim(),
          defaultCategoryId: bulkDefaultCatId ? Number(bulkDefaultCatId) : undefined,
          items: nonEmpty.map((r) => ({
            name: r.name.trim(),
            sellingPrice: Number(r.sellingPrice),
            discountPrice: r.discountPrice ? Number(r.discountPrice) : null,
            stockQty: Number(r.stockQty || 0),
            categoryId: r.categoryId ? Number(r.categoryId) : undefined,
            brand: r.brand.trim() || 'Generic',
            fbPageName: r.fbPageName.trim() || bulkDefaultPage.trim(),
            fbPostUrl: r.fbPostUrl.trim(),
            variants: r.variants,
            description: r.description.trim(),
            condition: r.condition,
          })),
        }),
      });
      setBulkResult(res);
      if (res.createdCount > 0) {
        const msg = `Imported ${res.createdCount} draft product${res.createdCount === 1 ? '' : 's'}! Skipped ${res.skippedDuplicates.length} duplicate(s).`;
        setSuccessBanner(msg);
        onNotify(msg);
        setBulkRows([createEmptyBulkRow(bulkDefaultCatId, bulkDefaultPage)]);
        setBulkPasteText('');
        await loadOverview(true);
        onProductChanged?.();
      } else {
        setErrorBanner('No new products were saved. Review duplicate or validation notes below.');
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleLifecycleAction = async (prodId: number, action: 'approve' | 'publish' | 'archive') => {
    setActionBusyId(prodId);
    setErrorBanner('');
    try {
      await apiFetch(`/admin/products/${prodId}/${action}`, { method: 'POST', body: JSON.stringify({}) });
      onNotify(
        action === 'publish'
          ? isBn ? 'পণ্যটি লাইভ প্রকাশিত হয়েছে!' : 'Product published live!'
          : action === 'approve'
            ? isBn ? 'পণ্যটি অনুমোদিত হয়েছে।' : 'Product approved.'
            : isBn ? 'পণ্যটি আর্কাইভ হয়েছে।' : 'Product archived.'
      );
      await loadOverview(true);
      onProductChanged?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Unable to ${action} product.`);
    } finally {
      setActionBusyId(null);
    }
  };

  const handleRejectProduct = async (prodId: number) => {
    if (rejectReason.trim().length < 3) {
      setErrorBanner('Enter a clear rejection reason (at least 3 characters).');
      return;
    }
    setActionBusyId(prodId);
    setErrorBanner('');
    try {
      await apiFetch(`/admin/products/${prodId}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      setRejectingId(null);
      setRejectReason('');
      onNotify('Product rejected with feedback.');
      await loadOverview(true);
      onProductChanged?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to reject product.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDeleteProduct = async (prodId: number) => {
    setActionBusyId(prodId);
    setErrorBanner('');
    try {
      await apiFetch(`/admin/products/${prodId}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      onNotify(isBn ? 'পণ্যটি মুছে ফেলা হয়েছে।' : 'Product deleted.');
      await loadOverview(true);
      onProductChanged?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to delete product.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleSavePermissions = async () => {
    setPermBusy(true);
    setErrorBanner('');
    setSuccessBanner('');
    try {
      await apiFetch('/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({
          settings: {
            seller_product_upload_enabled: sellerUploadEnabled,
            product_require_admin_approval: requireAdminApproval,
          },
        }),
      });
      const msg = isBn
        ? 'আপলোড অনুমতি সফলভাবে সংরক্ষিত হয়েছে।'
        : 'Product upload permissions saved.';
      setSuccessBanner(msg);
      onNotify(msg);
      await loadOverview(true);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to update permissions.');
    } finally {
      setPermBusy(false);
    }
  };

  const filteredQueue = useMemo(() => {
    const list = overview?.products || [];
    const q = queueSearch.trim().toLowerCase();
    return list.filter((p) => {
      if (queueFilter !== 'all') {
        if (queueFilter === 'pending_review') {
          if (p.status !== 'pending_review' && p.status !== 'pending') return false;
        } else if (p.status !== queueFilter) {
          return false;
        }
      }
      if (queuePageFilter && String(p.fb_page_name || '').trim() !== queuePageFilter) {
        return false;
      }
      if (q) {
        const hay = `${p.name} ${p.brand} ${p.fb_page_name || ''} ${p.store_name || ''} ${p.category_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [overview?.products, queueFilter, queuePageFilter, queueSearch]);

  const inputCls =
    'w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-[#D0D5DD] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#101828] dark:text-slate-100 placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#1746A2]/25 focus:border-[#1746A2]';

  if (loading && !overview) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-8 flex items-center justify-center gap-3 text-sm text-[#667085]">
        <Loader2 className="w-5 h-5 animate-spin text-[#1746A2]" />
        <span>Loading Facebook Product Import Center...</span>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="font-display font-bold text-lg sm:text-xl text-[#0B1F3A] dark:text-white flex items-center gap-2">
              <Upload className="w-5 h-5 text-[#1746A2] shrink-0" />
              <span>{isBn ? 'ফেসবুক প্রোডাক্ট ইমপোর্ট সেন্টার' : 'Facebook Product Import Center'}</span>
            </h2>
            <p className="text-xs sm:text-sm text-[#475467] dark:text-slate-400">
              {isBn
                ? 'কোনো Meta API, App Secret বা Webhook ছাড়াই Android ফোন থেকে সরাসরি Facebook পোস্টের পণ্য Draft হিসেবে ইমপোর্ট করুন।'
                : 'Manual zero-budget Facebook-to-NEXORA importer built for Android. No Meta API, App Secret, Page Token, or Webhooks required.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenProductManager && (
              <button
                type="button"
                onClick={onOpenProductManager}
                className="min-h-[40px] px-3.5 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 text-xs font-semibold text-[#101828] dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Package className="w-4 h-4 text-[#1746A2]" />
                <span>{isBn ? 'সেন্ট্রাল প্রোডাক্ট ম্যানেজার' : 'Central Product Manager'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => loadOverview(false)}
              className="min-h-[40px] px-3 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-[#475467] dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* Live Stats Strip */}
        {overview && (
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
            {[
              { label: isBn ? 'মোট' : 'Total', val: overview.stats.total, cls: 'text-[#0B1F3A] dark:text-white' },
              { label: isBn ? 'খসড়া' : 'Draft', val: overview.stats.draft, cls: 'text-slate-700 dark:text-slate-300' },
              { label: isBn ? 'রিভিউ বাকি' : 'Pending', val: overview.stats.pending_review, cls: 'text-amber-700 dark:text-amber-400' },
              { label: isBn ? 'অনুমোদিত' : 'Approved', val: overview.stats.approved, cls: 'text-[#1746A2] dark:text-blue-400' },
              { label: isBn ? 'প্রকাশিত' : 'Published', val: overview.stats.published, cls: 'text-emerald-700 dark:text-emerald-400' },
              { label: isBn ? 'প্রত্যাখ্যাত' : 'Rejected', val: overview.stats.rejected, cls: 'text-red-700 dark:text-red-400' },
            ].map((s) => (
              <div key={s.label} className="rounded-xl bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 py-2 px-2">
                <div className={`text-base sm:text-lg font-bold tabular-nums ${s.cls}`}>{s.val}</div>
                <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">{s.label}</div>
              </div>
            ))}
          </div>
        )}

        {/* Touch-friendly Sub-Navigation */}
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 pt-1">
          {(
            [
              { id: 'single', label: editingProductId ? (isBn ? 'পণ্য এডিট' : 'Edit Product') : (isBn ? 'একক ইমপোর্ট' : 'Single Import'), icon: Plus },
              { id: 'bulk', label: isBn ? 'বাল্ক এন্ট্রি' : 'Bulk Entry', icon: Layers },
              { id: 'queue', label: `${isBn ? 'ইমপোর্ট কিউ' : 'Imported Queue'} (${overview?.stats.total || 0})`, icon: FileText },
              { id: 'permissions', label: isBn ? 'আপলোড অনুমতি' : 'Permissions', icon: ShieldCheck },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#1746A2] text-white shadow-xs'
                    : 'bg-[#F8FAFC] dark:bg-slate-800 text-[#344054] dark:text-slate-300 border border-[#E4E7EC] dark:border-slate-700 hover:border-[#1746A2]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline Feedback Banners */}
      {errorBanner && (
        <div className="rounded-xl border border-red-200 bg-red-50 dark:bg-red-950/30 dark:border-red-900 p-3.5 flex items-start justify-between gap-3 text-xs sm:text-sm text-red-700 dark:text-red-300">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorBanner}</span>
          </div>
          <button type="button" onClick={() => setErrorBanner('')} aria-label="Dismiss error" className="cursor-pointer p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successBanner && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-900 p-3.5 flex items-start justify-between gap-3 text-xs sm:text-sm text-emerald-700 dark:text-emerald-300">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successBanner}</span>
          </div>
          <button type="button" onClick={() => setSuccessBanner('')} aria-label="Dismiss message" className="cursor-pointer p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ==================== TAB 1: SINGLE MANUAL IMPORT / EDIT ==================== */}
      {subTab === 'single' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E4E7EC] dark:border-slate-800">
              <div>
                <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                  {editingProductId
                    ? isBn ? `পণ্য সম্পাদনা (#${editingProductId})` : `Editing Product #${editingProductId}`
                    : isBn ? 'নতুন Facebook পণ্য যোগ করুন' : 'Import Product from Facebook Post'}
                </h3>
                <p className="text-xs text-[#667085] dark:text-slate-400">
                  {isBn
                    ? 'প্রথমে Draft হিসেবে সেভ হবে। যাচাই করার পর Publish করুন।'
                    : 'Saves safely as Draft first. Review and approve before publishing live.'}
                </p>
              </div>
              {editingProductId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="min-h-[38px] px-3 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#475467] dark:text-slate-300 cursor-pointer"
                >
                  {isBn ? 'নতুন ফর্ম শুরু করুন' : 'Cancel Edit'}
                </button>
              )}
            </div>

            {/* Duplicate Live Warning */}
            {dupInfo?.duplicate && dupInfo.match && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 p-3.5 flex flex-wrap items-start justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    <p className="font-bold">Possible duplicate detected in NEXORA database</p>
                    <p className="mt-0.5">
                      Matches <strong>&ldquo;{dupInfo.match.name}&rdquo;</strong> ({formatBDT(dupInfo.match.selling_price)}, status: {dupInfo.match.status}) by{' '}
                      {dupInfo.match.reason === 'post_url'
                        ? 'Facebook Post URL'
                        : dupInfo.match.reason === 'name_and_store'
                          ? 'same name & store'
                          : 'same name, brand & price'}.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const existing = overview?.products.find((p) => p.id === dupInfo.match?.id);
                    if (existing) handleLoadProductForEdit(existing);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold cursor-pointer"
                >
                  Open Existing
                </button>
              </div>
            )}

            {/* Facebook Source Section */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#344054] dark:text-slate-200 mb-1.5">
                  {isBn ? 'Facebook পেজের নাম' : 'Facebook Page Name'}
                </label>
                <input
                  list="nexora-fb-pages-list"
                  value={fbPageName}
                  onChange={(e) => setFbPageName(e.target.value)}
                  placeholder="e.g. Gadget BD Official"
                  className={inputCls}
                />
                <datalist id="nexora-fb-pages-list">
                  {(overview?.pageNames || []).map((pg) => (
                    <option key={pg} value={pg} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#344054] dark:text-slate-200 mb-1.5 flex items-center justify-between">
                  <span>{isBn ? 'Facebook পোস্ট URL' : 'Facebook Post URL'}</span>
                  {dupChecking && <span className="text-[11px] text-[#1746A2] font-normal">Checking duplicates...</span>}
                </label>
                <input
                  type="url"
                  inputMode="url"
                  value={fbPostUrl}
                  onChange={(e) => setFbPostUrl(e.target.value)}
                  placeholder="https://facebook.com/page/posts/..."
                  className={inputCls}
                />
                {fbPostUrl.trim() && !safeExternalUrl(fbPostUrl.trim()) && (
                  <p className="text-[11px] text-red-600 mt-1">URL must start with https:// or http://</p>
                )}
              </div>
            </div>

            {/* Product Core Details */}
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#344054] dark:text-slate-200 mb-1.5">
                  {isBn ? 'পণ্যের নাম *' : 'Product Name *'}
                </label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Wireless Noise Cancelling Earbuds"
                  className={inputCls}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#344054] dark:text-slate-200 mb-1.5">
                    {isBn ? 'বিক্রয় মূল্য (BDT ৳) *' : 'Selling Price (BDT ৳) *'}
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    placeholder="e.g. 1500"
                    className={`${inputCls} tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#344054] dark:text-slate-200 mb-1.5">
                    {isBn ? 'ডিসকাউন্ট মূল্য (ঐচ্ছিক)' : 'Discount Price (Optional)'}
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    value={discountPrice}
                    onChange={(e) => setDiscountPrice(e.target.value)}
                    placeholder="e.g. 1250"
                    className={`${inputCls} tabular-nums`}
                  />
                  {priceStats.error && <p className="text-[11px] text-red-600 mt-1">{priceStats.error}</p>}
                  {!priceStats.error && priceStats.percent > 0 && (
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold mt-1 tabular-nums">
                      {priceStats.percent}% OFF · Final price: {formatBDT(priceStats.finalPrice)}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#344054] dark:text-slate-200 mb-1.5">
                    {isBn ? 'মজুদ / স্টক পরিমাণ *' : 'Available Stock *'}
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={stockQty}
                    onChange={(e) => setStockQty(e.target.value)}
                    placeholder="10"
                    className={`${inputCls} tabular-nums`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#344054] dark:text-slate-200 mb-1.5">
                    {isBn ? 'ক্যাটাগরি *' : 'Product Category *'}
                  </label>
                  <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputCls}>
                    <option value="">Select category...</option>
                    {(overview?.categories || []).map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#344054] dark:text-slate-200 mb-1.5">
                    {isBn ? 'সেলার / স্টোর' : 'Seller / Store'}
                  </label>
                  <select value={storeId} onChange={(e) => setStoreId(e.target.value)} className={inputCls}>
                    {(overview?.stores || []).map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.name} {s.status !== 'active' ? `(${s.status})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#344054] dark:text-slate-200 mb-1.5">
                    {isBn ? 'ব্র্যান্ড' : 'Brand'}
                  </label>
                  <input
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="Generic / Brand name"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#344054] dark:text-slate-200 mb-1.5">
                    {isBn ? 'পণ্যের অবস্থা' : 'Condition'}
                  </label>
                  <select
                    value={condition}
                    onChange={(e) => setCondition(e.target.value as 'new' | 'refurbished')}
                    className={inputCls}
                  >
                    <option value="new">{isBn ? 'নতুন (New)' : 'New'}</option>
                    <option value="refurbished">{isBn ? 'রিফার্বিশড (Refurbished)' : 'Refurbished'}</option>
                  </select>
                </div>
                <label className="flex items-center gap-3 min-h-[46px] px-3.5 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 cursor-pointer self-end text-xs font-semibold text-[#344054] dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={freeDelivery}
                    onChange={(e) => setFreeDelivery(e.target.checked)}
                    className="w-4 h-4 accent-[#1746A2]"
                  />
                  <span>{isBn ? 'ফ্রি ডেলিভারি' : 'Free Delivery'}</span>
                </label>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#344054] dark:text-slate-200 mb-1.5">
                  {isBn ? 'ভ্যারিয়েন্ট (কমা দিয়ে আলাদা করুন)' : 'Product Variants (comma separated)'}
                </label>
                <input
                  value={variantsText}
                  onChange={(e) => setVariantsText(e.target.value)}
                  placeholder="e.g. Black, White, Blue or M, L, XL"
                  className={inputCls}
                />
                {parsedVariants.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {parsedVariants.map((v) => (
                      <span
                        key={v}
                        className="px-2.5 py-1 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/40 text-[#1746A2] dark:text-blue-300 text-[11px] font-semibold border border-[#BFDBFE] dark:border-blue-800"
                      >
                        {v}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-semibold text-[#344054] dark:text-slate-200">
                    {isBn ? 'পণ্যের বিবরণ (Facebook পোস্টের লেখা পেস্ট করুন)' : 'Product Description (paste Facebook post text here)'}
                  </label>
                  <button
                    type="button"
                    disabled={aiBusy}
                    onClick={handleRunAiAssist}
                    className="min-h-[36px] px-3 rounded-lg bg-[#0B1F3A] hover:bg-[#1746A2] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {aiBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    <span>{aiBusy ? 'Organizing...' : isBn ? 'AI দিয়ে সাজান (EN + বাংলা)' : 'Improve with AI (EN + বাংলা)'}</span>
                  </button>
                </div>
                <textarea
                  rows={5}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Paste the raw Facebook post text, features, size, color, delivery note..."
                  className="w-full p-3.5 rounded-xl border border-[#D0D5DD] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#101828] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1746A2]/25 focus:border-[#1746A2]"
                />
              </div>

              {/* Optional AI Suggestions Drawer */}
              {aiResult && (
                <div className="rounded-2xl border border-[#BFDBFE] dark:border-blue-800 bg-[#F5F9FF] dark:bg-blue-950/25 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-[#0B1F3A] dark:text-blue-200 flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-[#1746A2]" />
                        <span>AI Merchandising Suggestions</span>
                      </h4>
                      <p className="text-[11px] text-[#475467] dark:text-slate-400">
                        Review before applying. AI never publishes products automatically.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleApplyAllAi}
                      className="min-h-[36px] px-3.5 rounded-lg bg-[#1746A2] text-white text-xs font-semibold cursor-pointer"
                    >
                      Apply All to Form
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 text-xs">
                    <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#E4E7EC] dark:border-slate-700 p-3 flex items-start justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#667085]">Improved Title</span>
                        <p className="font-semibold text-[#101828] dark:text-white mt-0.5">{aiResult.improvedTitle}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setName(aiResult.improvedTitle)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#EFF6FF] text-[#1746A2] font-semibold shrink-0 cursor-pointer"
                      >
                        Apply
                      </button>
                    </div>

                    {aiResult.suggestedCategoryId && (
                      <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#E4E7EC] dark:border-slate-700 p-3 flex items-center justify-between gap-2">
                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#667085]">Suggested Category</span>
                          <p className="font-semibold text-[#101828] dark:text-white mt-0.5 flex items-center gap-1">
                            <Tag className="w-3.5 h-3.5 text-[#1746A2]" />
                            {aiResult.suggestedCategoryName}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCategoryId(String(aiResult.suggestedCategoryId))}
                          className="px-2.5 py-1.5 rounded-lg bg-[#EFF6FF] text-[#1746A2] font-semibold shrink-0 cursor-pointer"
                        >
                          Apply
                        </button>
                      </div>
                    )}

                    <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#E4E7EC] dark:border-slate-700 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#667085]">Organized Description</span>
                        <button
                          type="button"
                          onClick={() => setDescription(aiResult.description)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#EFF6FF] text-[#1746A2] font-semibold cursor-pointer"
                        >
                          Apply
                        </button>
                      </div>
                      <p className="whitespace-pre-line text-[#344054] dark:text-slate-300 leading-relaxed">{aiResult.description}</p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#E4E7EC] dark:border-slate-700 p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#667085]">Short Summary (EN)</span>
                          <button
                            type="button"
                            onClick={() => navigator.clipboard?.writeText(aiResult.shortDescriptionEn).catch(() => {})}
                            className="text-[#1746A2] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" /> Copy
                          </button>
                        </div>
                        <p className="text-[#344054] dark:text-slate-300">{aiResult.shortDescriptionEn}</p>
                      </div>
                      <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#E4E7EC] dark:border-slate-700 p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#667085]">সংক্ষিপ্ত বিবরণ (বাংলা)</span>
                          <button
                            type="button"
                            onClick={() => navigator.clipboard?.writeText(aiResult.shortDescriptionBn).catch(() => {})}
                            className="text-[#1746A2] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" /> Copy
                          </button>
                        </div>
                        <p className="text-[#344054] dark:text-slate-300">{aiResult.shortDescriptionBn}</p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Android Gallery Image Upload */}
              <div className="pt-3 border-t border-[#E4E7EC] dark:border-slate-800">
                <ProductImageManager
                  images={images}
                  onChange={setImages}
                  productTitle={name.trim() || 'Facebook Import Product'}
                  onUploadingChange={setImagesUploading}
                  uploadEndpoint="/admin/upload-product-images"
                  compact
                />
              </div>
            </div>

            {/* Large Touch-Friendly Submit Actions */}
            <div className="pt-3 border-t border-[#E4E7EC] dark:border-slate-800 flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                className="min-h-[48px] px-4 rounded-xl border border-[#D0D5DD] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-[#101828] dark:text-slate-100 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Eye className="w-4 h-4 text-[#1746A2]" />
                <span>{isBn ? 'প্রিভিউ দেখুন' : 'Preview'}</span>
              </button>
              <button
                type="button"
                disabled={saving || imagesUploading}
                onClick={() => handleSaveSingle('draft')}
                className="flex-1 min-h-[48px] px-5 rounded-xl bg-[#1746A2] hover:bg-[#133A88] disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                <span>
                  {editingProductId
                    ? isBn ? 'আপডেট সংরক্ষণ (Draft)' : 'Save Changes (Draft)'
                    : isBn ? 'Draft হিসেবে সেভ করুন' : 'Save as Draft'}
                </span>
              </button>
              <button
                type="button"
                disabled={saving || imagesUploading}
                onClick={() => handleSaveSingle('pending_review')}
                className="min-h-[48px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>{isBn ? 'রিভিউতে পাঠান' : 'Submit for Review'}</span>
              </button>
            </div>
          </div>

          {/* Right Live Preview Card (Desktop sticky, Mobile below form) */}
          <div className="lg:col-span-4 space-y-4 lg:sticky lg:top-4">
            <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#667085] dark:text-slate-400">
                {isBn ? 'লাইভ প্রিভিউ' : 'Live Product Card Preview'}
              </h4>
              <div className="rounded-xl border border-[#E4E7EC] dark:border-slate-700 overflow-hidden bg-[#F8FAFC] dark:bg-slate-800">
                <div className="aspect-[4/3] bg-white dark:bg-slate-900 flex items-center justify-center relative">
                  {images[0] ? (
                    <img src={images[0]} alt={name || 'Preview'} className="w-full h-full object-cover" />
                  ) : (
                    <div className="text-center text-[#98A2B3] p-4">
                      <Upload className="w-8 h-8 mx-auto mb-1 opacity-60" />
                      <p className="text-xs">Upload photos from gallery</p>
                    </div>
                  )}
                  {priceStats.percent > 0 && (
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-red-600 text-white text-[11px] font-bold">
                      -{priceStats.percent}%
                    </span>
                  )}
                  {freeDelivery && (
                    <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-semibold">
                      Free Delivery
                    </span>
                  )}
                </div>
                <div className="p-3 space-y-1.5 bg-white dark:bg-slate-900">
                  <p className="text-[11px] font-semibold text-[#1746A2] dark:text-blue-400 truncate">
                    {selectedCategoryName || 'Category'} · {condition === 'refurbished' ? 'Refurbished' : 'New'}
                  </p>
                  <h5 className="text-sm font-bold text-[#0B1F3A] dark:text-white line-clamp-2 min-h-[2.5rem]">
                    {name.trim() || 'Product Name Preview'}
                  </h5>
                  <div className="flex items-baseline gap-2 tabular-nums">
                    <span className="text-base font-extrabold text-[#1746A2] dark:text-blue-400">
                      {priceStats.finalPrice > 0 ? formatBDT(priceStats.finalPrice) : '৳0'}
                    </span>
                    {priceStats.percent > 0 && (
                      <span className="text-xs text-[#98A2B3] line-through">{formatBDT(priceStats.selling)}</span>
                    )}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#667085] dark:text-slate-400 pt-1 border-t border-[#F2F4F7] dark:border-slate-800">
                    <span className="truncate">{selectedStoreName || 'Store'}</span>
                    <span className="tabular-nums font-medium">Stock: {Number(stockQty) || 0}</span>
                  </div>
                </div>
              </div>
              {fbPageName.trim() && (
                <p className="text-[11px] text-[#475467] dark:text-slate-400 flex items-center gap-1.5">
                  <span className="font-semibold">Source Page:</span> {fbPageName.trim()}
                </p>
              )}
              {safeExternalUrl(fbPostUrl) && (
                <a
                  href={safeExternalUrl(fbPostUrl)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-[#1746A2] hover:underline inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open Original Facebook Post</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: BULK PRODUCT ENTRY ==================== */}
      {subTab === 'bulk' && (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 sm:p-6 space-y-5">
          <div>
            <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
              {isBn ? 'একসাথে একাধিক পণ্য ইমপোর্ট (Draft)' : 'Bulk Facebook Product Entry'}
            </h3>
            <p className="text-xs text-[#667085] dark:text-slate-400 mt-0.5">
              Add up to 50 products per batch. Duplicates are automatically skipped, and all valid items are saved as Draft so you can add gallery photos and review before publishing.
            </p>
          </div>

          {/* Defaults */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700">
            <div>
              <label className="block text-[11px] font-semibold text-[#475467] dark:text-slate-300 mb-1">Default Facebook Page</label>
              <input value={bulkDefaultPage} onChange={(e) => setBulkDefaultPage(e.target.value)} placeholder="e.g. Gadget BD" className={inputCls} />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#475467] dark:text-slate-300 mb-1">Default Category</label>
              <select value={bulkDefaultCatId} onChange={(e) => setBulkDefaultCatId(e.target.value)} className={inputCls}>
                {(overview?.categories || []).map((c) => (
                  <option key={c.id} value={String(c.id)}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#475467] dark:text-slate-300 mb-1">Default Store</label>
              <select value={bulkDefaultStoreId} onChange={(e) => setBulkDefaultStoreId(e.target.value)} className={inputCls}>
                {(overview?.stores || []).map((s) => (
                  <option key={s.id} value={String(s.id)}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Quick Paste Parser */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#344054] dark:text-slate-200">
              Quick Paste (optional — one product per line separated by <code className="px-1 bg-slate-100 dark:bg-slate-800 rounded">|</code>)
            </label>
            <textarea
              rows={3}
              value={bulkPasteText}
              onChange={(e) => setBulkPasteText(e.target.value)}
              placeholder="Name | Price | DiscountPrice | Stock | Category | Brand | PageName | PostURL | Variants | Description"
              className="w-full p-3 rounded-xl border border-[#D0D5DD] dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs"
            />
            <button
              type="button"
              onClick={handleParseBulkPaste}
              className="min-h-[40px] px-4 rounded-xl border border-[#1746A2] text-[#1746A2] dark:text-blue-400 text-xs font-semibold cursor-pointer"
            >
              Parse Lines into Rows Below
            </button>
          </div>

          {/* Mobile-Friendly Card Rows */}
          <div className="space-y-3">
            {bulkRows.map((row, idx) => (
              <div key={row.key} className="rounded-xl border border-[#E4E7EC] dark:border-slate-700 p-3.5 space-y-3 bg-[#FCFDFF] dark:bg-slate-800/40">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#1746A2]">Product Row #{idx + 1}</span>
                  {bulkRows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setBulkRows((prev) => prev.filter((r) => r.key !== row.key))}
                      className="min-h-[34px] px-2.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <input
                    value={row.name}
                    onChange={(e) => setBulkRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, name: e.target.value } : r)))}
                    placeholder="Product Name *"
                    className={inputCls}
                  />
                  <input
                    type="number"
                    inputMode="numeric"
                    value={row.sellingPrice}
                    onChange={(e) => setBulkRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, sellingPrice: e.target.value } : r)))}
                    placeholder="Selling Price (৳) *"
                    className={inputCls}
                  />
                  <input
                    type="number"
                    inputMode="numeric"
                    value={row.discountPrice}
                    onChange={(e) => setBulkRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, discountPrice: e.target.value } : r)))}
                    placeholder="Discount Price (৳)"
                    className={inputCls}
                  />
                  <input
                    type="number"
                    inputMode="numeric"
                    value={row.stockQty}
                    onChange={(e) => setBulkRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, stockQty: e.target.value } : r)))}
                    placeholder="Stock"
                    className={inputCls}
                  />
                  <select
                    value={row.categoryId}
                    onChange={(e) => setBulkRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, categoryId: e.target.value } : r)))}
                    className={inputCls}
                  >
                    {(overview?.categories || []).map((c) => (
                      <option key={c.id} value={String(c.id)}>{c.name}</option>
                    ))}
                  </select>
                  <input
                    value={row.brand}
                    onChange={(e) => setBulkRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, brand: e.target.value } : r)))}
                    placeholder="Brand"
                    className={inputCls}
                  />
                  <input
                    value={row.fbPostUrl}
                    onChange={(e) => setBulkRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, fbPostUrl: e.target.value } : r)))}
                    placeholder="Facebook Post URL"
                    className={inputCls}
                  />
                  <input
                    value={row.variants}
                    onChange={(e) => setBulkRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, variants: e.target.value } : r)))}
                    placeholder="Variants (e.g. Black, White)"
                    className={inputCls}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={bulkRows.length >= 50}
              onClick={() => setBulkRows((prev) => [...prev, createEmptyBulkRow(bulkDefaultCatId, bulkDefaultPage)])}
              className="min-h-[48px] px-4 rounded-xl border border-[#D0D5DD] dark:border-slate-700 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add Another Row
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={handleBulkSubmit}
              className="flex-1 min-h-[48px] px-5 rounded-xl bg-[#1746A2] hover:bg-[#133A88] disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {bulkBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              <span>Save {bulkRows.filter((r) => r.name.trim()).length} Row(s) as Draft</span>
            </button>
          </div>

          {bulkResult && (
            <div className="rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/60 p-4 space-y-2 text-xs">
              <p className="font-bold text-[#0B1F3A] dark:text-white">
                Batch Summary: {bulkResult.createdCount} Saved · {bulkResult.skippedDuplicates.length} Duplicates Skipped · {bulkResult.errors.length} Errors
              </p>
              {bulkResult.skippedDuplicates.map((d) => (
                <p key={`dup-${d.rowIndex}-${d.name}`} className="text-amber-700 dark:text-amber-400">
                  Row #{d.rowIndex} ({d.name}): {d.reason}
                </p>
              ))}
              {bulkResult.errors.map((e) => (
                <p key={`err-${e.rowIndex}-${e.name}`} className="text-red-700 dark:text-red-400">
                  Row #{e.rowIndex} ({e.name}): {e.error}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: IMPORTED QUEUE ==================== */}
      {subTab === 'queue' && (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'all', label: `All (${overview?.stats.total || 0})` },
                { id: 'draft', label: `Draft (${overview?.stats.draft || 0})` },
                { id: 'pending_review', label: `Pending (${overview?.stats.pending_review || 0})` },
                { id: 'approved', label: `Approved (${overview?.stats.approved || 0})` },
                { id: 'published', label: `Published (${overview?.stats.published || 0})` },
                { id: 'rejected', label: `Rejected (${overview?.stats.rejected || 0})` },
              ] as const
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setQueueFilter(chip.id)}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold cursor-pointer ${
                  queueFilter === chip.id
                    ? 'bg-[#1746A2] text-white'
                    : 'bg-[#F8FAFC] dark:bg-slate-800 text-[#475467] dark:text-slate-300 border border-[#E4E7EC] dark:border-slate-700'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="relative sm:col-span-2">
              <Search className="w-4 h-4 text-[#98A2B3] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={queueSearch}
                onChange={(e) => setQueueSearch(e.target.value)}
                placeholder="Search imported products, brand, store..."
                className={`${inputCls} pl-10`}
              />
            </div>
            <select
              value={queuePageFilter}
              onChange={(e) => setQueuePageFilter(e.target.value)}
              className={inputCls}
            >
              <option value="">All Facebook Pages</option>
              {(overview?.pageNames || []).map((pg) => (
                <option key={pg} value={pg}>{pg}</option>
              ))}
            </select>
          </div>

          {filteredQueue.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D0D5DD] dark:border-slate-700 p-8 text-center space-y-2">
              <Package className="w-8 h-8 text-[#98A2B3] mx-auto" />
              <p className="text-sm font-semibold text-[#344054] dark:text-slate-200">No imported products match this filter.</p>
              <button
                type="button"
                onClick={() => setSubTab('single')}
                className="min-h-[42px] px-4 rounded-xl bg-[#1746A2] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Import First Product
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredQueue.map((prod) => {
                const postLink = safeExternalUrl(prod.fb_post_url);
                const finalPrice =
                  prod.discount_percent > 0
                    ? Math.max(1, Math.round(prod.selling_price * (1 - prod.discount_percent / 100)))
                    : prod.selling_price;
                const isBusy = actionBusyId === prod.id;
                return (
                  <div
                    key={prod.id}
                    className="rounded-2xl border border-[#E4E7EC] dark:border-slate-700 p-3.5 sm:p-4 bg-[#FCFDFF] dark:bg-slate-800/40 space-y-3"
                  >
                    <div className="flex gap-3">
                      <div className="w-20 h-20 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0 border border-[#E4E7EC] dark:border-slate-700">
                        <ProductVisual
                          imageUrl={prod.image_url}
                          title={prod.name}
                          categorySlug={prod.category_slug}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${statusBadgeCls(prod.status)}`}>
                            {prod.status.replace('_', ' ')}
                          </span>
                          {prod.fb_page_name && (
                            <span className="text-[11px] font-semibold text-[#1746A2] dark:text-blue-400 truncate">
                              FB: {prod.fb_page_name}
                            </span>
                          )}
                        </div>
                        <h4 className="font-bold text-sm text-[#0B1F3A] dark:text-white line-clamp-2">{prod.name}</h4>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#475467] dark:text-slate-300 tabular-nums">
                          <span className="font-bold text-[#1746A2] dark:text-blue-400">{formatBDT(finalPrice)}</span>
                          {prod.discount_percent > 0 && (
                            <span className="line-through text-[#98A2B3]">{formatBDT(prod.selling_price)} (-{prod.discount_percent}%)</span>
                          )}
                          <span>Stock: {prod.stock_qty}</span>
                          <span>{prod.category_name}</span>
                          <span className="inline-flex items-center gap-1">
                            <StoreIcon className="w-3 h-3" /> {prod.store_name}
                          </span>
                        </div>
                        {postLink && (
                          <a
                            href={postLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] font-semibold text-[#1746A2] hover:underline inline-flex items-center gap-1"
                          >
                            <ExternalLink className="w-3 h-3" /> Facebook Post
                          </a>
                        )}
                      </div>
                    </div>

                    {rejectingId === prod.id && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[#E4E7EC] dark:border-slate-700">
                        <input
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Reason for rejection..."
                          className={inputCls}
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRejectProduct(prod.id)}
                            className="min-h-[44px] px-4 rounded-xl bg-red-600 text-white text-xs font-bold cursor-pointer"
                          >
                            Confirm Reject
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingId(null);
                              setRejectReason('');
                            }}
                            className="min-h-[44px] px-3 rounded-xl border border-[#D0D5DD] dark:border-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E4E7EC] dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => handleLoadProductForEdit(prod)}
                        className="min-h-[38px] px-3 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[#1746A2]" /> Edit
                      </button>
                      {prod.status !== 'approved' && prod.status !== 'published' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleLifecycleAction(prod.id, 'approve')}
                          className="min-h-[38px] px-3 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          Approve
                        </button>
                      )}
                      {prod.status !== 'published' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleLifecycleAction(prod.id, 'publish')}
                          className="min-h-[38px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          Publish Live
                        </button>
                      )}
                      {prod.status !== 'rejected' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setRejectingId(prod.id);
                            setRejectReason('');
                          }}
                          className="min-h-[38px] px-3 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-xs font-semibold cursor-pointer"
                        >
                          Reject
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleLifecycleAction(prod.id, 'archive')}
                        className="min-h-[38px] px-3 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Archive className="w-3.5 h-3.5" /> Archive
                      </button>
                      {confirmDeleteId === prod.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeleteProduct(prod.id)}
                            className="min-h-[38px] px-3 rounded-lg bg-red-600 text-white text-xs font-bold cursor-pointer"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[38px] px-2.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 text-xs font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(prod.id)}
                          className="min-h-[38px] px-3 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Delete
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 4: UPLOAD PERMISSIONS ==================== */}
      {subTab === 'permissions' && (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 sm:p-6 space-y-5 max-w-2xl">
          <div>
            <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#1746A2]" />
              <span>Product Upload & Approval Permissions</span>
            </h3>
            <p className="text-xs text-[#667085] dark:text-slate-400 mt-1">
              Admin always has full upload and publishing control. Manage seller upload permissions below.
            </p>
          </div>

          <div className="space-y-3">
            <label className="flex items-start gap-3 p-4 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={sellerUploadEnabled}
                onChange={(e) => setSellerUploadEnabled(e.target.checked)}
                className="w-5 h-5 mt-0.5 accent-[#1746A2]"
              />
              <div>
                <p className="text-sm font-bold text-[#0B1F3A] dark:text-white">Allow Authorized Sellers to Upload Products</p>
                <p className="text-xs text-[#667085] dark:text-slate-400 mt-0.5">
                  When disabled, active sellers can view and manage existing listings, but new product creation and image uploads are paused server-side.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-3 p-4 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={requireAdminApproval}
                onChange={(e) => setRequireAdminApproval(e.target.checked)}
                className="w-5 h-5 mt-0.5 accent-[#1746A2]"
              />
              <div>
                <p className="text-sm font-bold text-[#0B1F3A] dark:text-white">Require Admin Approval Before Publishing</p>
                <p className="text-xs text-[#667085] dark:text-slate-400 mt-0.5">
                  Keeps all seller submissions in Pending Review until an Administrator approves or publishes them.
                </p>
              </div>
            </label>
          </div>

          <div className="rounded-xl bg-[#EFF6FF] dark:bg-blue-950/30 border border-[#BFDBFE] dark:border-blue-800 p-3.5 text-xs text-[#1746A2] dark:text-blue-200">
            Manual Facebook Product Import Center works completely offline from Meta APIs — zero budget, no App ID, no App Secret, no Page Access Token, and no Webhooks needed.
          </div>

          <button
            type="button"
            disabled={permBusy}
            onClick={handleSavePermissions}
            className="min-h-[48px] px-6 rounded-xl bg-[#1746A2] hover:bg-[#133A88] disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {permBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            <span>Save Permission Settings</span>
          </button>
        </div>
      )}

      {/* Full Preview Modal */}
      {previewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 border border-[#E4E7EC] dark:border-slate-700"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">Pre-Publish Product Preview</h4>
              <button type="button" onClick={() => setPreviewOpen(false)} className="w-9 h-9 rounded-lg border border-[#E4E7EC] dark:border-slate-700 flex items-center justify-center cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="aspect-[4/3] rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 flex items-center justify-center">
              {images[0] ? (
                <img src={images[0]} alt={name || 'Preview'} className="w-full h-full object-cover" />
              ) : (
                <span className="text-xs text-[#98A2B3]">No image uploaded yet</span>
              )}
            </div>
            {images.length > 1 && (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {images.map((u, i) => (
                  <img key={`${u}-${i}`} src={u} alt={`Thumb ${i + 1}`} className="w-14 h-14 rounded-lg object-cover border border-[#E4E7EC]" />
                ))}
              </div>
            )}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[#1746A2]">{selectedCategoryName || 'Category'} · {brand || 'Generic'}</p>
              <h5 className="font-bold text-lg text-[#0B1F3A] dark:text-white">{name.trim() || 'Untitled Product'}</h5>
              <div className="flex items-baseline gap-2.5 tabular-nums">
                <span className="text-xl font-extrabold text-[#1746A2]">{priceStats.finalPrice > 0 ? formatBDT(priceStats.finalPrice) : '৳0'}</span>
                {priceStats.percent > 0 && (
                  <>
                    <span className="text-sm text-[#98A2B3] line-through">{formatBDT(priceStats.selling)}</span>
                    <span className="px-2 py-0.5 rounded-md bg-red-100 text-red-700 text-xs font-bold">-{priceStats.percent}%</span>
                  </>
                )}
              </div>
              <p className="text-xs text-[#475467] dark:text-slate-300">
                Stock: {stockQty || 0} · Condition: {condition === 'refurbished' ? 'Refurbished' : 'New'} · Store: {selectedStoreName || 'NEXORA'}
              </p>
              {parsedVariants.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {parsedVariants.map((v) => (
                    <span key={v} className="px-2.5 py-1 rounded-lg bg-[#F2F4F7] dark:bg-slate-800 text-xs font-medium">{v}</span>
                  ))}
                </div>
              )}
              <p className="text-sm text-[#344054] dark:text-slate-300 whitespace-pre-line pt-2 border-t border-[#E4E7EC] dark:border-slate-800">
                {description.trim() || 'No description entered yet.'}
              </p>
            </div>
            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="flex-1 min-h-[46px] rounded-xl border border-[#D0D5DD] dark:border-slate-700 text-sm font-semibold cursor-pointer"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewOpen(false);
                  handleSaveSingle('draft');
                }}
                className="flex-1 min-h-[46px] rounded-xl bg-[#1746A2] text-white text-sm font-bold cursor-pointer"
              >
                Save as Draft
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
