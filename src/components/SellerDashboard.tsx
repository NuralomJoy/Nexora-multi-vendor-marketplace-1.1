import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  BarChart3,
  Bell,
  Boxes,
  CheckCheck,
  Crown,
  DollarSign,
  Download,
  Eye,
  FileDown,
  LayoutDashboard,
  LifeBuoy,
  Loader2,
  MessageSquare,
  Package,
  Paperclip,
  Pencil,
  PlusCircle,
  Receipt,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Store as StoreIcon,
  Trash2,
  Trophy,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import type {
  Category,
  CustomerNotification,
  OrderItem,
  OrderReceiptData,
  Payout,
  Product,
  ProductAssistantOutput,
  Review,
  SellerAnalyticsResponse,
  SellerFinancials,
  SellerOrderNotificationMeta,
  SellerWalletSummary,
  SiteSettings,
  Store,
  SupportTicket,
  SupportTicketMessage,
  User,
} from '../types.ts';
import {
  apiFetch,
  BD_DIVISIONS,
  fetchAuthorizedBlobUrl,
  formatBDT,
  getAuthToken,
  getDistrictsForDivision,
  getGuestSessionId,
} from '../lib/api.ts';
import { type AppLanguage, localizeStatus } from '../lib/i18n.ts';
import { realtimeClient } from '../lib/realtime.ts';
import { downloadOrderReceiptPdf } from '../lib/receiptPdf.ts';
import { ProductImageManager } from './ProductImageManager.tsx';
import { ProductVisual } from './ProductVisual.tsx';

const SellerRankRewardsPanel = React.lazy(() =>
  import('./SellerRankRewardsPanel.tsx').then((m) => ({ default: m.SellerRankRewardsPanel }))
);
const SellerAiSupportPanel = React.lazy(() =>
  import('./SellerAiSupportPanel.tsx').then((m) => ({ default: m.SellerAiSupportPanel }))
);
const CustomerPremiumPanel = React.lazy(() =>
  import('./CustomerPremiumPanel.tsx').then((m) => ({ default: m.CustomerPremiumPanel }))
);

function parseSellerGallery(p: Product): string[] {
  try {
    const parsed = JSON.parse(p.gallery_json || '[]');
    if (Array.isArray(parsed)) {
      const clean = parsed.map((u) => String(u || '').trim()).filter(Boolean);
      if (clean.length > 0) return clean;
    }
  } catch {
    // ignore malformed json
  }
  return p.image_url ? [p.image_url] : [];
}

function parseSellerVariantsText(p: Product): string {
  try {
    const parsed = JSON.parse(p.variants_json || '[]');
    if (Array.isArray(parsed)) {
      return parsed.map((v) => String(v || '').trim()).filter(Boolean).join(', ');
    }
  } catch {
    // ignore malformed json
  }
  return '';
}

const CURATED_SUBCATEGORIES: Array<{ match: RegExp; items: string[] }> = [
  { match: /mobile|phone|smartphone/i, items: ['Smartphones', 'Feature Phones', 'Chargers & Adapters', 'Power Banks', 'Screen Protectors', 'Phone Cases', 'Wireless Earbuds'] },
  { match: /computer|laptop|pc|gaming/i, items: ['Laptops', 'Desktop PCs', 'Monitors', 'Keyboards & Mice', 'SSD & Storage', 'Networking & Routers', 'Printers'] },
  { match: /electronic|audio|tv|camera|gadget|accessor/i, items: ['Wireless Earbuds', 'Smartwatches', 'Bluetooth Speakers', 'Headphones', 'Cameras & Lenses', 'Smart TVs', 'Cables & Hubs'] },
  { match: /men|shirt|panjabi/i, items: ['Shirts', 'T-Shirts', 'Panjabi', 'Jeans & Trousers', 'Formal Wear', 'Sneakers', 'Watches & Belts'] },
  { match: /women|saree|salwar|kurti|dress/i, items: ['Sarees', 'Salwar Kameez', 'Kurtis & Tops', 'Abayas & Hijabs', 'Handbags', 'Heels & Flats', 'Western Wear'] },
  { match: /fashion|cloth|apparel|shoe|footwear|bag|watch|jewel|kid|baby/i, items: ['Tops & Shirts', 'Bottoms', 'Footwear', 'Bags & Backpacks', 'Watches', 'Jewelry', 'Accessories'] },
  { match: /home|living|furniture|decor|kitchen|appliance/i, items: ['Kitchen Appliances', 'Cookware', 'Bedsheets & Bedding', 'Lighting & Lamps', 'Home Decor', 'Storage & Organizers', 'Fans & Air Coolers'] },
  { match: /beauty|skin|personal|hair|fragrance|makeup|cosmetic/i, items: ['Skincare & Serums', 'Face Wash & Cleansers', 'Sunscreen', 'Makeup & Lipsticks', 'Hair Care', 'Perfumes & Attar', 'Grooming Kits'] },
  { match: /grocery|food|beverage|tea|spice|rice|oil|organic/i, items: ['Rice & Grains', 'Cooking Oil', 'Spices & Masala', 'Tea & Coffee', 'Snacks & Biscuits', 'Organic Honey', 'Beverages'] },
];

interface HierarchicalCategoryOption {
  cat: Category;
  depth: number;
  label: string;
  isHidden: boolean;
}

function buildHierarchicalCategoryOptions(allCats: Category[], preserveId?: number | null): HierarchicalCategoryOption[] {
  const uniqueById = new Map<number, Category>();
  for (const c of allCats) {
    if (c && Number.isInteger(c.id) && c.id > 0 && !uniqueById.has(c.id)) {
      uniqueById.set(c.id, c);
    }
  }
  const eligible = Array.from(uniqueById.values()).filter(
    (c) => c.is_visible !== 0 || (preserveId != null && c.id === preserveId)
  );
  const eligibleIds = new Set(eligible.map((c) => c.id));
  const childrenByParent = new Map<number | null, Category[]>();
  for (const c of eligible) {
    const parentKey = c.parent_id != null && c.parent_id !== c.id && eligibleIds.has(c.parent_id) ? c.parent_id : null;
    const list = childrenByParent.get(parentKey) || [];
    list.push(c);
    childrenByParent.set(parentKey, list);
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name));
  }

  const ordered: HierarchicalCategoryOption[] = [];
  const visited = new Set<number>();
  const walk = (parentId: number | null, depth: number) => {
    const list = childrenByParent.get(parentId) || [];
    for (const c of list) {
      if (visited.has(c.id)) continue;
      visited.add(c.id);
      const isHidden = c.is_visible === 0;
      const prefix = depth > 0 ? `${'\u00A0\u00A0'.repeat(depth)}↳ ` : '';
      ordered.push({
        cat: c,
        depth,
        label: `${prefix}${c.name}${isHidden ? ' (Hidden)' : ''}`,
        isHidden,
      });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  // Catch any orphaned cycle nodes just in case
  for (const c of eligible) {
    if (!visited.has(c.id)) {
      ordered.push({
        cat: c,
        depth: 0,
        label: `${c.name}${c.is_visible === 0 ? ' (Hidden)' : ''}`,
        isHidden: c.is_visible === 0,
      });
    }
  }
  return ordered;
}

function getSubcategorySuggestions(selectedCatId: number, allCats: Category[]): string[] {
  const seen = new Set<string>();
  const results: string[] = [];
  const add = (val: string) => {
    const trimmed = val.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    results.push(trimmed);
  };

  const selected = allCats.find((c) => c.id === selectedCatId);
  if (selected) {
    const parent = selected.parent_id ? allCats.find((c) => c.id === selected.parent_id) : undefined;
    // Suggest direct visible child categories from DB
    for (const c of allCats) {
      if (c.is_visible !== 0 && c.parent_id === selected.id) {
        add(c.name);
      }
    }
    // Suggest curated subcategories matching category or parent name/slug
    const haystack = `${selected.name} ${selected.slug} ${parent?.name || ''} ${parent?.slug || ''}`;
    for (const group of CURATED_SUBCATEGORIES) {
      if (group.match.test(haystack)) {
        for (const item of group.items) add(item);
      }
    }
  }
  return results.slice(0, 14);
}


interface SellerDashboardProps {
  user: User;
  categories: Category[];
  settings?: SiteSettings;
  lang?: AppLanguage;
  onBackToStorefront: () => void;
  onRefreshCatalog: () => void;
  onUserUpdated?: (user: User) => void;
}

type SellerTab =
  | 'overview'
  | 'profile'
  | 'products'
  | 'add-product'
  | 'inventory'
  | 'orders'
  | 'analytics'
  | 'commissions'
  | 'payouts'
  | 'reviews'
  | 'ranking-rewards'
  | 'premium'
  | 'ai-support'
  | 'support-tickets'
  | 'notifications';

export function SellerDashboard({
  user,
  categories,
  settings,
  lang = 'bn',
  onBackToStorefront,
  onRefreshCatalog,
  onUserUpdated,
}: SellerDashboardProps) {
  const commissionPct = Math.round(Number(settings?.platform_commission_rate ?? 0.1) * 100);
  const sellerSharePct = Math.max(0, 100 - commissionPct);
  const minWithdrawal = Math.max(50, Number(settings?.seller_min_withdrawal ?? 500));
  const maxProducts = Math.max(1, Number(settings?.seller_max_products ?? 500));
  const lowStockThreshold = Math.max(0, Number(settings?.product_low_stock_threshold ?? 5));
  const siteName = settings?.site_name || 'NEXORA';
  const [tab, setTab] = useState<SellerTab>('overview');
  const [loading, setLoading] = useState(true);
  const [store, setStore] = useState<Store | null>(null);
  const [financials, setFinancials] = useState<SellerFinancials | null>(null);
  const [wallet, setWallet] = useState<SellerWalletSummary | null>(null);
  const [ledger, setLedger] = useState<Array<{
    id: number;
    entry_type: string;
    order_number?: string;
    amount: number;
    balance_after: number;
    note: string;
    created_at: string;
  }>>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [notifications, setNotifications] = useState<CustomerNotification[]>([]);
  const [topProducts, setTopProducts] = useState<Array<{ id: number; name: string; category_name: string; selling_price: number; stock_qty: number; rating_avg: number; units_sold: number; net_revenue: number }>>([]);
  const [toast, setToast] = useState('');
  const [downloadingOrderId, setDownloadingOrderId] = useState<number | null>(null);
  const [sellerProdPage, setSellerProdPage] = useState(1);
  const [sellerOrderPage, setSellerOrderPage] = useState(1);
  const SELLER_PAGE_SIZE = 25;

  // Store profile & customization state
  const [storeName, setStoreName] = useState('');
  const [storeDesc, setStoreDesc] = useState('');
  const [storeDiv, setStoreDiv] = useState('Dhaka');
  const [storeDistrict, setStoreDistrict] = useState('Dhaka');
  const [storeTagline, setStoreTagline] = useState('');
  const [storeAccent, setStoreAccent] = useState('#1746A2');
  const [storeBannerUrl, setStoreBannerUrl] = useState('');
  const [storeLogoUrl, setStoreLogoUrl] = useState('');
  const [uploadingStoreAsset, setUploadingStoreAsset] = useState<'banner' | 'logo' | null>(null);
  const [businessDocRef, setBusinessDocRef] = useState('');
  const [verificationNote, setVerificationNote] = useState('');

  // Seller analytics & CSV state
  const [analyticsDays, setAnalyticsDays] = useState(30);
  const [analytics, setAnalytics] = useState<SellerAnalyticsResponse | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);
  const [fulfillmentDrafts, setFulfillmentDrafts] = useState<Record<number, { status: string; courier: string; tracking: string }>>({});
  const [savingFulfillmentId, setSavingFulfillmentId] = useState<number | null>(null);

  // Add Product state
  const [pName, setPName] = useState('');
  const [pBrand, setPBrand] = useState('');
  const [pCatId, setPCatId] = useState<number>(categories[0]?.id || 1);
  const [pSubcat, setPSubcat] = useState('');
  const [pVariants, setPVariants] = useState('');
  const [pRefPrice, setPRefPrice] = useState('1000');
  const [pApply50, setPApply50] = useState(true);
  const [pCustomPrice, setPCustomPrice] = useState('1050');
  const [pStock, setPStock] = useState('25');
  const [pCondition, setPCondition] = useState<'new' | 'refurbished'>('new');
  const [pFreeDelivery, setPFreeDelivery] = useState(false);
  const [pDesc, setPDesc] = useState('');
  const [pSeoTitle, setPSeoTitle] = useState('');
  const [pSeoDesc, setPSeoDesc] = useState('');
  const [pImages, setPImages] = useState<string[]>([]);
  const [pUploading, setPUploading] = useState(false);
  const [pAiBusy, setPAiBusy] = useState(false);
  const [pSubmitMode, setPSubmitMode] = useState<'pending_review' | 'draft'>('pending_review');

  // Product list filter & quick status busy state
  const [prodStatusFilter, setProdStatusFilter] = useState<'all' | 'pending_review' | 'draft' | 'approved' | 'published' | 'rejected' | 'archived'>('all');
  const [prodBusyId, setProdBusyId] = useState<number | null>(null);

  // Payout request state (bKash / Bank Transfer)
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'bkash' | 'nagad' | 'rocket' | 'bank'>('bkash');
  const [payDetails, setPayDetails] = useState('');

  // Full Product Edit state
  const [editingProdId, setEditingProdId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editBrand, setEditBrand] = useState('');
  const [editCatId, setEditCatId] = useState<number>(categories[0]?.id || 1);
  const [editSubcat, setEditSubcat] = useState('');
  const [editVariants, setEditVariants] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editSeoTitle, setEditSeoTitle] = useState('');
  const [editSeoDesc, setEditSeoDesc] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editDiscount, setEditDiscount] = useState('');
  const [editStock, setEditStock] = useState('');
  const [editCondition, setEditCondition] = useState<'new' | 'refurbished'>('new');
  const [editFreeDelivery, setEditFreeDelivery] = useState(false);
  const [editImages, setEditImages] = useState<string[]>([]);
  const [editUploading, setEditUploading] = useState(false);
  const [editAiBusy, setEditAiBusy] = useState(false);
  const [editResubmitFlag, setEditResubmitFlag] = useState(true);

  // Exact Inventory stock edit state
  const [stockEdits, setStockEdits] = useState<Record<number, string>>({});

  // Seller Support Ticket state
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [ticketCategory, setTicketCategory] = useState('Seller');
  const [ticketPriority, setTicketPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketAttachmentUrl, setTicketAttachmentUrl] = useState('');
  const [ticketAttachmentPreview, setTicketAttachmentPreview] = useState('');
  const [uploadingTicketAttach, setUploadingTicketAttach] = useState(false);
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [activeTicket, setActiveTicket] = useState<SupportTicket | null>(null);
  const [ticketMessages, setTicketMessages] = useState<SupportTicketMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [replyMessage, setReplyMessage] = useState('');
  const [replyAttachmentUrl, setReplyAttachmentUrl] = useState('');
  const [replyAttachmentPreview, setReplyAttachmentPreview] = useState('');
  const [uploadingReplyAttach, setUploadingReplyAttach] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [previewModal, setPreviewModal] = useState<{ title: string; objectUrl: string; loading: boolean; error?: string } | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const refreshCurrentUser = useCallback(async () => {
    if (!onUserUpdated) return;
    try {
      const me = await apiFetch<{ user: User | null }>('/auth/me');
      if (me?.user) onUserUpdated(me.user);
    } catch {
      // ignore transient refresh failure
    }
  }, [onUserUpdated]);

  const loadSellerTickets = useCallback(async () => {
    setLoadingTickets(true);
    try {
      const res = await apiFetch<{ tickets: SupportTicket[] }>('/support/tickets/my');
      setTickets(res.tickets || []);
    } catch {
      // keep previous tickets
    } finally {
      setLoadingTickets(false);
    }
  }, []);

  const handleUploadTicketAttachment = async (file: File, target: 'new' | 'reply') => {
    if (!file.type.startsWith('image/')) {
      notify('Please select a PNG, JPG, WebP, or AVIF screenshot.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      notify('Attachment must be under 4 MB.');
      return;
    }
    if (target === 'new') setUploadingTicketAttach(true);
    else setUploadingReplyAttach(true);
    try {
      const form = new FormData();
      form.append('attachment', file);
      const token = getAuthToken();
      const guestId = getGuestSessionId();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (guestId) headers['X-Guest-Id'] = guestId;
      const resp = await fetch('/api/support/upload-attachment', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: form,
      });
      const json = (await resp.json().catch(() => ({}))) as { url?: string; previewUrl?: string; error?: string };
      if (!resp.ok || !json.url) {
        throw new Error(json.error || 'Failed to upload screenshot.');
      }
      if (target === 'new') {
        setTicketAttachmentUrl(json.url);
        setTicketAttachmentPreview(json.previewUrl || '');
      } else {
        setReplyAttachmentUrl(json.url);
        setReplyAttachmentPreview(json.previewUrl || '');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to upload attachment.');
    } finally {
      if (target === 'new') setUploadingTicketAttach(false);
      else setUploadingReplyAttach(false);
    }
  };

  const handleOpenAttachmentPreview = async (url: string, title: string) => {
    setPreviewModal({ title, objectUrl: '', loading: true });
    try {
      const { objectUrl } = await fetchAuthorizedBlobUrl(url);
      setPreviewModal({ title, objectUrl, loading: false });
    } catch (err) {
      setPreviewModal({
        title,
        objectUrl: '',
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to load attachment.',
      });
    }
  };

  const handleSubmitSellerTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketSubject.trim() || !ticketMessage.trim()) return;
    setSubmittingTicket(true);
    try {
      const res = await apiFetch<{ ticket?: SupportTicket }>('/support/tickets', {
        method: 'POST',
        body: JSON.stringify({
          customerName: store?.name || user.name,
          customerEmail: user.email,
          customerPhone: user.phone || '',
          category: ticketCategory,
          priority: ticketPriority,
          subject: ticketSubject.trim(),
          message: ticketMessage.trim(),
          attachmentUrl: ticketAttachmentUrl,
        }),
      });
      setTicketSubject('');
      setTicketMessage('');
      setTicketAttachmentUrl('');
      setTicketAttachmentPreview('');
      notify(
        lang === 'bn'
          ? `সাপোর্ট টিকেট (${res.ticket?.ticket_code || 'Created'}) জমা হয়েছে।`
          : `Support ticket (${res.ticket?.ticket_code || 'Created'}) submitted.`
      );
      await loadSellerTickets();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to submit support ticket.');
    } finally {
      setSubmittingTicket(false);
    }
  };

  const handleOpenTicketThread = async (ticket: SupportTicket) => {
    setActiveTicket(ticket);
    setLoadingThread(true);
    setReplyMessage('');
    setReplyAttachmentUrl('');
    setReplyAttachmentPreview('');
    try {
      const res = await apiFetch<{ ticket: SupportTicket; messages: SupportTicketMessage[] }>(
        `/support/tickets/${ticket.id}/messages`
      );
      setActiveTicket(res.ticket);
      setTicketMessages(res.messages || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load ticket thread.');
    } finally {
      setLoadingThread(false);
    }
  };

  const handleSendSellerTicketReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !replyMessage.trim()) return;
    setSendingReply(true);
    try {
      const res = await apiFetch<{ ticket: SupportTicket; messages: SupportTicketMessage[] }>(
        `/support/tickets/${activeTicket.id}/reply`,
        {
          method: 'POST',
          body: JSON.stringify({
            message: replyMessage.trim(),
            attachmentUrl: replyAttachmentUrl,
          }),
        }
      );
      setActiveTicket(res.ticket);
      setTicketMessages(res.messages || []);
      setReplyMessage('');
      setReplyAttachmentUrl('');
      setReplyAttachmentPreview('');
      await loadSellerTickets();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to send reply.');
    } finally {
      setSendingReply(false);
    }
  };

  const handleDownloadSellerReceipt = async (orderId: number) => {
    setDownloadingOrderId(orderId);
    try {
      const res = await apiFetch<{ receipt: OrderReceiptData }>(`/seller/orders/${orderId}/receipt`);
      await downloadOrderReceiptPdf(res.receipt);
      notify(lang === 'bn' ? 'অর্ডার রসিদ (.PDF) ডাউনলোড হয়েছে।' : 'Seller order receipt (.PDF) downloaded.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to generate order receipt PDF.');
    } finally {
      setDownloadingOrderId(null);
    }
  };

  const handleMarkNotificationsRead = async (notificationId?: number) => {
    try {
      await apiFetch('/notifications/read', {
        method: 'POST',
        body: JSON.stringify(notificationId ? { notificationId } : {}),
      });
      setNotifications((prev) =>
        prev.map((n) => (notificationId && n.id !== notificationId ? n : { ...n, is_read: 1 }))
      );
    } catch {
      // ignore transient error
    }
  };

  const loadDashboard = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiFetch<{
        store: Store;
        financials: SellerFinancials;
        wallet?: SellerWalletSummary | null;
        ledger?: typeof ledger;
        products: Product[];
        orders: OrderItem[];
        payouts: Payout[];
        reviews: Review[];
        notifications: typeof notifications;
        topProducts: typeof topProducts;
      }>('/seller/dashboard');
      setStore(res.store);
      setFinancials(res.financials);
      setWallet(res.wallet ?? null);
      setLedger(res.ledger || []);
      setProducts(res.products);
      setOrders(res.orders);
      setPayouts(res.payouts);
      setReviews(res.reviews);
      setNotifications(res.notifications);
      setTopProducts(res.topProducts);

      if (!silent) {
        setStoreName(res.store.name);
        setStoreDesc(res.store.description);
        setStoreDiv(res.store.division);
        setStoreDistrict(res.store.district || res.store.division);
        setStoreTagline(res.store.tagline || '');
        setStoreAccent(res.store.accent_color || '#1746A2');
        setStoreBannerUrl(res.store.banner_url || '');
        setStoreLogoUrl(res.store.logo_url || '');
        setBusinessDocRef(res.store.business_doc_ref || '');
        setVerificationNote(res.store.verification_note || '');
      }
    } catch (err) {
      if (!silent) {
        notify(err instanceof Error ? err.message : lang === 'bn' ? 'সেলার ড্যাশবোর্ড লোড করা যায়নি।' : 'Unable to load seller dashboard.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const addCategoryOptions = useMemo(() => buildHierarchicalCategoryOptions(categories), [categories]);
  const editingOriginalCatId = useMemo(
    () => (editingProdId != null ? products.find((p) => p.id === editingProdId)?.category_id ?? null : null),
    [editingProdId, products]
  );
  const editCategoryOptions = useMemo(
    () => buildHierarchicalCategoryOptions(categories, editingOriginalCatId),
    [categories, editingOriginalCatId]
  );
  const addSubcategorySuggestions = useMemo(
    () => getSubcategorySuggestions(pCatId, categories),
    [pCatId, categories]
  );
  const editSubcategorySuggestions = useMemo(
    () => getSubcategorySuggestions(editCatId, categories),
    [editCatId, categories]
  );

  useEffect(() => {
    if (addCategoryOptions.length > 0 && !addCategoryOptions.some((opt) => opt.cat.id === pCatId)) {
      setPCatId(addCategoryOptions[0].cat.id);
    }
  }, [addCategoryOptions, pCatId]);

  useEffect(() => {
    loadDashboard(false);
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = realtimeClient.subscribe((msg) => {
      if (
        msg.type === 'order:changed' ||
        msg.type === 'product:updated' ||
        msg.type === 'product:deleted' ||
        msg.type === 'store:changed' ||
        msg.type === 'reconnected'
      ) {
        if (reloadTimer) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          reloadTimer = null;
          loadDashboard(true).catch(() => {});
        }, 250);
      }
    });
    return () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (tab === 'support-tickets') {
      loadSellerTickets();
      return;
    }
    if (tab !== 'analytics') return;
    setLoadingAnalytics(true);
    apiFetch<SellerAnalyticsResponse>(`/seller/analytics?days=${analyticsDays}`)
      .then((res) => setAnalytics(res))
      .catch(() => {})
      .finally(() => setLoadingAnalytics(false));
  }, [tab, analyticsDays, loadSellerTickets]);

  const handleSaveStore = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/seller/store', {
        method: 'PUT',
        body: JSON.stringify({
          name: storeName,
          description: storeDesc,
          division: storeDiv,
          district: storeDistrict.trim() || storeDiv,
          tagline: storeTagline,
          accentColor: storeAccent,
          bannerUrl: storeBannerUrl,
          logoUrl: storeLogoUrl,
        }),
      });
      notify(lang === 'bn' ? 'স্টোর প্রোফাইল ও ব্র্যান্ডিং আপডেট হয়েছে।' : 'Store profile and branding updated.');
      await loadDashboard();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update store profile.');
    }
  };

  const handleStoreAssetUpload = async (kind: 'banner' | 'logo', file: File) => {
    setUploadingStoreAsset(kind);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read image file.'));
        reader.readAsDataURL(file);
      });
      const res = await apiFetch<{ url: string }>('/seller/upload-store-asset', {
        method: 'POST',
        body: JSON.stringify({ dataUrl }),
      });
      if (kind === 'banner') setStoreBannerUrl(res.url);
      else setStoreLogoUrl(res.url);
      notify(lang === 'bn' ? 'স্টোর ছবি আপলোড সম্পন্ন।' : 'Store visual uploaded.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingStoreAsset(null);
    }
  };

  const handleSubmitVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/seller/verification', {
        method: 'POST',
        body: JSON.stringify({ businessDocRef, verificationNote }),
      });
      notify(lang === 'bn' ? 'স্টোর ভেরিফিকেশন ডকুমেন্ট জমা হয়েছে।' : 'Store verification request submitted to Admin.');
      await loadDashboard(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Verification submission failed.');
    }
  };

  const handleExportCsv = async () => {
    try {
      const { objectUrl } = await fetchAuthorizedBlobUrl('/api/seller/products/export-csv');
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = `nexora-store-${store?.id || 'catalog'}-products.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'CSV export failed.');
    }
  };

  const handleExportOrdersCsv = async () => {
    try {
      const { objectUrl } = await fetchAuthorizedBlobUrl('/api/seller/orders/export-csv');
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = `nexora-store-${store?.id || 'store'}-sales-report.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
      notify(lang === 'bn' ? 'সেলস ও অর্ডার রিপোর্ট ডাউনলোড হয়েছে।' : 'Sales & orders Excel report (.csv) downloaded.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sales report export failed.');
    }
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportingCsv(true);
    try {
      const res = await apiFetch<{ imported: number; skipped: number }>('/seller/products/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csvText }),
      });
      notify(
        lang === 'bn'
          ? `${res.imported}টি পণ্য আমদানি হয়েছে (বাদ: ${res.skipped})।`
          : `Imported ${res.imported} products (skipped: ${res.skipped}).`
      );
      setCsvText('');
      setShowCsvImport(false);
      await loadDashboard(true);
      onRefreshCatalog();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'CSV import failed.');
    } finally {
      setImportingCsv(false);
    }
  };

  const handleSaveFulfillment = async (o: OrderItem) => {
    const draft = fulfillmentDrafts[o.id] || {
      status: o.fulfillment_status || 'pending',
      courier: o.courier_name || '',
      tracking: o.tracking_number || '',
    };
    setSavingFulfillmentId(o.id);
    try {
      await apiFetch(`/seller/order-items/${o.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fulfillmentStatus: draft.status,
          courierName: draft.courier,
          trackingNumber: draft.tracking,
        }),
      });
      notify(lang === 'bn' ? 'অর্ডার ডেলিভারি তথ্য আপডেট হয়েছে।' : 'Order item fulfillment updated.');
      await loadDashboard(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update fulfillment.');
    } finally {
      setSavingFulfillmentId(null);
    }
  };

  const handleSellerAiAssist = async (mode: 'create' | 'edit') => {
    const name = (mode === 'create' ? pName : editName).trim();
    if (!name) {
      notify(lang === 'bn' ? 'প্রথমে পণ্যের নাম লিখুন।' : 'Enter Product Name first to generate AI copy & SEO.');
      return;
    }
    if (mode === 'create') setPAiBusy(true);
    else setEditAiBusy(true);
    try {
      const catId = mode === 'create' ? pCatId : editCatId;
      const catName = categories.find((c) => c.id === catId)?.name || '';
      const priceBdt =
        mode === 'create'
          ? pApply50
            ? Math.max(1, (Number(pRefPrice) || 0) + 50)
            : Math.max(1, Number(pCustomPrice) || 0)
          : Math.max(1, Number(editPrice) || 0);
      const res = await apiFetch<{ assistant: ProductAssistantOutput }>('/ai/product-assistant', {
        method: 'POST',
        body: JSON.stringify({
          productId: mode === 'edit' ? editingProdId : undefined,
          name,
          brand: (mode === 'create' ? pBrand : editBrand).trim(),
          categoryId: catId,
          categoryName: catName,
          priceBdt: Number.isFinite(priceBdt) && priceBdt > 0 ? priceBdt : undefined,
          discountPercent: mode === 'edit' ? Number(editDiscount) || 0 : 0,
          stockQty: Number(mode === 'create' ? pStock : editStock),
          condition: mode === 'create' ? pCondition : editCondition,
          freeDelivery: mode === 'create' ? pFreeDelivery : editFreeDelivery,
          notes: (mode === 'create' ? pDesc : editDesc).trim(),
        }),
      });
      const out = res.assistant;
      if (mode === 'create') {
        if (out.description) setPDesc(out.description);
        if (out.seoTitle) setPSeoTitle(out.seoTitle);
        if (out.seoDescription) setPSeoDesc(out.seoDescription);
      } else {
        if (out.description) setEditDesc(out.description);
        if (out.seoTitle) setEditSeoTitle(out.seoTitle);
        if (out.seoDescription) setEditSeoDesc(out.seoDescription);
      }
      notify(lang === 'bn' ? 'AI বিবরণ ও SEO তথ্য তৈরি হয়েছে।' : `AI Assist generated copy & SEO (${out.modelUsed}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'AI Assistant unavailable.');
    } finally {
      setPAiBusy(false);
      setEditAiBusy(false);
    }
  };

  const handleSellerLifecycleAction = async (prodId: number, action: 'submit' | 'archive' | 'draft') => {
    setProdBusyId(prodId);
    try {
      await apiFetch(`/seller/products/${prodId}/${action}`, { method: 'POST' });
      const msgMap: Record<typeof action, string> = {
        submit: lang === 'bn' ? 'অ্যাডমিন অনুমোদনের জন্য পাঠানো হয়েছে।' : 'Submitted for Admin approval.',
        archive: lang === 'bn' ? 'পণ্য আর্কাইভ করা হয়েছে।' : 'Product archived.',
        draft: lang === 'bn' ? 'খসড়া হিসেবে সরানো হয়েছে।' : 'Moved to drafts.',
      };
      notify(msgMap[action]);
      await loadDashboard(true);
      onRefreshCatalog();
    } catch (err) {
      notify(err instanceof Error ? err.message : `Unable to ${action} product.`);
    } finally {
      setProdBusyId(null);
    }
  };

  const handleCreateProduct = async (e: React.FormEvent, modeOverride?: 'draft' | 'pending_review') => {
    e.preventDefault();
    if (pUploading) {
      notify(lang === 'bn' ? 'ছবি আপলোড সম্পন্ন হওয়া পর্যন্ত অপেক্ষা করুন।' : 'Please wait for image uploads to finish.');
      return;
    }
    const selectedCat = categories.find((c) => c.id === pCatId);
    if (!Number.isInteger(pCatId) || pCatId <= 0 || !selectedCat || selectedCat.is_visible === 0) {
      notify(lang === 'bn' ? 'অনুগ্রহ করে একটি বৈধ ও সক্রিয় ক্যাটাগরি নির্বাচন করুন।' : 'Please select a valid active category.');
      return;
    }
    const effectiveMode = modeOverride || pSubmitMode;
    try {
      const variantList = pVariants
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      await apiFetch('/seller/products', {
        method: 'POST',
        body: JSON.stringify({
          categoryId: pCatId,
          subcategory: pSubcat.trim(),
          variants: variantList.length > 0 ? variantList : ['Standard'],
          name: pName,
          brand: pBrand,
          description: pDesc,
          seoTitle: pSeoTitle.trim(),
          seoDescription: pSeoDesc.trim(),
          referencePrice: Number(pRefPrice),
          applyPlus50: pApply50,
          customSellingPrice: Number(pCustomPrice),
          stockQty: Number(pStock),
          condition: pCondition,
          freeDelivery: pFreeDelivery,
          images: pImages,
          submitMode: effectiveMode,
        }),
      });
      setPName('');
      setPBrand('');
      setPSubcat('');
      setPVariants('');
      setPCondition('new');
      setPFreeDelivery(false);
      setPDesc('');
      setPSeoTitle('');
      setPSeoDesc('');
      setPImages([]);
      notify(
        effectiveMode === 'draft'
          ? lang === 'bn'
            ? 'পণ্যটি খসড়া হিসেবে সংরক্ষিত হয়েছে।'
            : 'Product saved as Draft.'
          : lang === 'bn'
            ? 'পণ্য অ্যাডমিন অনুমোদনের জন্য জমা হয়েছে।'
            : 'Product submitted for Admin approval.'
      );
      setTab('products');
      await loadDashboard();
      onRefreshCatalog();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to submit product.');
    }
  };

  const clearStockDraft = (prodId: number) => {
    setStockEdits((prev) => {
      if (!(prodId in prev)) return prev;
      const next = { ...prev };
      delete next[prodId];
      return next;
    });
  };

  const handleUpdateStock = async (prodId: number, stockQty: number) => {
    try {
      await apiFetch(`/seller/products/${prodId}`, {
        method: 'PUT',
        body: JSON.stringify({ stockQty }),
      });
      clearStockDraft(prodId);
      notify(lang === 'bn' ? 'ইনভেন্টরি আপডেট হয়েছে।' : 'Inventory updated.');
      await loadDashboard(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update inventory.');
    }
  };

  const handleAdjustStock = async (prodId: number, stockDelta: number) => {
    try {
      await apiFetch(`/seller/products/${prodId}`, {
        method: 'PUT',
        body: JSON.stringify({ stockDelta }),
      });
      clearStockDraft(prodId);
      notify(lang === 'bn' ? 'ইনভেন্টরি আপডেট হয়েছে।' : 'Inventory updated.');
      await loadDashboard(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update inventory.');
    }
  };

  const handleDeleteProduct = async (prodId: number) => {
    try {
      await apiFetch(`/seller/products/${prodId}`, { method: 'DELETE' });
      notify(lang === 'bn' ? 'পণ্য সরানো হয়েছে।' : 'Product removed.');
      await loadDashboard();
      onRefreshCatalog();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete product.');
    }
  };

  const handleRequestPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/seller/payouts', {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(payAmount),
          method: payMethod,
          accountDetails: payDetails,
        }),
      });
      setPayAmount('');
      setPayDetails('');
      notify(lang === 'bn' ? 'পেআউট অনুরোধ পাঠানো হয়েছে।' : 'Payout request submitted.');
      await loadDashboard();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Payout request failed.');
    }
  };

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => Number(n.is_read ?? 1) === 0).length,
    [notifications]
  );

  const navItems: Array<{
    id: SellerTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'overview', label: lang === 'bn' ? 'ওভারভিউ' : 'Overview', icon: LayoutDashboard },
    { id: 'profile', label: lang === 'bn' ? 'স্টোর প্রোফাইল' : 'Store Profile', icon: StoreIcon },
    { id: 'products', label: lang === 'bn' ? 'পণ্য তালিকা' : 'Products', icon: Package },
    { id: 'add-product', label: lang === 'bn' ? 'নতুন পণ্য' : 'Add Product', icon: PlusCircle },
    { id: 'inventory', label: lang === 'bn' ? 'ইনভেন্টরি' : 'Inventory', icon: Boxes },
    { id: 'orders', label: lang === 'bn' ? 'অর্ডার' : 'Orders', icon: ShoppingBag },
    { id: 'analytics', label: lang === 'bn' ? 'বিক্রয় বিশ্লেষণ' : 'Sales Analytics', icon: BarChart3 },
    { id: 'commissions', label: lang === 'bn' ? 'কমিশন রিপোর্ট' : 'Commission Reports', icon: Receipt },
    { id: 'payouts', label: lang === 'bn' ? 'আয় ও পেআউট' : 'Earnings & Payouts', icon: Wallet },
    { id: 'ranking-rewards', label: lang === 'bn' ? 'র‍্যাংক ও মিস্ট্রি বক্স' : 'Rank & Rewards', icon: Trophy },
    { id: 'premium', label: lang === 'bn' ? 'প্রিমিয়াম মেম্বারশিপ' : 'Seller Premium', icon: Crown },
    { id: 'ai-support', label: lang === 'bn' ? 'AI সাপোর্ট' : 'AI Support', icon: Sparkles },
    { id: 'support-tickets', label: lang === 'bn' ? 'সাপোর্ট টিকেট' : 'Support Tickets', icon: LifeBuoy },
    { id: 'reviews', label: lang === 'bn' ? 'রিভিউ' : 'Reviews', icon: Star },
    {
      id: 'notifications',
      label: lang === 'bn' ? 'নোটিফিকেশন' : 'Notifications',
      icon: Bell,
      badge: unreadNotificationsCount,
    },
  ];

  const monthlySeries = useMemo<Array<[string, { gross: number; comm: number }]>>(() => {
    const map = new Map<string, { gross: number; comm: number }>();
    for (const o of orders) {
      if (o.order_status === 'cancelled' || o.payment_status === 'failed' || o.payment_status === 'refunded') continue;
      const month = (o.created_at || '2026-11').slice(0, 7);
      const cur = map.get(month) || { gross: 0, comm: 0 };
      cur.gross += o.line_total;
      cur.comm += o.commission_amount;
      map.set(month, cur);
    }
    const entries: Array<[string, { gross: number; comm: number }]> = Array.from(map.entries());
    return entries.length > 0 ? entries : [['Current', { gross: 0, comm: 0 }]];
  }, [orders]);

  const maxChartVal = useMemo(
    () => Math.max(1000, ...monthlySeries.map(([, v]) => v.gross)),
    [monthlySeries]
  );

  const activeNavTitle = navItems.find((n) => n.id === tab)?.label || tab;
  const cardCls = 'bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl';
  const inputCls =
    'w-full px-3.5 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#101828] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]';
  const compactInputCls =
    'w-full px-3 min-h-[38px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#101828] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]';

  return (
    <div className="min-h-screen bg-[#F6F8FB] dark:bg-slate-950 text-[#101828] dark:text-slate-100 flex flex-col lg:flex-row">
      {/* Dark Navy Sidebar */}
      <aside className="w-full lg:w-64 bg-[#0B1F3A] text-white shrink-0 flex flex-col border-b lg:border-b-0 lg:border-r border-white/10">
        <div className="p-4 sm:p-5 border-b border-white/10 flex items-center justify-between">
          <div className="min-w-0">
            <p className="font-display font-extrabold text-lg tracking-tight">{siteName}</p>
            <p className="text-[11px] text-blue-200 truncate max-w-[170px]">{store?.name || user.name}</p>
          </div>
          <button
            type="button"
            onClick={onBackToStorefront}
            className="text-xs text-blue-200 hover:text-white inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg hover:bg-white/10 cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{lang === 'bn' ? 'মার্কেটপ্লেস' : 'Shop'}</span>
          </button>
        </div>

        <nav aria-label="Seller dashboard navigation" className="p-2.5 sm:p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3.5 min-h-[40px] rounded-xl text-xs font-semibold flex items-center justify-between gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                tab === item.id ? 'bg-[#1746A2] text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <item.icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </span>
              {item.badge != null && item.badge > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold tabular-nums">
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </nav>
      </aside>

      {/* Main Content Workspace */}
      <main className="flex-1 p-4 sm:p-6 lg:p-8 space-y-6 overflow-x-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={onBackToStorefront}
              className="mt-1 inline-flex items-center gap-1 px-3 min-h-[36px] rounded-lg bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 hover:border-[#1746A2] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'ফিরুন' : 'Back'}</span>
            </button>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display font-bold text-2xl text-[#0B1F3A] dark:text-white">{activeNavTitle}</h1>
                {store?.seller_rank && (
                  <button
                    type="button"
                    onClick={() => setTab('ranking-rewards')}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-[11px] font-bold text-amber-800 dark:text-amber-300 cursor-pointer"
                  >
                    <Trophy className="w-3 h-3" />
                    <span>{store.seller_rank}</span>
                  </button>
                )}
                {user.premium_status === 'active' && (
                  <button
                    type="button"
                    onClick={() => setTab('premium')}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EAF2FF] dark:bg-blue-950/60 border border-[#0755E9]/40 text-[11px] font-bold text-[#0755E9] dark:text-blue-300 cursor-pointer"
                  >
                    <Crown className="w-3 h-3" />
                    <span>{user.premium_plan_name || 'Premium Seller'}</span>
                  </button>
                )}
              </div>
              <p className="text-xs text-[#475467] dark:text-slate-400 mt-0.5 tabular-nums">
                {lang === 'bn'
                  ? `সেলার কন্ট্রোল প্যানেল · ${commissionPct}% প্ল্যাটফর্ম কমিশন · স্টোর #${user.storeId}`
                  : `Seller Control Panel · ${commissionPct}% Platform Commission · Store #${user.storeId}`}
                {store && (
                  <span className={`ml-2 font-semibold capitalize ${store.status === 'active' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                    ({localizeStatus(store.status, lang)})
                  </span>
                )}
              </p>
            </div>
          </div>
          {toast && (
            <div className="px-4 py-2 rounded-xl bg-[#0B1F3A] dark:bg-slate-800 border border-white/10 text-white text-xs font-semibold shadow-lg animate-nx-fade-up">
              {toast}
            </div>
          )}
        </div>

        {store && store.status !== 'active' && (
          <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <p className="font-bold">
              {store.status === 'pending'
                ? lang === 'bn'
                  ? 'স্টোরটি অ্যাডমিন অনুমোদনের অপেক্ষায় রয়েছে'
                  : 'Store Account Pending Admin Approval'
                : lang === 'bn'
                  ? 'আপনার স্টোরটি সাময়িকভাবে স্থগিত রয়েছে'
                  : 'Store Account Suspended'}
            </p>
            <p>
              {store.status === 'pending'
                ? lang === 'bn'
                  ? 'নতুন সেলার স্টোরগুলো অ্যাডমিন যাচাই করে অনুমোদন দেওয়ার পর পণ্য যোগ করা এবং ক্রেতাদের কাছে স্টোরফ্রন্ট প্রদর্শন সক্রিয় হবে।'
                  : 'New seller stores require administrator approval before listing products or going live on the NEXORA marketplace. You can prepare your Store Profile details in the meantime.'
                : lang === 'bn'
                  ? 'অনুগ্রহ করে বিস্তারিত জানতে NEXORA সাপোর্ট বা অ্যাডমিন টিমের সাথে যোগাযোগ করুন।'
                  : 'Please contact NEXORA support or the marketplace administration team for more details.'}
            </p>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-28 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 animate-pulse" />
            ))}
          </div>
        ) : (
          <>
            {tab === 'overview' && financials && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
                  {[
                    { label: lang === 'bn' ? 'মোট বিক্রয়' : 'Gross Sales', val: formatBDT(financials.grossSales), sub: `${orders.length} ${lang === 'bn' ? 'টি অর্ডার' : 'order lines'}` },
                    { label: lang === 'bn' ? `প্ল্যাটফর্ম কমিশন (${commissionPct}%)` : `Platform Commission (${commissionPct}%)`, val: formatBDT(financials.platformCommission), sub: `${commissionPct}%` },
                    { label: lang === 'bn' ? 'নিট আয়' : 'Net Earnings', val: formatBDT(financials.netEarnings), sub: `${sellerSharePct}% ${lang === 'bn' ? 'সেলার অংশ' : 'seller share'}` },
                    { label: lang === 'bn' ? 'অপেক্ষমাণ আয়' : 'Pending Earnings', val: formatBDT(financials.pendingEarnings), sub: lang === 'bn' ? 'ডেলিভারি / যাচাই অপেক্ষায়' : 'Awaiting delivery/verify' },
                    { label: lang === 'bn' ? 'উত্তোলনযোগ্য ব্যালেন্স' : 'Available Balance', val: formatBDT(financials.availableBalance), sub: `${lang === 'bn' ? 'সর্বনিম্ন' : 'Min payout'} ${formatBDT(minWithdrawal)}` },
                  ].map((kpi) => (
                    <div key={kpi.label} className={`${cardCls} p-4`}>
                      <p className="text-xs text-[#667085] dark:text-slate-400">{kpi.label}</p>
                      <p className="font-display font-bold text-2xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">{kpi.val}</p>
                      <p className="text-[11px] text-[#1746A2] dark:text-blue-400 mt-1 tabular-nums">{kpi.sub}</p>
                    </div>
                  ))}
                </div>

                {(settings?.seller_store_policy || settings?.seller_terms) && (
                  <div className={`${cardCls} p-4 text-xs text-[#667085] dark:text-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2`}>
                    <span>
                      <strong className="text-[#0B1F3A] dark:text-white">{lang === 'bn' ? 'মার্কেটপ্লেস নীতি:' : 'Marketplace Policy:'}</strong>{' '}
                      {settings.seller_store_policy || settings.seller_terms}
                    </span>
                    <span className="font-semibold text-[#1746A2] dark:text-blue-400 shrink-0 tabular-nums">
                      {lang === 'bn' ? 'পণ্য সীমা' : 'Catalog Quota'}: {products.length} / {maxProducts}
                    </span>
                  </div>
                )}

                <div className={`${cardCls} p-6`}>
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div>
                      <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                        {lang === 'bn' ? 'আয় ও কমিশন চিত্র' : 'Earning & Commission Overview'}
                      </h2>
                      <p className="text-xs text-[#667085] dark:text-slate-400">
                        {lang === 'bn' ? `বিক্রয় আয় বনাম ${commissionPct}% ${siteName} কমিশন` : `Real order revenue vs ${commissionPct}% ${siteName} commission`}
                      </p>
                    </div>
                    <div className="flex items-center gap-4 text-xs">
                      <span className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-[#1746A2]" /> {lang === 'bn' ? 'মোট বিক্রয়' : 'Gross Sales'}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-[#93C5FD]" /> {lang === 'bn' ? 'কমিশন' : 'Commission'}
                      </span>
                    </div>
                  </div>
                  <div className="h-52 flex items-end gap-4 pt-6 border-b border-[#E4E7EC] dark:border-slate-800 pb-2">
                    {monthlySeries.map(([label, val]) => (
                      <div key={label} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                        <div className="w-full max-w-[64px] flex items-end justify-center gap-1.5 h-full">
                          <div
                            style={{ height: `${Math.max(6, (val.gross / maxChartVal) * 100)}%` }}
                            className="w-6 bg-[#1746A2] rounded-t-md transition-all"
                            title={`Gross: ${formatBDT(val.gross)}`}
                          />
                          <div
                            style={{ height: `${Math.max(4, (val.comm / maxChartVal) * 100)}%` }}
                            className="w-6 bg-[#93C5FD] rounded-t-md transition-all"
                            title={`Commission: ${formatBDT(val.comm)}`}
                          />
                        </div>
                        <span className="text-[11px] text-[#667085] dark:text-slate-400 font-mono">{label}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className={`${cardCls} p-5`}>
                    <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white mb-3">
                      {lang === 'bn' ? 'শীর্ষ বিক্রিত পণ্য' : 'Top Store Products'}
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead>
                          <tr className="border-b border-[#E4E7EC] dark:border-slate-800 text-[#667085] dark:text-slate-400">
                            <th className="py-2">{lang === 'bn' ? 'পণ্য' : 'Product'}</th>
                            <th className="py-2 text-right">{lang === 'bn' ? 'মূল্য' : 'Price'}</th>
                            <th className="py-2 text-right">{lang === 'bn' ? 'বিক্রি' : 'Sold'}</th>
                            <th className="py-2 text-right">{lang === 'bn' ? 'নিট আয়' : 'Net Rev'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                          {topProducts.map((tp) => (
                            <tr key={tp.id}>
                              <td className="py-2.5 font-medium text-[#101828] dark:text-slate-100 max-w-[180px] truncate">{tp.name}</td>
                              <td className="py-2.5 text-right tabular-nums">{formatBDT(tp.selling_price)}</td>
                              <td className="py-2.5 text-right tabular-nums">{tp.units_sold}</td>
                              <td className="py-2.5 text-right font-semibold text-[#1746A2] dark:text-blue-400 tabular-nums">{formatBDT(tp.net_revenue)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className={`${cardCls} p-5`}>
                    <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white mb-3">
                      {lang === 'bn' ? 'সাম্প্রতিক অর্ডার' : 'Recent Order Items'}
                    </h3>
                    {orders.length === 0 ? (
                      <p className="text-xs text-[#667085] dark:text-slate-400 py-6">
                        {lang === 'bn' ? 'আপনার স্টোরে এখনো কোনো অর্ডার আসেনি।' : 'No customer orders for your store yet.'}
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {orders.slice(0, 5).map((o) => (
                          <div key={o.id} className="flex items-center justify-between text-xs py-2 border-b border-[#E4E7EC] dark:border-slate-800">
                            <div>
                              <p className="font-semibold text-[#101828] dark:text-slate-100">{o.product_name}</p>
                              <p className="text-[#667085] dark:text-slate-400">
                                {o.order_number} · {o.customer_name} · × {o.quantity}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="font-bold text-[#1746A2] dark:text-blue-400 tabular-nums">{formatBDT(o.seller_earning)}</p>
                              <p className="text-[11px] capitalize text-[#667085] dark:text-slate-400">{localizeStatus(o.order_status || '', lang)}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {tab === 'profile' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <form onSubmit={handleSaveStore} className={`lg:col-span-7 ${cardCls} p-6 space-y-4`}>
                  <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                    {lang === 'bn' ? 'স্টোর প্রোফাইল ও কাস্টমাইজেশন' : 'Store Profile & Storefront Branding'}
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                        {lang === 'bn' ? 'স্টোরের নাম' : 'Store Name'}
                      </label>
                      <input value={storeName} onChange={(e) => setStoreName(e.target.value)} className={inputCls} />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                        {lang === 'bn' ? 'ট্যাগলাইন' : 'Store Tagline'}
                      </label>
                      <input value={storeTagline} onChange={(e) => setStoreTagline(e.target.value)} placeholder="Official warranty electronics..." className={inputCls} />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label htmlFor="seller-division" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                        {lang === 'bn' ? 'বিভাগ' : 'Division'}
                      </label>
                      <select id="seller-division" value={storeDiv} onChange={(e) => setStoreDiv(e.target.value)} className={inputCls}>
                        {BD_DIVISIONS.map((d) => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="seller-district" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                        {lang === 'bn' ? 'জেলা / এলাকা' : 'District / Area'}
                      </label>
                      <input id="seller-district" list="bd-districts-seller" value={storeDistrict} onChange={(e) => setStoreDistrict(e.target.value)} placeholder="e.g. Dhaka" className={inputCls} />
                      <datalist id="bd-districts-seller">
                        {getDistrictsForDivision(storeDiv).map((dist) => (
                          <option key={dist} value={dist} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                        {lang === 'bn' ? 'থিম রঙ' : 'Accent Color'}
                      </label>
                      <div className="flex items-center gap-2">
                        <input type="color" value={storeAccent} onChange={(e) => setStoreAccent(e.target.value)} className="h-[40px] w-12 rounded-lg border border-[#E4E7EC] dark:border-slate-700 cursor-pointer" />
                        <input value={storeAccent} onChange={(e) => setStoreAccent(e.target.value)} className={`${inputCls} font-mono`} />
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium mb-1">{lang === 'bn' ? 'ব্যানার ছবি' : 'Store Banner Image'}</label>
                      <div className="flex items-center gap-2">
                        <input value={storeBannerUrl} onChange={(e) => setStoreBannerUrl(e.target.value)} placeholder="Banner image URL" className={compactInputCls} />
                        <label className="px-3 min-h-[38px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 text-xs font-semibold inline-flex items-center cursor-pointer whitespace-nowrap">
                          {uploadingStoreAsset === 'banner' ? '...' : lang === 'bn' ? 'আপলোড' : 'Upload'}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/avif"
                            className="sr-only"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              if (f) handleStoreAssetUpload('banner', f);
                            }}
                          />
                        </label>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">{lang === 'bn' ? 'স্টোর লোগো' : 'Store Logo Image'}</label>
                      <div className="flex items-center gap-2">
                        <input value={storeLogoUrl} onChange={(e) => setStoreLogoUrl(e.target.value)} placeholder="Logo image URL" className={compactInputCls} />
                        <label className="px-3 min-h-[38px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 text-xs font-semibold inline-flex items-center cursor-pointer whitespace-nowrap">
                          {uploadingStoreAsset === 'logo' ? '...' : lang === 'bn' ? 'আপলোড' : 'Upload'}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/avif"
                            className="sr-only"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              if (f) handleStoreAssetUpload('logo', f);
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                      {lang === 'bn' ? 'স্টোরের বিবরণ' : 'Store Description'}
                    </label>
                    <textarea
                      rows={3}
                      value={storeDesc}
                      onChange={(e) => setStoreDesc(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#101828] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                  <button type="submit" className="px-5 min-h-[42px] rounded-xl bg-[#1746A2] hover:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer">
                    {lang === 'bn' ? 'স্টোর প্রোফাইল সংরক্ষণ করুন' : 'Save Store Profile'}
                  </button>
                </form>

                <form onSubmit={handleSubmitVerification} className={`lg:col-span-5 ${cardCls} p-6 space-y-4`}>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
                      <span>{lang === 'bn' ? 'ভেরিফায়েড সেলার ব্যাজ' : 'Merchant Verification'}</span>
                    </h3>
                    <span className={`text-xs font-semibold ${store?.verified === 1 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                      {store?.verified === 1 ? (lang === 'bn' ? 'যাচাইকৃত' : 'Verified') : (lang === 'bn' ? 'অপেক্ষমাণ' : 'Unverified')}
                    </span>
                  </div>
                  <p className="text-xs text-[#667085] dark:text-slate-400">
                    {lang === 'bn'
                      ? 'ভেরিফায়েড সেলার ব্যাজ ও প্রায়োরিটি কুরিয়ার ডিসপ্যাচ অ্যাক্সেসের জন্য ট্রেড লাইসেন্স বা NID রেফারেন্স জমা দিন।'
                      : 'Submit your NID, Trade License, or Business Registration reference to unlock the Verified Merchant badge and priority courier dispatch.'}
                  </p>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {lang === 'bn' ? 'ব্যবসায়িক নথি / NID নম্বর *' : 'Trade License / NID Reference *'}
                    </label>
                    <input
                      required
                      minLength={4}
                      value={businessDocRef}
                      onChange={(e) => setBusinessDocRef(e.target.value)}
                      placeholder="e.g. TRAD/DSCC/041928 or NID"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {lang === 'bn' ? 'অতিরিক্ত তথ্য (ঐচ্ছিক)' : 'Verification Note (Optional)'}
                    </label>
                    <textarea
                      rows={2}
                      value={verificationNote}
                      onChange={(e) => setVerificationNote(e.target.value)}
                      placeholder={lang === 'bn' ? 'শোরুম বা অফিসের ঠিকানা...' : 'Showroom address or distributor info...'}
                      className="w-full px-3.5 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#101828] dark:text-slate-100"
                    />
                  </div>
                  <button type="submit" className="w-full min-h-[40px] rounded-xl border border-[#1746A2] text-[#1746A2] dark:text-blue-400 hover:bg-[#EFF6FF] dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer">
                    {lang === 'bn' ? 'যাচাইয়ের জন্য আবেদন করুন' : 'Submit Verification Request'}
                  </button>
                </form>
              </div>
            )}

            {tab === 'products' && (() => {
              const statusCounts = {
                all: products.length,
                pending_review: products.filter((p) => p.status === 'pending_review' || p.status === 'pending').length,
                draft: products.filter((p) => p.status === 'draft').length,
                approved: products.filter((p) => p.status === 'approved').length,
                published: products.filter((p) => p.status === 'published').length,
                rejected: products.filter((p) => p.status === 'rejected').length,
                archived: products.filter((p) => p.status === 'archived').length,
              };
              const filteredSellerProducts = products.filter((p) => {
                if (prodStatusFilter === 'all') return true;
                if (prodStatusFilter === 'pending_review') return p.status === 'pending_review' || p.status === 'pending';
                return p.status === prodStatusFilter;
              });
              const beginEditSellerProduct = (p: Product) => {
                setEditingProdId(p.id);
                setEditName(p.name);
                setEditBrand(p.brand);
                setEditCatId(p.category_id);
                setEditSubcat(p.subcategory || '');
                setEditVariants(parseSellerVariantsText(p));
                setEditDesc(p.description || '');
                setEditSeoTitle(p.seo_title || '');
                setEditSeoDesc(p.seo_description || '');
                setEditPrice(String(p.selling_price));
                setEditDiscount(String(p.discount_percent || 0));
                setEditStock(String(p.stock_qty));
                setEditCondition(p.condition === 'refurbished' ? 'refurbished' : 'new');
                setEditFreeDelivery(Boolean(p.free_delivery));
                setEditImages(parseSellerGallery(p));
                setEditResubmitFlag(p.status === 'rejected' || p.status === 'draft');
              };

              return (
              <div className="space-y-4">
                <div className={`${cardCls} p-4 flex flex-wrap items-center justify-between gap-3`}>
                  <div>
                    <p className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                      {lang === 'bn' ? `স্টোর ক্যাটালগ (${products.length}/${maxProducts})` : `Store Catalog (${products.length}/${maxProducts})`}
                    </p>
                    <p className="text-xs text-[#667085] dark:text-slate-400">
                      {lang === 'bn' ? 'অ্যাডমিন অনুমোদনের পর পণ্য ক্রেতাদের কাছে লাইভ হবে।' : 'Products go live on NEXORA after Admin review and approval.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTab('add-product')}
                      className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg bg-[#1746A2] hover:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>{lang === 'bn' ? 'নতুন পণ্য যোগ' : 'Add Product'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportCsv}
                      className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 hover:border-[#1746A2] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{lang === 'bn' ? 'CSV ডাউনলোড' : 'Export CSV'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCsvImport((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#1746A2] dark:text-blue-400 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{lang === 'bn' ? 'CSV ইমপোর্ট' : 'Import CSV'}</span>
                    </button>
                  </div>
                </div>

                {/* Status Filter Pills */}
                <div className={`${cardCls} p-3 flex flex-wrap gap-2`}>
                  {(
                    [
                      { id: 'all', label: lang === 'bn' ? 'সব' : 'All', count: statusCounts.all },
                      { id: 'pending_review', label: lang === 'bn' ? 'রিভিউ অপেক্ষায়' : 'Pending Review', count: statusCounts.pending_review },
                      { id: 'published', label: lang === 'bn' ? 'প্রকাশিত' : 'Published', count: statusCounts.published },
                      { id: 'approved', label: lang === 'bn' ? 'অনুমোদিত' : 'Approved', count: statusCounts.approved },
                      { id: 'draft', label: lang === 'bn' ? 'খসড়া' : 'Draft', count: statusCounts.draft },
                      { id: 'rejected', label: lang === 'bn' ? 'প্রত্যাখ্যাত' : 'Rejected', count: statusCounts.rejected },
                      { id: 'archived', label: lang === 'bn' ? 'আর্কাইভ' : 'Archived', count: statusCounts.archived },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        setProdStatusFilter(st.id);
                        setSellerProdPage(1);
                      }}
                      className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        prodStatusFilter === st.id
                          ? 'bg-[#1746A2] text-white'
                          : 'bg-[#F8FAFC] dark:bg-slate-800 text-[#475467] dark:text-slate-300 border border-[#E4E7EC] dark:border-slate-700'
                      }`}
                    >
                      <span>{st.label}</span>
                      <span className="px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/10 text-[10px] tabular-nums">{st.count}</span>
                    </button>
                  ))}
                </div>

                {showCsvImport && (
                  <form onSubmit={handleImportCsv} className={`${cardCls} p-4 space-y-3`}>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#0B1F3A] dark:text-white">
                        {lang === 'bn' ? 'CSV হেডার: name,brand,category,reference_price,selling_price,stock_qty,description' : 'CSV Headers: name,brand,category,reference_price,selling_price,stock_qty,description'}
                      </span>
                      <label className="text-[#1746A2] dark:text-blue-400 font-semibold cursor-pointer hover:underline">
                        {lang === 'bn' ? 'ফাইল নির্বাচন করুন' : 'Load .csv file'}
                        <input
                          type="file"
                          accept=".csv,text/csv"
                          className="sr-only"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (!f) return;
                            f.text().then((txt) => setCsvText(txt)).catch(() => {});
                          }}
                        />
                      </label>
                    </div>
                    <textarea
                      required
                      rows={4}
                      value={csvText}
                      onChange={(e) => setCsvText(e.target.value)}
                      placeholder={'name,brand,category,reference_price,selling_price,stock_qty,description\nWireless Mouse,Logitech,Electronics,1200,1250,30,Ergonomic wireless mouse'}
                      className="w-full p-3 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-[#101828] dark:text-slate-100"
                    />
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setShowCsvImport(false)} className="px-3 min-h-[34px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold cursor-pointer">
                        {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                      </button>
                      <button type="submit" disabled={importingCsv} className="px-4 min-h-[34px] rounded-lg bg-[#1746A2] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer">
                        {importingCsv ? 'Importing...' : lang === 'bn' ? 'আমদানি শুরু করুন' : 'Import Products'}
                      </button>
                    </div>
                  </form>
                )}

                {editingProdId !== null && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (editUploading) {
                        notify(lang === 'bn' ? 'ছবি আপলোড সম্পন্ন হওয়া পর্যন্ত অপেক্ষা করুন।' : 'Please wait for image uploads to finish.');
                        return;
                      }
                      const chosenEditCat = categories.find((c) => c.id === editCatId);
                      const isPreservingCurrent = editingOriginalCatId != null && editCatId === editingOriginalCatId;
                      if (!Number.isInteger(editCatId) || editCatId <= 0 || !chosenEditCat || (chosenEditCat.is_visible === 0 && !isPreservingCurrent)) {
                        notify(lang === 'bn' ? 'অনুগ্রহ করে একটি বৈধ ও সক্রিয় ক্যাটাগরি নির্বাচন করুন।' : 'Please select a valid active category.');
                        return;
                      }
                      try {
                        const variantList = editVariants
                          .split(',')
                          .map((v) => v.trim())
                          .filter(Boolean);
                        await apiFetch(`/seller/products/${editingProdId}`, {
                          method: 'PUT',
                          body: JSON.stringify({
                            name: editName,
                            brand: editBrand,
                            categoryId: editCatId,
                            subcategory: editSubcat.trim(),
                            variants: variantList.length > 0 ? variantList : ['Standard'],
                            description: editDesc,
                            seoTitle: editSeoTitle.trim(),
                            seoDescription: editSeoDesc.trim(),
                            sellingPrice: Number(editPrice),
                            discountPercent: Number(editDiscount),
                            stockQty: Number(editStock),
                            condition: editCondition,
                            freeDelivery: editFreeDelivery,
                            images: editImages,
                            submitForReview: editResubmitFlag,
                          }),
                        });
                        const savedProdId = editingProdId;
                        setEditingProdId(null);
                        setStockEdits((prev) => {
                          if (!(savedProdId in prev)) return prev;
                          const next = { ...prev };
                          delete next[savedProdId];
                          return next;
                        });
                        notify(
                          editResubmitFlag
                            ? lang === 'bn'
                              ? 'পণ্যটি আপডেট করে অ্যাডমিন রিভিউয়ের জন্য পুনরায় পাঠানো হয়েছে।'
                              : 'Product updated and submitted for Admin approval.'
                            : lang === 'bn'
                              ? 'পণ্য আপডেট সংরক্ষিত হয়েছে।'
                              : 'Product changes saved.'
                        );
                        await loadDashboard(true);
                        onRefreshCatalog();
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Unable to update product.');
                      }
                    }}
                    className="bg-white dark:bg-slate-900 border border-[#1746A2] rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E4E7EC] dark:border-slate-800">
                      <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                        {lang === 'bn' ? `পণ্য সম্পাদনা #${editingProdId}` : `Edit Product #${editingProdId}`}
                      </h3>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={editAiBusy}
                          onClick={() => handleSellerAiAssist('edit')}
                          className="min-h-[36px] px-3 rounded-lg bg-[#1746A2] hover:bg-[#2563EB] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>{editAiBusy ? 'Generating...' : 'AI Assist Copy & SEO'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingProdId(null)}
                          className="text-xs font-medium text-[#667085] dark:text-slate-400 hover:text-[#101828] dark:hover:text-white cursor-pointer"
                        >
                          {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-medium mb-1">Product Name *</label>
                        <input required value={editName} onChange={(e) => setEditName(e.target.value)} className={compactInputCls} />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium mb-1">Brand *</label>
                        <input required value={editBrand} onChange={(e) => setEditBrand(e.target.value)} className={compactInputCls} />
                      </div>
                      <div className="sm:col-span-3">
                        <label htmlFor="seller-edit-category" className="block text-[11px] font-medium mb-1">Category *</label>
                        <select
                          id="seller-edit-category"
                          required
                          value={editCatId}
                          onChange={(e) => setEditCatId(Number(e.target.value))}
                          className={compactInputCls}
                        >
                          {editCategoryOptions.map(({ cat, label }) => (
                            <option key={cat.id} value={cat.id}>{label}</option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor="seller-edit-subcategory" className="block text-[11px] font-medium mb-1">Subcategory</label>
                        <input
                          id="seller-edit-subcategory"
                          list="seller-edit-subcategory-suggestions"
                          value={editSubcat}
                          onChange={(e) => setEditSubcat(e.target.value)}
                          placeholder={editSubcategorySuggestions[0] || 'Optional'}
                          className={compactInputCls}
                        />
                        <datalist id="seller-edit-subcategory-suggestions">
                          {editSubcategorySuggestions.map((s) => (
                            <option key={s} value={s} />
                          ))}
                        </datalist>
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium mb-1">Selling Price (৳) *</label>
                        <input type="number" min={1} required value={editPrice} onChange={(e) => setEditPrice(e.target.value)} className={`${compactInputCls} tabular-nums`} />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium mb-1">Discount (%)</label>
                        <input type="number" min={0} max={85} value={editDiscount} onChange={(e) => setEditDiscount(e.target.value)} className={`${compactInputCls} tabular-nums`} />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium mb-1">Stock *</label>
                        <input type="number" min={0} required value={editStock} onChange={(e) => setEditStock(e.target.value)} className={`${compactInputCls} tabular-nums`} />
                      </div>
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-medium mb-1">Variants (comma separated)</label>
                        <input value={editVariants} onChange={(e) => setEditVariants(e.target.value)} placeholder="e.g. Black, Blue, 128GB" className={compactInputCls} />
                      </div>
                      <div className="sm:col-span-3">
                        <label htmlFor="seller-edit-condition" className="block text-[11px] font-medium mb-1">Condition</label>
                        <select
                          id="seller-edit-condition"
                          value={editCondition}
                          onChange={(e) => setEditCondition(e.target.value as 'new' | 'refurbished')}
                          className={compactInputCls}
                        >
                          <option value="new">New</option>
                          <option value="refurbished">Refurbished</option>
                        </select>
                      </div>
                      <div className="sm:col-span-4 flex items-center pb-2">
                        <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                          <input type="checkbox" checked={editFreeDelivery} onChange={(e) => setEditFreeDelivery(e.target.checked)} />
                          <span>Free Delivery</span>
                        </label>
                      </div>
                      <div className="sm:col-span-5 flex items-center pb-2">
                        <label className="flex items-center gap-2 text-xs font-semibold text-[#1746A2] dark:text-blue-400 cursor-pointer">
                          <input type="checkbox" checked={editResubmitFlag} onChange={(e) => setEditResubmitFlag(e.target.checked)} />
                          <span>{lang === 'bn' ? 'সেভের পর অ্যাডমিন রিভিউতে পাঠান' : 'Submit / Resubmit for Admin Approval'}</span>
                        </label>
                      </div>
                      <div className="sm:col-span-12">
                        <label className="block text-[11px] font-medium mb-1">Description *</label>
                        <textarea
                          rows={2}
                          required
                          value={editDesc}
                          onChange={(e) => setEditDesc(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#101828] dark:text-slate-100"
                        />
                      </div>
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-medium mb-1">SEO Title (optional)</label>
                        <input value={editSeoTitle} onChange={(e) => setEditSeoTitle(e.target.value)} className={compactInputCls} />
                      </div>
                      <div className="sm:col-span-7">
                        <label className="block text-[11px] font-medium mb-1">SEO Meta Description (optional)</label>
                        <input value={editSeoDesc} onChange={(e) => setEditSeoDesc(e.target.value)} className={compactInputCls} />
                      </div>
                    </div>

                    <ProductImageManager
                      images={editImages}
                      onChange={setEditImages}
                      productTitle={editName.trim() || 'Product'}
                      onUploadingChange={setEditUploading}
                      uploadEndpoint="/seller/upload-product-images"
                      compact
                    />

                    <div className="flex justify-end gap-2 pt-2 border-t border-[#E4E7EC] dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setEditingProdId(null)}
                        className="min-h-[40px] px-4 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-medium cursor-pointer"
                      >
                        {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                      </button>
                      <button
                        type="submit"
                        disabled={editUploading}
                        className="min-h-[40px] px-5 rounded-lg bg-[#1746A2] hover:bg-[#2563EB] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                      >
                        {editUploading
                          ? 'Uploading Images...'
                          : editResubmitFlag
                            ? lang === 'bn'
                              ? 'সেভ ও অনুমোদনে পাঠান'
                              : 'Save & Submit for Review'
                            : lang === 'bn'
                              ? 'সংরক্ষণ করুন'
                              : 'Save Changes'}
                      </button>
                    </div>
                  </form>
                )}

                {/* Mobile Android Cards */}
                <div className="md:hidden space-y-3">
                  {filteredSellerProducts.length === 0 ? (
                    <div className={`${cardCls} p-6 text-center text-xs text-[#667085] dark:text-slate-400`}>
                      {lang === 'bn'
                        ? 'এই স্ট্যাটাসে কোনো পণ্য পাওয়া যায়নি।'
                        : 'No products in this status. Use Add Product to create a listing.'}
                    </div>
                  ) : (
                    filteredSellerProducts.slice((sellerProdPage - 1) * SELLER_PAGE_SIZE, sellerProdPage * SELLER_PAGE_SIZE).map((p) => {
                      const canSubmit = p.status === 'draft' || p.status === 'rejected';
                      return (
                        <div key={p.id} className={`${cardCls} p-4 space-y-3`}>
                          <div className="flex items-start gap-3">
                            <div className="w-14 h-14 rounded-xl overflow-hidden border border-[#E4E7EC] dark:border-slate-700 shrink-0">
                              <ProductVisual
                                imageUrl={p.image_url}
                                title={p.name}
                                brand={p.brand}
                                categorySlug={p.category_slug}
                                width={56}
                                height={56}
                                className="w-full h-full"
                                iconSize="w-5 h-5"
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <p className="font-bold text-sm text-[#101828] dark:text-white leading-snug">{p.name}</p>
                                <span className="text-xs font-bold text-[#1746A2] dark:text-blue-400 tabular-nums shrink-0">{formatBDT(p.selling_price)}</span>
                              </div>
                              <p className="text-[11px] text-[#667085] dark:text-slate-400 mt-0.5 tabular-nums">
                                {p.category_name} · Stock: {p.stock_qty} · {p.discount_percent}% off
                              </p>
                              <span className={`inline-block mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${
                                p.status === 'published' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300' :
                                p.status === 'approved' ? 'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300' :
                                p.status === 'rejected' ? 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300' :
                                p.status === 'archived' ? 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300' :
                                'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                              }`}>
                                {localizeStatus(p.status, lang)}
                              </span>
                            </div>
                          </div>

                          {p.status === 'rejected' && p.rejection_reason && (
                            <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3 text-xs text-red-800 dark:text-red-200 flex items-start gap-2">
                              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                              <div>
                                <p className="font-bold">{lang === 'bn' ? 'অ্যাডমিনের প্রত্যাখ্যানের কারণ:' : 'Admin Rejection Reason:'}</p>
                                <p>{p.rejection_reason}</p>
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#E4E7EC] dark:border-slate-800">
                            <button
                              type="button"
                              onClick={() => beginEditSellerProduct(p)}
                              className="min-h-[44px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#1746A2] dark:text-blue-400 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>{p.status === 'rejected' ? 'Edit & Fix' : lang === 'bn' ? 'সম্পাদনা' : 'Edit'}</span>
                            </button>

                            {canSubmit && (
                              <button
                                type="button"
                                disabled={prodBusyId === p.id}
                                onClick={() => handleSellerLifecycleAction(p.id, 'submit')}
                                className="min-h-[44px] rounded-xl bg-[#1746A2] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>{lang === 'bn' ? 'রিভিউতে পাঠান' : 'Submit for Approval'}</span>
                              </button>
                            )}

                            {p.status === 'archived' ? (
                              <button
                                type="button"
                                disabled={prodBusyId === p.id}
                                onClick={() => handleSellerLifecycleAction(p.id, 'draft')}
                                className="min-h-[44px] rounded-xl bg-amber-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <span>Restore to Draft</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={prodBusyId === p.id}
                                onClick={() => handleSellerLifecycleAction(p.id, 'archive')}
                                className="min-h-[44px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#475467] dark:text-slate-300 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Archive className="w-3.5 h-3.5" />
                                <span>{lang === 'bn' ? 'আর্কাইভ' : 'Archive'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Desktop Table */}
                <div className={`hidden md:block ${cardCls} overflow-x-auto`}>
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-800 text-[#667085] dark:text-slate-400">
                      <tr>
                        <th className="p-3.5">{lang === 'bn' ? 'পণ্য' : 'Product'}</th>
                        <th className="p-3.5">{lang === 'bn' ? 'ক্যাটাগরি' : 'Category'}</th>
                        <th className="p-3.5 text-right">{lang === 'bn' ? 'বিক্রয়মূল্য' : 'Selling Price'}</th>
                        <th className="p-3.5 text-right">{lang === 'bn' ? 'ছাড়' : 'Discount'}</th>
                        <th className="p-3.5 text-right">{lang === 'bn' ? 'স্টক' : 'Stock'}</th>
                        <th className="p-3.5">{lang === 'bn' ? 'অবস্থা ও মন্তব্য' : 'Status & Review'}</th>
                        <th className="p-3.5 text-right">{lang === 'bn' ? 'কার্যক্রম' : 'Action'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                      {filteredSellerProducts.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="p-8 text-center text-[#667085] dark:text-slate-400">
                            {lang === 'bn'
                              ? 'এই স্ট্যাটাসে কোনো পণ্য পাওয়া যায়নি।'
                              : 'No products in this status. Use Add Product to submit a new listing.'}
                          </td>
                        </tr>
                      ) : (
                        filteredSellerProducts.slice((sellerProdPage - 1) * SELLER_PAGE_SIZE, sellerProdPage * SELLER_PAGE_SIZE).map((p) => {
                          const prodGallery = parseSellerGallery(p);
                          const canSubmit = p.status === 'draft' || p.status === 'rejected';
                          return (
                            <tr key={p.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/50">
                              <td className="p-3.5">
                                <div className="flex items-center gap-2.5 max-w-[260px]">
                                  <div className="w-10 h-10 rounded-lg overflow-hidden border border-[#E4E7EC] dark:border-slate-700 shrink-0 bg-[#F8FAFC] dark:bg-slate-800">
                                    <ProductVisual
                                      imageUrl={p.image_url}
                                      title={p.name}
                                      brand={p.brand}
                                      categorySlug={p.category_slug}
                                      width={40}
                                      height={40}
                                      className="w-full h-full"
                                      iconSize="w-4 h-4"
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="font-semibold text-[#101828] dark:text-slate-100 truncate">{p.name}</p>
                                    <p className="text-[10px] text-[#475467] dark:text-slate-400 tabular-nums">
                                      {p.brand} · {prodGallery.length} {prodGallery.length === 1 ? 'photo' : 'photos'}
                                    </p>
                                  </div>
                                </div>
                              </td>
                              <td className="p-3.5 text-[#475467] dark:text-slate-300">{p.category_name}</td>
                              <td className="p-3.5 text-right font-semibold tabular-nums">{formatBDT(p.selling_price)}</td>
                              <td className="p-3.5 text-right tabular-nums text-[#475467] dark:text-slate-400">{p.discount_percent}%</td>
                              <td className="p-3.5 text-right tabular-nums">{p.stock_qty}</td>
                              <td className="p-3.5 max-w-[220px]">
                                <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${
                                  p.status === 'published' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300' :
                                  p.status === 'approved' ? 'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300' :
                                  p.status === 'rejected' ? 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300' :
                                  p.status === 'archived' ? 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300' :
                                  'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                                }`}>
                                  {localizeStatus(p.status, lang)}
                                </span>
                                {p.status === 'rejected' && p.rejection_reason && (
                                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-1 break-words">
                                    Reason: {p.rejection_reason}
                                  </p>
                                )}
                              </td>
                              <td className="p-3.5 text-right space-x-2.5 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => beginEditSellerProduct(p)}
                                  className="text-[#1746A2] dark:text-blue-400 font-semibold hover:underline inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" /> {p.status === 'rejected' ? 'Edit & Fix' : lang === 'bn' ? 'সম্পাদনা' : 'Edit'}
                                </button>
                                {canSubmit && (
                                  <button
                                    type="button"
                                    disabled={prodBusyId === p.id}
                                    onClick={() => handleSellerLifecycleAction(p.id, 'submit')}
                                    className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                                  >
                                    {lang === 'bn' ? 'রিভিউতে পাঠান' : 'Submit'}
                                  </button>
                                )}
                                {p.status === 'archived' ? (
                                  <button
                                    type="button"
                                    disabled={prodBusyId === p.id}
                                    onClick={() => handleSellerLifecycleAction(p.id, 'draft')}
                                    className="text-amber-700 dark:text-amber-400 font-semibold hover:underline cursor-pointer"
                                  >
                                    Draft
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={prodBusyId === p.id}
                                    onClick={() => handleSellerLifecycleAction(p.id, 'archive')}
                                    className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                                  >
                                    Archive
                                  </button>
                                )}
                                <button type="button" onClick={() => handleDeleteProduct(p.id)} className="text-red-600 dark:text-red-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                                  <Trash2 className="w-3.5 h-3.5" /> {lang === 'bn' ? 'মুছুন' : 'Delete'}
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                  {filteredSellerProducts.length > SELLER_PAGE_SIZE && (
                    <div className="px-4 py-3 border-t border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between text-xs text-[#667085] dark:text-slate-400">
                      <span className="tabular-nums">
                        Showing {(sellerProdPage - 1) * SELLER_PAGE_SIZE + 1}–{Math.min(sellerProdPage * SELLER_PAGE_SIZE, filteredSellerProducts.length)} of {filteredSellerProducts.length}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={sellerProdPage <= 1}
                          onClick={() => setSellerProdPage((p) => Math.max(1, p - 1))}
                          className="px-3 min-h-[34px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={sellerProdPage * SELLER_PAGE_SIZE >= filteredSellerProducts.length}
                          onClick={() => setSellerProdPage((p) => p + 1)}
                          className="px-3 min-h-[34px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
              );
            })()}

            {tab === 'add-product' && (
              <form onSubmit={(e) => handleCreateProduct(e)} className={`max-w-4xl ${cardCls} p-4 sm:p-6 space-y-5`}>
                {settings?.seller_product_upload_enabled === false && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 p-3.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    {lang === 'bn'
                      ? 'অ্যাডমিন বর্তমানে সেলারদের নতুন পণ্য আপলোড সাময়িকভাবে বন্ধ রেখেছেন।'
                      : 'New seller product uploads are currently paused by the marketplace administrator. You can still manage existing listings.'}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                      {lang === 'bn' ? 'নতুন পণ্য তালিকাভুক্ত করুন' : 'List New Product'}
                    </h2>
                    <span className="text-xs text-[#667085] dark:text-slate-400 tabular-nums">
                      Listings: {products.length} / {maxProducts} · {settings?.product_require_admin_approval === false ? 'Auto-approved upon submission' : 'Admin approval required before going live'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={pAiBusy}
                    onClick={() => handleSellerAiAssist('create')}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#1746A2] hover:bg-[#2563EB] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{pAiBusy ? 'Generating...' : 'AI Assist Copy & SEO'}</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium mb-1">Product Name *</label>
                    <input required value={pName} onChange={(e) => setPName(e.target.value)} className={inputCls} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Brand *</label>
                    <input required value={pBrand} onChange={(e) => setPBrand(e.target.value)} className={inputCls} />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="seller-add-category" className="block text-xs font-medium mb-1">Category *</label>
                    <select id="seller-add-category" required value={pCatId} onChange={(e) => setPCatId(Number(e.target.value))} className={inputCls}>
                      {addCategoryOptions.map(({ cat, label }) => (
                        <option key={cat.id} value={cat.id}>{label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Reference Price (৳) *</label>
                    <input type="number" min={1} required value={pRefPrice} onChange={(e) => setPRefPrice(e.target.value)} className={`${inputCls} tabular-nums`} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Stock Quantity *</label>
                    <input type="number" min={0} required value={pStock} onChange={(e) => setPStock(e.target.value)} className={`${inputCls} tabular-nums`} />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="seller-add-subcategory" className="block text-xs font-medium mb-1">Subcategory (optional)</label>
                    <input
                      id="seller-add-subcategory"
                      list="seller-add-subcategory-suggestions"
                      value={pSubcat}
                      onChange={(e) => setPSubcat(e.target.value)}
                      placeholder={
                        addSubcategorySuggestions.length > 0
                          ? `e.g. ${addSubcategorySuggestions.slice(0, 2).join(', ')}`
                          : 'e.g. Wireless Earbuds, Sneakers'
                      }
                      className={inputCls}
                    />
                    <datalist id="seller-add-subcategory-suggestions">
                      {addSubcategorySuggestions.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                    {addSubcategorySuggestions.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {addSubcategorySuggestions.slice(0, 5).map((suggestion) => (
                          <button
                            key={suggestion}
                            type="button"
                            onClick={() => setPSubcat(suggestion)}
                            className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                              pSubcat.trim().toLowerCase() === suggestion.toLowerCase()
                                ? 'bg-[#1746A2] text-white border-[#1746A2]'
                                : 'bg-[#F5F9FF] dark:bg-slate-800 text-[#1746A2] dark:text-blue-300 border-[#D0D5DD] dark:border-slate-700 hover:border-[#1746A2]'
                            }`}
                          >
                            {suggestion}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Variants (comma separated, optional)</label>
                    <input value={pVariants} onChange={(e) => setPVariants(e.target.value)} placeholder="e.g. Black, White or M, L, XL" className={inputCls} />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                  <div>
                    <label htmlFor="seller-add-condition" className="block text-xs font-medium mb-1">Condition</label>
                    <select id="seller-add-condition" value={pCondition} onChange={(e) => setPCondition(e.target.value as 'new' | 'refurbished')} className={inputCls}>
                      <option value="new">New</option>
                      <option value="refurbished">Refurbished</option>
                    </select>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer pt-4">
                    <input type="checkbox" checked={pFreeDelivery} onChange={(e) => setPFreeDelivery(e.target.checked)} />
                    <span>Offer Free Delivery (auto-enabled at ৳3,000+ unless unchecked)</span>
                  </label>
                </div>

                <div className="p-3.5 rounded-xl bg-[#F5F9FF] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input type="checkbox" checked={pApply50} onChange={(e) => setPApply50(e.target.checked)} />
                    <span>Apply standard NEXORA +৳50 pricing rule</span>
                  </label>
                  <span className="text-xs font-bold text-[#1746A2] dark:text-blue-400 tabular-nums">
                    NEXORA Selling Price: {formatBDT(pApply50 ? (Number(pRefPrice) || 0) + 50 : Number(pCustomPrice) || 0)}
                  </span>
                </div>

                {!pApply50 && (
                  <div>
                    <label className="block text-xs font-medium mb-1">Custom Selling Price (৳)</label>
                    <input type="number" min={1} value={pCustomPrice} onChange={(e) => setPCustomPrice(e.target.value)} className={inputCls} />
                  </div>
                )}

                <div className="pt-2 border-t border-[#E4E7EC] dark:border-slate-800">
                  <ProductImageManager
                    images={pImages}
                    onChange={setPImages}
                    productTitle={pName.trim() || 'New Product'}
                    onUploadingChange={setPUploading}
                    uploadEndpoint="/seller/upload-product-images"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">Description *</label>
                  <textarea
                    required
                    rows={3}
                    value={pDesc}
                    onChange={(e) => setPDesc(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#101828] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium mb-1">SEO Title (optional)</label>
                    <input value={pSeoTitle} onChange={(e) => setPSeoTitle(e.target.value)} placeholder="Auto-filled via AI Assist" className={inputCls} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">SEO Meta Description (optional)</label>
                    <input value={pSeoDesc} onChange={(e) => setPSeoDesc(e.target.value)} placeholder="Concise summary for search engines" className={inputCls} />
                  </div>
                </div>

                <div className="flex flex-wrap gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={pUploading}
                    onClick={() => setPSubmitMode('pending_review')}
                    className="flex-1 min-w-[180px] px-5 min-h-[44px] rounded-xl bg-[#1746A2] hover:bg-[#2563EB] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{pUploading ? 'Uploading Images...' : lang === 'bn' ? 'অনুমোদনের জন্য জমা দিন' : 'Submit for Admin Approval'}</span>
                  </button>
                  <button
                    type="submit"
                    disabled={pUploading}
                    onClick={() => setPSubmitMode('draft')}
                    className="min-h-[44px] px-5 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-[#1746A2] disabled:opacity-50 text-xs font-semibold text-[#101828] dark:text-slate-100 cursor-pointer"
                  >
                    {lang === 'bn' ? 'খসড়া হিসেবে সেভ করুন' : 'Save as Draft'}
                  </button>
                </div>
              </form>
            )}

            {tab === 'inventory' && (
              <div className={`${cardCls} overflow-x-auto`}>
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-800 text-[#667085] dark:text-slate-400">
                    <tr>
                      <th className="p-3.5">{lang === 'bn' ? 'পণ্য' : 'Product'}</th>
                      <th className="p-3.5">{lang === 'bn' ? 'বর্তমান স্টক' : 'Current Stock'}</th>
                      <th className="p-3.5">{lang === 'bn' ? 'স্টক পরিবর্তন' : 'Update Stock'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                    {products.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="p-8 text-center text-[#667085] dark:text-slate-400">
                          {lang === 'bn' ? 'ইনভেন্টরিতে এখনো কোনো পণ্য নেই।' : 'No products in inventory yet.'}
                        </td>
                      </tr>
                    ) : (
                      products.slice((sellerProdPage - 1) * SELLER_PAGE_SIZE, sellerProdPage * SELLER_PAGE_SIZE).map((p) => {
                        const draftVal = stockEdits[p.id] ?? String(p.stock_qty);
                        return (
                          <tr key={p.id}>
                            <td className="p-3.5 font-medium text-[#101828] dark:text-slate-100">{p.name}</td>
                            <td className="p-3.5 tabular-nums font-semibold">
                              <span className={p.stock_qty <= lowStockThreshold ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}>
                                {p.stock_qty} {lang === 'bn' ? 'টি' : 'units'}
                              </span>
                            </td>
                            <td className="p-3.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="number"
                                  min={0}
                                  value={draftVal}
                                  onChange={(e) => setStockEdits((prev) => ({ ...prev, [p.id]: e.target.value }))}
                                  aria-label={`Set stock for ${p.name}`}
                                  className="w-20 px-2.5 min-h-[34px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextQty = Math.max(0, Math.round(Number(draftVal) || 0));
                                    handleUpdateStock(p.id, nextQty);
                                  }}
                                  className="px-3 min-h-[34px] rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer"
                                >
                                  {lang === 'bn' ? 'আপডেট' : 'Update'}
                                </button>
                                <button type="button" onClick={() => handleAdjustStock(p.id, 10)} className="px-3 min-h-[34px] rounded-lg bg-[#EFF6FF] dark:bg-slate-800 text-[#1746A2] dark:text-blue-400 font-semibold cursor-pointer">
                                  +10
                                </button>
                                <button type="button" onClick={() => handleAdjustStock(p.id, -1)} className="px-3 min-h-[34px] rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 cursor-pointer">
                                  -1
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
                {products.length > SELLER_PAGE_SIZE && (
                  <div className="px-4 py-3 border-t border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between text-xs text-[#667085] dark:text-slate-400">
                    <span className="tabular-nums">
                      Showing {(sellerProdPage - 1) * SELLER_PAGE_SIZE + 1}–{Math.min(sellerProdPage * SELLER_PAGE_SIZE, products.length)} of {products.length}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={sellerProdPage <= 1}
                        onClick={() => setSellerProdPage((p) => Math.max(1, p - 1))}
                        className="px-3 min-h-[34px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-40 cursor-pointer"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={sellerProdPage * SELLER_PAGE_SIZE >= products.length}
                        onClick={() => setSellerProdPage((p) => p + 1)}
                        className="px-3 min-h-[34px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'analytics' && (
              <div className="space-y-6">
                <div className={`${cardCls} p-5 flex flex-wrap items-center justify-between gap-3`}>
                  <div>
                    <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                      {lang === 'bn' ? 'উন্নত বিক্রয় ও স্টক বিশ্লেষণ' : 'Store Sales & Stock Analytics'}
                    </h2>
                    <p className="text-xs text-[#667085] dark:text-slate-400">
                      {lang === 'bn' ? `গত ${analyticsDays} দিনের বাস্তব অর্ডার ও স্টক সতর্কতা` : `Live order performance & low-stock alerts over ${analyticsDays} days`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportOrdersCsv}
                      className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-[#F8FAFC] dark:hover:bg-slate-700 text-xs font-semibold text-[#0B1F3A] dark:text-slate-100 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-[#1746A2] dark:text-blue-400" />
                      <span>{lang === 'bn' ? 'এক্সেল সেলস রিপোর্ট (.csv)' : 'Excel Sales Report (.csv)'}</span>
                    </button>
                    <div className="flex items-center gap-1.5 bg-[#F8FAFC] dark:bg-slate-800 p-1 rounded-lg border border-[#E4E7EC] dark:border-slate-700">
                      {[7, 30, 90].map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setAnalyticsDays(d)}
                          className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                            analyticsDays === d ? 'bg-[#1746A2] text-white' : 'text-[#475467] dark:text-slate-300'
                          }`}
                        >
                          {d}d
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {loadingAnalytics || !analytics ? (
                  <div className={`${cardCls} p-8 text-center text-xs text-[#667085]`}>
                    {lang === 'bn' ? 'বিশ্লেষণ লোড হচ্ছে...' : 'Loading analytics...'}
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                      {[
                        { label: lang === 'bn' ? 'অর্ডার সংখ্যা' : 'Orders', val: String(analytics.summary.totalOrders) },
                        { label: lang === 'bn' ? 'বিক্রিত ইউনিট' : 'Units Sold', val: String(analytics.summary.unitsSold) },
                        { label: lang === 'bn' ? 'মোট বিক্রয়' : 'Gross Revenue', val: formatBDT(analytics.summary.grossRevenue) },
                        { label: lang === 'bn' ? 'গড় অর্ডার মূল্য' : 'Avg Order Value', val: formatBDT(analytics.summary.averageOrderValue) },
                        { label: lang === 'bn' ? 'কম স্টক সতর্কতা' : 'Low Stock Alerts', val: String(analytics.summary.lowStockCount) },
                      ].map((k) => (
                        <div key={k.label} className={`${cardCls} p-4`}>
                          <p className="text-[11px] text-[#667085] dark:text-slate-400">{k.label}</p>
                          <p className="font-display font-bold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">{k.val}</p>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                      <div className={`${cardCls} p-5 space-y-3`}>
                        <div className="flex items-center justify-between">
                          <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                            {lang === 'bn' ? `কম স্টক সতর্কতা (≤${analytics.summary.lowStockThreshold})` : `Low Stock Alerts (≤${analytics.summary.lowStockThreshold})`}
                          </h3>
                          <button type="button" onClick={() => setTab('inventory')} className="text-xs font-semibold text-[#1746A2] dark:text-blue-400 hover:underline cursor-pointer">
                            {lang === 'bn' ? 'ইনভেন্টরি দেখুন' : 'Manage Inventory'}
                          </button>
                        </div>
                        {analytics.lowStockProducts.length === 0 ? (
                          <p className="text-xs text-emerald-700 dark:text-emerald-400">
                            {lang === 'bn' ? 'সকল পণ্যে পর্যাপ্ত স্টক রয়েছে।' : 'All store products have healthy stock levels.'}
                          </p>
                        ) : (
                          <div className="divide-y divide-[#E4E7EC] dark:divide-slate-800 text-xs">
                            {analytics.lowStockProducts.map((lp) => (
                              <div key={lp.id} className="py-2 flex items-center justify-between gap-2">
                                <span className="font-medium text-[#101828] dark:text-slate-100 truncate">{lp.name}</span>
                                <span className="font-bold text-red-600 dark:text-red-400 tabular-nums shrink-0">{lp.stock_qty} left</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className={`${cardCls} p-5 space-y-3`}>
                        <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                          {lang === 'bn' ? 'ক্যাটাগরি অনুযায়ী বিক্রয়' : 'Category Sales Breakdown'}
                        </h3>
                        {analytics.categoryBreakdown.length === 0 ? (
                          <p className="text-xs text-[#667085] dark:text-slate-400">
                            {lang === 'bn' ? 'এই সময়ে কোনো বিক্রয় তথ্য নেই।' : 'No category sales recorded in this period.'}
                          </p>
                        ) : (
                          <table className="w-full text-xs text-left">
                            <thead>
                              <tr className="border-b border-[#E4E7EC] dark:border-slate-800 text-[#667085]">
                                <th className="py-2">{lang === 'bn' ? 'ক্যাটাগরি' : 'Category'}</th>
                                <th className="py-2 text-right">{lang === 'bn' ? 'ইউনিট' : 'Units'}</th>
                                <th className="py-2 text-right">{lang === 'bn' ? 'বিক্রয়' : 'Gross'}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                              {analytics.categoryBreakdown.map((c) => (
                                <tr key={c.category_name}>
                                  <td className="py-2 font-medium">{c.category_name}</td>
                                  <td className="py-2 text-right tabular-nums">{c.units_sold}</td>
                                  <td className="py-2 text-right font-semibold tabular-nums">{formatBDT(c.gross_sales)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {tab === 'orders' && (
              <div className={`${cardCls} p-5 space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                      {lang === 'bn' ? 'অর্ডার ডেলিভারি ও ফুলফিলমেন্ট' : 'Order Fulfillment & Courier Dispatch'}
                    </h2>
                    <p className="text-xs text-[#667085] dark:text-slate-400">
                      {store?.verified === 1
                        ? lang === 'bn'
                          ? 'ভেরিফায়েড স্টোর: আইটেম ফুলফিলমেন্ট স্ট্যাটাস ও কুরিয়ার ট্র্যাকিং তথ্য আপডেট করুন।'
                          : 'Verified store: update fulfillment status and manual courier tracking details.'
                        : lang === 'bn'
                          ? 'আইটেম স্ট্যাটাস ও ট্র্যাকিং নম্বর আপডেট করুন।'
                          : 'Update item fulfillment stages and courier tracking numbers.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleExportOrdersCsv}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-[#F8FAFC] dark:hover:bg-slate-700 text-xs font-semibold text-[#0B1F3A] dark:text-slate-100 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#1746A2] dark:text-blue-400" />
                    <span>{lang === 'bn' ? 'অর্ডার এক্সেল রিপোর্ট (.csv)' : 'Download Orders Excel (.csv)'}</span>
                  </button>
                </div>
                {orders.length === 0 ? (
                  <p className="text-xs text-[#667085] dark:text-slate-400 py-6">
                    {lang === 'bn' ? 'আপনার স্টোরে এখনো কোনো অর্ডার আসেনি।' : 'No order items recorded for your store yet.'}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-800 text-[#667085] dark:text-slate-400">
                        <tr>
                          <th className="p-3">{lang === 'bn' ? 'অর্ডার #' : 'Order #'}</th>
                          <th className="p-3">{lang === 'bn' ? 'পণ্য ও ক্রেতা' : 'Product / Customer'}</th>
                          <th className="p-3">{lang === 'bn' ? 'ফুলফিলমেন্ট' : 'Fulfillment'}</th>
                          <th className="p-3">{lang === 'bn' ? 'কুরিয়ার / ট্র্যাকিং' : 'Courier & Tracking'}</th>
                          <th className="p-3 text-right">{lang === 'bn' ? 'নিট আয়' : 'Net'}</th>
                          <th className="p-3 text-right">{lang === 'bn' ? 'কার্যক্রম' : 'Actions'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                        {orders.slice((sellerOrderPage - 1) * SELLER_PAGE_SIZE, sellerOrderPage * SELLER_PAGE_SIZE).map((o) => {
                          const draft = fulfillmentDrafts[o.id] || {
                            status: o.fulfillment_status || 'pending',
                            courier: o.courier_name || '',
                            tracking: o.tracking_number || '',
                          };
                          return (
                            <tr key={o.id}>
                              <td className="p-3 font-mono font-semibold text-[#1746A2] dark:text-blue-400">
                                {o.order_number}
                                <p className="font-sans text-[11px] font-normal text-[#667085] capitalize">
                                  {localizeStatus(o.order_status || '', lang)} · {localizeStatus(o.payment_status || '', lang)}
                                </p>
                              </td>
                              <td className="p-3">
                                <p className="font-medium text-[#101828] dark:text-slate-100">{o.product_name} × {o.quantity}</p>
                                <p className="text-[11px] text-[#667085]">{o.customer_name} · {o.division}</p>
                              </td>
                              <td className="p-3">
                                <select
                                  aria-label={`Fulfillment status for ${o.order_number}`}
                                  value={draft.status}
                                  onChange={(e) =>
                                    setFulfillmentDrafts((prev) => ({
                                      ...prev,
                                      [o.id]: { ...draft, status: e.target.value },
                                    }))
                                  }
                                  className="px-2 min-h-[32px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                                >
                                  <option value="pending">Pending</option>
                                  <option value="packed">Packed</option>
                                  <option value="shipped">Shipped</option>
                                  <option value="delivered">Delivered</option>
                                </select>
                              </td>
                              <td className="p-3 space-y-1">
                                <input
                                  value={draft.courier}
                                  onChange={(e) =>
                                    setFulfillmentDrafts((prev) => ({
                                      ...prev,
                                      [o.id]: { ...draft, courier: e.target.value },
                                    }))
                                  }
                                  placeholder={lang === 'bn' ? 'কুরিয়ার কোম্পানির নাম' : 'Courier Company'}
                                  className="w-32 px-2 min-h-[28px] rounded border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] block"
                                />
                                <input
                                  value={draft.tracking}
                                  onChange={(e) =>
                                    setFulfillmentDrafts((prev) => ({
                                      ...prev,
                                      [o.id]: { ...draft, tracking: e.target.value },
                                    }))
                                  }
                                  placeholder="Tracking ID"
                                  className="w-32 px-2 min-h-[28px] rounded border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-mono block"
                                />
                              </td>
                              <td className="p-3 text-right tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                                {formatBDT(o.seller_earning)}
                              </td>
                              <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                                <button
                                  type="button"
                                  disabled={downloadingOrderId === o.order_id}
                                  onClick={() => handleDownloadSellerReceipt(o.order_id)}
                                  title={lang === 'bn' ? 'অর্ডার রসিদ (.PDF) ডাউনলোড' : 'Download Seller Receipt (.PDF)'}
                                  className="px-2.5 min-h-[36px] rounded-lg border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-[#0755E9] text-[#1746A2] dark:text-blue-300 font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  {downloadingOrderId === o.order_id ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <FileDown className="w-3.5 h-3.5" />
                                  )}
                                  <span>PDF</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={savingFulfillmentId === o.id}
                                  onClick={() => handleSaveFulfillment(o)}
                                  className="px-3 min-h-[36px] rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {savingFulfillmentId === o.id ? '...' : lang === 'bn' ? 'সংরক্ষণ' : 'Save'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {orders.length > SELLER_PAGE_SIZE && (
                      <div className="pt-3 mt-3 border-t border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between text-xs text-[#667085] dark:text-slate-400">
                        <span className="tabular-nums">
                          Showing {(sellerOrderPage - 1) * SELLER_PAGE_SIZE + 1}–{Math.min(sellerOrderPage * SELLER_PAGE_SIZE, orders.length)} of {orders.length}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={sellerOrderPage <= 1}
                            onClick={() => setSellerOrderPage((p) => Math.max(1, p - 1))}
                            className="px-3 min-h-[34px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-40 cursor-pointer"
                          >
                            Previous
                          </button>
                          <button
                            type="button"
                            disabled={sellerOrderPage * SELLER_PAGE_SIZE >= orders.length}
                            onClick={() => setSellerOrderPage((p) => p + 1)}
                            className="px-3 min-h-[34px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-40 cursor-pointer"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {tab === 'commissions' && financials && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className={`${cardCls} p-4`}>
                    <p className="text-xs text-[#667085] dark:text-slate-400">{lang === 'bn' ? 'মোট বিক্রয়' : 'Total Gross'}</p>
                    <p className="font-display font-bold text-2xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">{formatBDT(financials.grossSales)}</p>
                  </div>
                  <div className={`${cardCls} p-4`}>
                    <p className="text-xs text-[#667085] dark:text-slate-400">{lang === 'bn' ? `মোট কমিশন (${commissionPct}%)` : `Platform Commission (${commissionPct}%)`}</p>
                    <p className="font-display font-bold text-2xl text-red-600 dark:text-red-400 mt-1 tabular-nums">-{formatBDT(financials.platformCommission)}</p>
                  </div>
                  <div className={`${cardCls} p-4`}>
                    <p className="text-xs text-[#667085] dark:text-slate-400">{lang === 'bn' ? `নিট সেলার আয় (${sellerSharePct}%)` : `Net Seller Earnings (${sellerSharePct}%)`}</p>
                    <p className="font-display font-bold text-2xl text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">{formatBDT(financials.netEarnings)}</p>
                  </div>
                </div>

                <div className={`${cardCls} p-5 space-y-4`}>
                  <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                    {lang === 'bn' ? 'আইটেম ভিত্তিক কমিশন বিবরণী' : 'Order Item Commission Ledger'}
                  </h2>
                  {orders.length === 0 ? (
                    <p className="text-xs text-[#667085] dark:text-slate-400 py-4">
                      {lang === 'bn' ? 'কোনো কমিশন এন্ট্রি পাওয়া যায়নি।' : 'No commission entries recorded yet.'}
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-800 text-[#667085] dark:text-slate-400">
                          <tr>
                            <th className="p-3">{lang === 'bn' ? 'অর্ডার #' : 'Order #'}</th>
                            <th className="p-3">{lang === 'bn' ? 'পণ্য' : 'Product'}</th>
                            <th className="p-3 text-right">{lang === 'bn' ? 'সংখ্যা' : 'Qty'}</th>
                            <th className="p-3 text-right">{lang === 'bn' ? 'মোট' : 'Gross'}</th>
                            <th className="p-3 text-right">{lang === 'bn' ? 'কমিশন' : 'Commission'}</th>
                            <th className="p-3 text-right">{lang === 'bn' ? 'নিট আয়' : 'Net Earning'}</th>
                            <th className="p-3">{lang === 'bn' ? 'অবস্থা' : 'Status'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                          {orders.slice((sellerOrderPage - 1) * SELLER_PAGE_SIZE, sellerOrderPage * SELLER_PAGE_SIZE).map((o) => (
                            <tr key={o.id}>
                              <td className="p-3 font-mono font-semibold text-[#1746A2] dark:text-blue-400">{o.order_number}</td>
                              <td className="p-3 font-medium">{o.product_name}</td>
                              <td className="p-3 text-right tabular-nums">{o.quantity}</td>
                              <td className="p-3 text-right tabular-nums">{formatBDT(o.line_total)}</td>
                              <td className="p-3 text-right tabular-nums text-red-600 dark:text-red-400">
                                -{formatBDT(o.commission_amount)} ({Math.round(o.commission_rate * 100)}%)
                              </td>
                              <td className="p-3 text-right tabular-nums font-bold text-emerald-700 dark:text-emerald-400">{formatBDT(o.seller_earning)}</td>
                              <td className="p-3 capitalize">
                                {localizeStatus(o.payment_status || '', lang)} · {localizeStatus(o.order_status || '', lang)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'payouts' && financials && (
              <div className="space-y-6">
                {wallet && (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className={`${cardCls} p-4`}>
                      <p className="text-[11px] font-semibold text-[#667085] dark:text-slate-400">
                        {lang === 'bn' ? 'উত্তোলনযোগ্য ওয়ালেট' : 'Wallet Available'}
                      </p>
                      <p className="font-display font-extrabold text-xl text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
                        {formatBDT(wallet.available_balance)}
                      </p>
                    </div>
                    <div className={`${cardCls} p-4`}>
                      <p className="text-[11px] font-semibold text-[#667085] dark:text-slate-400">
                        {lang === 'bn' ? 'অপেক্ষমাণ এস্ক্রো' : 'Pending Verification'}
                      </p>
                      <p className="font-display font-extrabold text-xl text-amber-700 dark:text-amber-400 mt-1 tabular-nums">
                        {formatBDT(financials.pendingEarnings)}
                      </p>
                    </div>
                    <div className={`${cardCls} p-4`}>
                      <p className="text-[11px] font-semibold text-[#667085] dark:text-slate-400">
                        {lang === 'bn' ? 'মোট অর্জিত' : 'Lifetime Credited'}
                      </p>
                      <p className="font-display font-extrabold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">
                        {formatBDT(wallet.total_earned)}
                      </p>
                    </div>
                    <div className={`${cardCls} p-4`}>
                      <p className="text-[11px] font-semibold text-[#667085] dark:text-slate-400">
                        {lang === 'bn' ? 'পরিশোধিত পেআউট' : 'Total Paid Out'}
                      </p>
                      <p className="font-display font-extrabold text-xl text-[#1746A2] dark:text-blue-400 mt-1 tabular-nums">
                        {formatBDT(wallet.total_paid_out)}
                      </p>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <form onSubmit={handleRequestPayout} className={`lg:col-span-5 ${cardCls} p-6 space-y-4`}>
                    <div className="flex items-center justify-between">
                      <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
                        <DollarSign className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
                        <span>{lang === 'bn' ? 'পেআউট অনুরোধ' : 'Request Payout'}</span>
                      </h2>
                      <span className="text-xs font-bold text-[#1746A2] dark:text-blue-400 tabular-nums">
                        {formatBDT(financials.availableBalance)}
                      </span>
                    </div>
                    {settings?.seller_payout_rules && (
                      <p className="text-[11px] text-[#667085] dark:text-slate-300 bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 rounded-lg p-2.5">
                        {settings.seller_payout_rules}
                      </p>
                    )}
                    <div>
                      <label className="block text-xs font-medium mb-1">Amount (BDT, min {formatBDT(minWithdrawal)})</label>
                      <input type="number" min={minWithdrawal} required value={payAmount} onChange={(e) => setPayAmount(e.target.value)} className={inputCls} />
                    </div>
                    <div>
                      <label htmlFor="seller-payout-method" className="block text-xs font-medium mb-1">Method</label>
                      <select
                        id="seller-payout-method"
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.target.value as 'bkash' | 'nagad' | 'rocket' | 'bank')}
                        className={inputCls}
                      >
                        <option value="bkash">bKash</option>
                        <option value="nagad">Nagad</option>
                        <option value="rocket">Rocket</option>
                        <option value="bank">Bank Transfer</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Account / Wallet Number</label>
                      <input required value={payDetails} onChange={(e) => setPayDetails(e.target.value)} placeholder="e.g. 017XXXXXXXX or Bank A/C" className={inputCls} />
                    </div>
                    <button type="submit" className="w-full min-h-[42px] rounded-xl bg-[#1746A2] hover:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer">
                      {lang === 'bn' ? 'পেআউট অনুরোধ পাঠান' : 'Submit Payout Request'}
                    </button>
                  </form>

                  <div className={`lg:col-span-7 ${cardCls} p-6`}>
                    <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white mb-4">
                      {lang === 'bn' ? 'পেআউট ইতিহাস' : 'Payout History'}
                    </h3>
                    {payouts.length === 0 ? (
                      <p className="text-xs text-[#667085] dark:text-slate-400">
                        {lang === 'bn' ? 'এখনো কোনো পেআউট অনুরোধ করা হয়নি।' : 'No payout requests submitted yet.'}
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {payouts.map((py) => (
                          <div key={py.id} className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 flex items-center justify-between text-xs">
                            <div>
                              <p className="font-bold text-[#101828] dark:text-white tabular-nums">{formatBDT(py.amount)} · {py.method.toUpperCase()}</p>
                              <p className="text-[#667085] dark:text-slate-400">{py.account_details} · {py.requested_at.slice(0, 10)}</p>
                            </div>
                            <span className="capitalize font-semibold text-[#1746A2] dark:text-blue-400">{localizeStatus(py.status, lang)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className={`${cardCls} p-6`}>
                  <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white mb-3">
                    {lang === 'bn' ? 'ওয়ালেট ও লেজার বিবরণী' : 'Wallet & Ledger Entries'}
                  </h3>
                  {ledger.length === 0 ? (
                    <p className="text-xs text-[#667085] dark:text-slate-400">
                      {lang === 'bn' ? 'পেমেন্ট যাচাইয়ের পর এখানে লেজার এন্ট্রি দেখা যাবে।' : 'Verified payment credits, refunds, and payout debits will appear here.'}
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                          <tr>
                            <th className="p-3">{lang === 'bn' ? 'তারিখ' : 'Date'}</th>
                            <th className="p-3">{lang === 'bn' ? 'ধরন' : 'Type'}</th>
                            <th className="p-3">{lang === 'bn' ? 'অর্ডার #' : 'Order #'}</th>
                            <th className="p-3">{lang === 'bn' ? 'বিবরণ' : 'Note'}</th>
                            <th className="p-3 text-right">{lang === 'bn' ? 'পরিমাণ' : 'Amount'}</th>
                            <th className="p-3 text-right">{lang === 'bn' ? 'ব্যালেন্স' : 'Balance'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                          {ledger.map((row) => (
                            <tr key={row.id}>
                              <td className="p-3 text-[#667085] dark:text-slate-400 tabular-nums">{row.created_at.slice(0, 16)}</td>
                              <td className="p-3 font-semibold">{localizeStatus(row.entry_type, lang)}</td>
                              <td className="p-3 font-mono text-[#1746A2] dark:text-blue-400">{row.order_number || '—'}</td>
                              <td className="p-3 text-[#475467] dark:text-slate-300">{row.note || '—'}</td>
                              <td
                                className={`p-3 text-right font-bold tabular-nums ${
                                  row.amount >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {row.amount >= 0 ? `+${formatBDT(row.amount)}` : formatBDT(row.amount)}
                              </td>
                              <td className="p-3 text-right tabular-nums font-semibold">{formatBDT(row.balance_after)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'reviews' && (
              <div className={`${cardCls} p-6 space-y-3`}>
                <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                  {lang === 'bn' ? 'পণ্যের রিভিউ' : 'Product Reviews'}
                </h2>
                {reviews.length === 0 ? (
                  <p className="text-xs text-[#667085] dark:text-slate-400">
                    {lang === 'bn' ? 'আপনার পণ্যে এখনো কোনো ক্রেতা রিভিউ নেই।' : 'No buyer reviews yet for your products.'}
                  </p>
                ) : (
                  reviews.map((r) => (
                    <div key={r.id} className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 text-xs">
                      <p className="font-semibold text-[#101828] dark:text-white">{r.product_name} · {r.rating}/5</p>
                      <p className="text-[#667085] dark:text-slate-300 mt-1">"{r.comment}" — {r.user_name}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === 'ranking-rewards' && (
              <Suspense
                fallback={
                  <div className={`${cardCls} p-8 flex items-center justify-center gap-2 text-xs text-[#667085]`}>
                    <Loader2 className="w-4 h-4 animate-spin text-[#1746A2]" />
                    <span>Loading Seller Ranking & Mystery Box Rewards...</span>
                  </div>
                }
              >
                <SellerRankRewardsPanel lang={lang} />
              </Suspense>
            )}

            {tab === 'premium' && (
              <Suspense
                fallback={
                  <div className={`${cardCls} p-8 flex items-center justify-center gap-2 text-xs text-[#667085]`}>
                    <Loader2 className="w-4 h-4 animate-spin text-[#1746A2]" />
                    <span>Loading Seller Premium Plans...</span>
                  </div>
                }
              >
                <CustomerPremiumPanel user={user} role="seller" lang={lang} onRefreshUser={refreshCurrentUser} />
              </Suspense>
            )}

            {tab === 'ai-support' && (
              <Suspense
                fallback={
                  <div className={`${cardCls} p-8 flex items-center justify-center gap-2 text-xs text-[#667085]`}>
                    <Loader2 className="w-4 h-4 animate-spin text-[#1746A2]" />
                    <span>Loading Seller AI Support...</span>
                  </div>
                }
              >
                <SellerAiSupportPanel storeName={store?.name} lang={lang} />
              </Suspense>
            )}

            {tab === 'support-tickets' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <form onSubmit={handleSubmitSellerTicket} className={`lg:col-span-5 ${cardCls} p-6 space-y-3.5`}>
                  <div>
                    <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                      {lang === 'bn' ? 'সাপোর্ট টিকেট খুলুন' : 'Open Seller Support Ticket'}
                    </h2>
                    <p className="text-xs text-[#667085] dark:text-slate-400 mt-0.5">
                      {lang === 'bn'
                        ? 'পেআউট, অর্ডার বা সেলার অ্যাকাউন্ট সংক্রান্ত সহায়তার জন্য টিকেট পাঠান।'
                        : 'Reach NEXORA Seller Operations for payouts, orders, verification, or store technical help.'}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="seller-ticket-cat" className="block text-xs font-medium mb-1">
                        {lang === 'bn' ? 'ক্যাটাগরি' : 'Category'}
                      </label>
                      <select
                        id="seller-ticket-cat"
                        value={ticketCategory}
                        onChange={(e) => setTicketCategory(e.target.value)}
                        className={compactInputCls}
                      >
                        <option value="Seller">Seller Operations</option>
                        <option value="Payment">Payment / Payout</option>
                        <option value="Order">Order / Fulfillment</option>
                        <option value="Delivery">Delivery / Courier</option>
                        <option value="Account">Account / Verification</option>
                        <option value="Technical Issue">Technical Issue</option>
                        <option value="Others">Others</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="seller-ticket-prio" className="block text-xs font-medium mb-1">
                        {lang === 'bn' ? 'অগ্রাধিকার' : 'Priority'}
                      </label>
                      <select
                        id="seller-ticket-prio"
                        value={ticketPriority}
                        onChange={(e) => setTicketPriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')}
                        className={compactInputCls}
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">{lang === 'bn' ? 'বিষয় *' : 'Subject *'}</label>
                    <input
                      required
                      maxLength={200}
                      value={ticketSubject}
                      onChange={(e) => setTicketSubject(e.target.value)}
                      placeholder={lang === 'bn' ? 'সমস্যার সংক্ষিপ্ত শিরোনাম' : 'Brief summary of your issue'}
                      className={inputCls}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">{lang === 'bn' ? 'বিস্তারিত বার্তা *' : 'Message *'}</label>
                    <textarea
                      required
                      rows={4}
                      maxLength={4000}
                      value={ticketMessage}
                      onChange={(e) => setTicketMessage(e.target.value)}
                      placeholder={lang === 'bn' ? 'অর্ডার নম্বর বা বিস্তারিত তথ্য লিখুন...' : 'Include Order ID, TrxID, or details...'}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#101828] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-dashed border-[#1746A2]/50 text-[#1746A2] dark:text-blue-400 text-xs font-semibold cursor-pointer">
                      <Paperclip className="w-3.5 h-3.5" />
                      <span>
                        {uploadingTicketAttach
                          ? 'Uploading...'
                          : ticketAttachmentUrl
                            ? 'Screenshot Attached'
                            : lang === 'bn'
                              ? 'স্ক্রিনশট সংযুক্ত করুন'
                              : 'Attach Screenshot'}
                      </span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/avif"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) handleUploadTicketAttachment(f, 'new');
                        }}
                        className="sr-only"
                      />
                    </label>
                    {ticketAttachmentPreview && (
                      <img src={ticketAttachmentPreview} alt="Ticket attachment preview" className="w-10 h-10 rounded-lg object-cover border border-[#E4E7EC]" />
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={submittingTicket || uploadingTicketAttach}
                    className="w-full min-h-[42px] rounded-xl bg-[#1746A2] hover:bg-[#2563EB] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{submittingTicket ? 'Submitting...' : lang === 'bn' ? 'টিকেট জমা দিন' : 'Submit Support Ticket'}</span>
                  </button>
                </form>

                <div className={`lg:col-span-7 ${cardCls} p-6 space-y-4`}>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                      {lang === 'bn' ? 'আপনার সাপোর্ট টিকেটসমূহ' : 'Your Seller Support Tickets'}
                    </h3>
                    <button
                      type="button"
                      onClick={loadSellerTickets}
                      className="text-xs font-semibold text-[#1746A2] dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}
                    </button>
                  </div>

                  {loadingTickets ? (
                    <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#667085]">
                      <Loader2 className="w-4 h-4 animate-spin text-[#1746A2]" />
                      <span>Loading support tickets...</span>
                    </div>
                  ) : tickets.length === 0 ? (
                    <p className="text-xs text-[#667085] dark:text-slate-400 py-4">
                      {lang === 'bn' ? 'এখনো কোনো সাপোর্ট টিকেট খোলা হয়নি।' : 'No support tickets submitted yet.'}
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {tickets.map((tk) => (
                        <button
                          key={tk.id}
                          type="button"
                          onClick={() => handleOpenTicketThread(tk)}
                          className="w-full text-left p-4 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 hover:border-[#1746A2] transition-colors space-y-1.5 cursor-pointer"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-bold text-[#1746A2] dark:text-blue-400">
                                {tk.ticket_code || `#${tk.id}`}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 text-[10px] font-semibold">
                                {tk.category}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-bold uppercase">
                                {tk.priority || 'medium'}
                              </span>
                            </div>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                tk.status === 'resolved' || tk.status === 'closed'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                  : tk.status === 'waiting_customer'
                                    ? 'bg-blue-50 text-[#1746A2] dark:bg-blue-950/60 dark:text-blue-300'
                                    : 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                              }`}
                            >
                              {tk.status.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <p className="font-semibold text-xs text-[#0B1F3A] dark:text-white">{tk.subject}</p>
                          <div className="flex items-center justify-between text-[11px] text-[#667085] dark:text-slate-400">
                            <span className="inline-flex items-center gap-1">
                              <MessageSquare className="w-3 h-3" />
                              <span>{tk.message_count ?? 1} messages · Click to view thread</span>
                            </span>
                            <span className="tabular-nums">{String(tk.updated_at || tk.created_at).slice(0, 16).replace('T', ' ')}</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'notifications' && (
              <div className={`${cardCls} p-6 space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                      {lang === 'bn' ? 'সেলার ও অর্ডার নোটিফিকেশন' : 'Seller & Order Notifications'}
                    </h2>
                    <p className="text-xs text-[#667085] dark:text-slate-400">
                      {lang === 'bn'
                        ? 'নতুন অর্ডার, ক্রেতার ডেলিভারি ঠিকানা এবং PDF রসিদ সরাসরি এখান থেকে দেখুন।'
                        : 'Instant alerts with your store-scoped items, customer delivery info, and PDF receipt download.'}
                    </p>
                  </div>
                  {unreadNotificationsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => handleMarkNotificationsRead()}
                      className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg border border-[#DCE5F5] dark:border-slate-700 bg-[#F5F9FF] dark:bg-slate-800 text-xs font-semibold text-[#1746A2] dark:text-blue-300 cursor-pointer"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      <span>{lang === 'bn' ? 'সবগুলো পঠিত চিহ্নিত করুন' : `Mark All Read (${unreadNotificationsCount})`}</span>
                    </button>
                  )}
                </div>

                {notifications.length === 0 ? (
                  <p className="text-xs text-[#667085] dark:text-slate-400">
                    {lang === 'bn' ? 'এখনো কোনো নোটিফিকেশন নেই।' : 'No notifications yet.'}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {notifications.map((n) => {
                      let orderMeta: SellerOrderNotificationMeta | null = null;
                      if (n.metadata_json) {
                        try {
                          const parsed = JSON.parse(n.metadata_json) as SellerOrderNotificationMeta;
                          if (parsed && parsed.type === 'seller_order' && Array.isArray(parsed.items)) {
                            orderMeta = parsed;
                          }
                        } catch {
                          orderMeta = null;
                        }
                      }
                      const isUnread = Number(n.is_read ?? 1) === 0;
                      return (
                        <div
                          key={n.id}
                          onClick={() => {
                            if (isUnread) handleMarkNotificationsRead(n.id);
                          }}
                          className={`p-4 rounded-xl border text-xs space-y-3 transition-colors ${
                            isUnread
                              ? 'bg-[#F5F9FF] dark:bg-slate-800/90 border-[#1746A2]/40'
                              : 'bg-[#F8FAFC] dark:bg-slate-800 border-[#E4E7EC] dark:border-slate-700'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                {isUnread && <span className="w-2 h-2 rounded-full bg-[#0755E9]" />}
                                <p className="font-semibold text-[#101828] dark:text-white">{n.title}</p>
                              </div>
                              <p className="text-[#667085] dark:text-slate-300">{n.message}</p>
                            </div>
                            <span className="text-[11px] text-[#667085] dark:text-slate-400 tabular-nums shrink-0">
                              {String(n.created_at || '').slice(0, 16).replace('T', ' ')}
                            </span>
                          </div>

                          {orderMeta && (
                            <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E4E7EC] dark:border-slate-800">
                                <div>
                                  <p className="font-mono font-bold text-[#1746A2] dark:text-blue-400">
                                    {orderMeta.orderNumber}
                                  </p>
                                  <p className="text-[11px] text-[#475467] dark:text-slate-300">
                                    Customer: <strong>{orderMeta.customerName}</strong> ({orderMeta.customerPhone}) ·{' '}
                                    {orderMeta.deliveryAddress}
                                  </p>
                                  <p className="text-[11px] text-[#667085] dark:text-slate-400 uppercase">
                                    {orderMeta.paymentMethod} · {orderMeta.paymentStatus} · Store Subtotal:{' '}
                                    <strong className="text-[#0B1F3A] dark:text-white">{formatBDT(orderMeta.totalAmountForSeller)}</strong>
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  disabled={downloadingOrderId === orderMeta.orderId}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDownloadSellerReceipt(orderMeta!.orderId);
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {downloadingOrderId === orderMeta.orderId ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <FileDown className="w-3.5 h-3.5" />
                                  )}
                                  <span>{lang === 'bn' ? 'রসিদ ডাউনলোড (.PDF)' : 'Download Receipt (.PDF)'}</span>
                                </button>
                              </div>

                              <div className="space-y-2">
                                {orderMeta.items.map((item, idx) => (
                                  <div
                                    key={`${orderMeta!.orderId}-${item.productId}-${idx}`}
                                    className="flex items-center justify-between gap-3 py-1.5 border-b last:border-b-0 border-dashed border-[#E4E7EC] dark:border-slate-800"
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      {item.imageUrl ? (
                                        <img
                                          src={item.imageUrl}
                                          alt={item.productName}
                                          loading="lazy"
                                          className="w-10 h-10 rounded-lg object-cover border border-[#E4E7EC] shrink-0"
                                        />
                                      ) : (
                                        <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                                          <Package className="w-4 h-4 text-slate-400" />
                                        </div>
                                      )}
                                      <div className="min-w-0">
                                        <p className="font-semibold text-[#101828] dark:text-slate-100 truncate">
                                          {item.productName}
                                        </p>
                                        <p className="text-[11px] text-[#667085] dark:text-slate-400">
                                          {item.variantLabel || 'Standard'} × {item.quantity} · Unit: {formatBDT(item.finalUnitPrice)}
                                          {item.discountPercent > 0 && ` (-${item.discountPercent}%)`}
                                        </p>
                                      </div>
                                    </div>
                                    <span className="font-bold text-[#1746A2] dark:text-blue-400 tabular-nums shrink-0">
                                      {formatBDT(item.lineTotal)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>

      {/* Seller Support Ticket Conversation Thread Modal */}
      {activeTicket && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setActiveTicket(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl max-w-xl w-full overflow-hidden shadow-2xl max-h-[88vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-[#1746A2] dark:text-blue-400">
                    {activeTicket.ticket_code || `#${activeTicket.id}`}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-[#EAF2FF] text-[#1746A2] text-[10px] font-bold uppercase">
                    {activeTicket.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white truncate mt-0.5">
                  {activeTicket.subject}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveTicket(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 flex-1 bg-[#F8FAFC] dark:bg-slate-950/60 text-xs">
              {loadingThread ? (
                <div className="py-8 flex items-center justify-center gap-2 text-[#667085]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#1746A2]" />
                  <span>Loading conversation...</span>
                </div>
              ) : (
                ticketMessages.map((m) => {
                  const isStaff = m.sender_role === 'admin';
                  return (
                    <div
                      key={m.id}
                      className={`p-3.5 rounded-xl border ${
                        isStaff
                          ? 'bg-[#EAF2FF] dark:bg-slate-800 border-[#CFE0FF] dark:border-slate-700 mr-6'
                          : 'bg-white dark:bg-slate-900 border-[#E4E7EC] dark:border-slate-700 ml-6'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-bold text-[#0B1F3A] dark:text-white">
                          {m.sender_name}{' '}
                          <span className="text-[10px] font-semibold uppercase text-[#1746A2] dark:text-blue-400">
                            ({isStaff ? 'NEXORA Support' : m.sender_role})
                          </span>
                        </span>
                        <span className="text-[10px] text-[#667085] tabular-nums">
                          {String(m.created_at || '').slice(0, 16).replace('T', ' ')}
                        </span>
                      </div>
                      <p className="text-[#334155] dark:text-slate-200 whitespace-pre-wrap">{m.message}</p>
                      {m.attachment_url && (
                        <button
                          type="button"
                          onClick={() => handleOpenAttachmentPreview(m.attachment_url!, `Attachment — ${activeTicket.ticket_code || activeTicket.id}`)}
                          className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[#1746A2] hover:underline cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>View Screenshot Attachment</span>
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
            {activeTicket.status !== 'closed' ? (
              <form onSubmit={handleSendSellerTicketReply} className="p-4 border-t border-[#E4E7EC] dark:border-slate-800 space-y-2.5 bg-white dark:bg-slate-900 text-xs">
                <textarea
                  required
                  rows={2}
                  value={replyMessage}
                  onChange={(e) => setReplyMessage(e.target.value)}
                  placeholder={lang === 'bn' ? 'আপনার উত্তর লিখুন...' : 'Write your reply...'}
                  className="w-full px-3 py-2 rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg border border-dashed border-[#1746A2]/50 text-[#1746A2] font-semibold cursor-pointer">
                      <Paperclip className="w-3.5 h-3.5" />
                      <span>{uploadingReplyAttach ? 'Uploading...' : replyAttachmentUrl ? 'Attached' : 'Attach'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/avif"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) handleUploadTicketAttachment(f, 'reply');
                        }}
                        className="sr-only"
                      />
                    </label>
                    {replyAttachmentPreview && (
                      <img src={replyAttachmentPreview} alt="Reply preview" className="w-8 h-8 rounded object-cover border" />
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={sendingReply || uploadingReplyAttach}
                    className="inline-flex items-center gap-1.5 px-4 min-h-[36px] rounded-xl bg-[#1746A2] hover:bg-[#2563EB] text-white font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{sendingReply ? 'Sending...' : 'Send Reply'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <div className="p-3 bg-slate-50 dark:bg-slate-800 text-center text-xs text-[#667085]">
                This support ticket is closed.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Protected Attachment Preview Modal */}
      {previewModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => {
            if (previewModal.objectUrl) URL.revokeObjectURL(previewModal.objectUrl);
            setPreviewModal(null);
          }}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">{previewModal.title}</h3>
              <button
                type="button"
                onClick={() => {
                  if (previewModal.objectUrl) URL.revokeObjectURL(previewModal.objectUrl);
                  setPreviewModal(null);
                }}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex items-center justify-center min-h-[220px] bg-[#F7F9FD] dark:bg-slate-950">
              {previewModal.loading ? (
                <p className="text-xs text-[#667085]">Loading protected attachment...</p>
              ) : previewModal.error ? (
                <p className="text-xs text-red-600">{previewModal.error}</p>
              ) : (
                <img src={previewModal.objectUrl} alt={previewModal.title} className="max-h-[70vh] w-auto rounded-lg border border-[#E4E7EC]" />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
