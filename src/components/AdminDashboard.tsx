import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Award,
  BadgeCheck,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  CreditCard,
  Crown,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FolderTree,
  Gift,
  Globe,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  LayoutTemplate,
  LifeBuoy,
  LogOut,
  Maximize2,
  Megaphone,
  Menu,
  MessageSquare,
  Minimize2,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Percent,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Star,
  Store as StoreIcon,
  Trash2,
  TrendingUp,
  Truck,
  UploadCloud,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AdminAnalyticsResponse,
  AdminUserSummary,
  AiKnowledgeArticle,
  AiOrderRequestRecord,
  Banner,
  Campaign,
  Category,
  Coupon,
  CourierShipment,
  DeliveryZone,
  FaqItem,
  FinancialReportResponse,
  FraudAlert,
  HomepageSectionConfig,
  Order,
  OrderItem,
  PaymentAuditLog,
  PaymentMethodConfig,
  PaymentSubmission,
  PaymentTransaction,
  Payout,
  Product,
  ProductAssistantOutput,
  ProductStatus,
  Review,
  SettingsHistoryEntry,
  SiteSettings,
  Store,
  SupportTicket,
  User,
} from '../types.ts';
import { apiFetch, escapeCsvCell, fetchAuthorizedBlobUrl, formatBDT } from '../lib/api.ts';
import { type AppLanguage, localizeStatus } from '../lib/i18n.ts';
import { realtimeClient } from '../lib/realtime.ts';
import { KpiSparkBars, SalesOverviewLineChart, TopCategoriesDonutChart } from './AdminAnalyticsCharts.tsx';
import { AdminOrderDetailModal } from './AdminOrderDetailModal.tsx';
import { ProductImageManager } from './ProductImageManager.tsx';
import { ProductVisual } from './ProductVisual.tsx';

const AdminSettingsCenter = React.lazy(() =>
  import('./AdminSettingsCenter.tsx').then((m) => ({ default: m.AdminSettingsCenter }))
);
const AdminFacebookPublisher = React.lazy(() =>
  import('./AdminFacebookPublisher.tsx').then((m) => ({ default: m.AdminFacebookPublisher }))
);
const AdminFacebookImportCenter = React.lazy(() =>
  import('./AdminFacebookImportCenter.tsx').then((m) => ({ default: m.AdminFacebookImportCenter }))
);
const AdminAiControlCenter = React.lazy(() =>
  import('./AdminAiControlCenter.tsx').then((m) => ({ default: m.AdminAiControlCenter }))
);
const AdminCommerceHub = React.lazy(() =>
  import('./AdminCommerceHub.tsx').then((m) => ({ default: m.AdminCommerceHub }))
);
const AdminPerformanceMonitor = React.lazy(() =>
  import('./AdminPerformanceMonitor.tsx').then((m) => ({ default: m.AdminPerformanceMonitor }))
);
const AdminPremiumPaymentsPanel = React.lazy(() =>
  import('./AdminPremiumPaymentsPanel.tsx').then((m) => ({ default: m.AdminPremiumPaymentsPanel }))
);
const AdminSupportTicketsPanel = React.lazy(() =>
  import('./AdminSupportTicketsPanel.tsx').then((m) => ({ default: m.AdminSupportTicketsPanel }))
);
const AdminMysteryBoxPanel = React.lazy(() =>
  import('./AdminMysteryBoxPanel.tsx').then((m) => ({ default: m.AdminMysteryBoxPanel }))
);
import type { AdminAiAnalyticsData, AdminAiOverviewData } from './AdminAiControlCenter.tsx';

function formatRelativeTime(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return 'just now';
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) return s;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return `${Math.max(1, diffSec)}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDisplayDate(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '—';
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) return s.slice(0, 10);
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function parseProductGallery(p: Product): string[] {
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

function parseProductVariantsText(p: Product): string {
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

async function optimizeBannerImage(file: File): Promise<string> {
  const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif'];
  if (!allowed.includes(file.type.toLowerCase())) {
    throw new Error('Supported banner formats: JPG, JPEG, PNG, WEBP, or AVIF.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Banner image must be 10 MB or smaller before optimization.');
  }

  return new Promise<string>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxWidth = 1600;
        const maxHeight = 900;
        let width = img.naturalWidth || maxWidth;
        let height = img.naturalHeight || maxHeight;
        const ratio = Math.min(1, maxWidth / width, maxHeight / height);
        width = Math.max(1, Math.round(width * ratio));
        height = Math.max(1, Math.round(height * ratio));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Canvas context unavailable for image optimization.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);

        const mime = 'image/webp';
        let quality = 0.86;
        let dataUrl = canvas.toDataURL(mime, quality);
        while (dataUrl.length * 0.75 > 2.2 * 1024 * 1024 && quality > 0.52) {
          quality -= 0.1;
          dataUrl = canvas.toDataURL(mime, quality);
        }
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err instanceof Error ? err : new Error('Failed to optimize banner image.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Selected file could not be read as an image.'));
    };
    img.src = objectUrl;
  });
}

interface AdminDashboardProps {
  user: User;
  lang?: AppLanguage;
  onBackToStorefront: () => void;
  onRefreshBootstrap: () => void;
  onUserUpdated?: (user: User) => void;
  onLogout?: () => void;
}

type AdminTab =
  | 'overview'
  | 'commerce_hub'
  | 'ai_pro'
  | 'facebook_import'
  | 'facebook_sync'
  | 'products'
  | 'categories'
  | 'sellers'
  | 'customers'
  | 'orders'
  | 'marketing'
  | 'sales'
  | 'analytics'
  | 'messages'
  | 'support'
  | 'payments'
  | 'fraud'
  | 'commissions'
  | 'payouts'
  | 'delivery'
  | 'coupons'
  | 'reviews'
  | 'banners'
  | 'homepage'
  | 'reports'
  | 'notifications'
  | 'performance'
  | 'settings';

interface AdminPayload {
  kpis: {
    totalOrderValue: number;
    confirmedSales: number;
    pendingPayments: number;
    verifiedPayments: number;
    platformCommission: number;
    sellerEarnings: number;
    refunds: number;
    totalPayouts: number;
    codTotal: number;
    bkashTotal: number;
    totalOrders: number;
    pendingOrders?: number;
    totalCustomers: number;
    totalSellers: number;
    pendingSellers?: number;
    totalProducts: number;
    lowStockCount?: number;
    lowStockThreshold?: number;
    openFraudAlerts?: number;
  };
  lowStockProducts?: Array<{
    id: number;
    name: string;
    brand: string;
    category_name: string;
    store_name: string;
    stock_qty: number;
    selling_price: number;
    status: string;
  }>;
  recentTransactions?: Array<{
    id: string;
    order_number: string;
    customer_name: string;
    payment_method: string;
    amount: number;
    status: string;
    trx_id: string;
    created_at: string;
  }>;
  orders: Order[];
  products: Product[];
  categories: Category[];
  stores: Store[];
  customers: Array<{
    id: number;
    name: string;
    email: string;
    phone: string;
    division: string;
    loyalty_points?: number;
    referral_code?: string;
    is_suspended?: number;
    premium_status?: string;
    premium_plan_name?: string;
    premium_expires_at?: string;
    order_count: number;
    total_spent: number;
  }>;
  payouts: Payout[];
  commissions: OrderItem[];
  deliveryZones: DeliveryZone[];
  coupons: Coupon[];
  reviews: Review[];
  banners: Banner[];
  returnRequests: Array<{ id: number; order_id: number; order_number: string; total_amount: number; customer_name: string; reason: string; status: string }>;
  notifications: Array<{ id: number; title: string; message: string; created_at: string }>;
  activityLogs: Array<{ id: number; actor_name: string; actor_role: string; action: string; target_type: string; target_id: string; details: string; created_at: string }>;
  paymentMethods: PaymentMethodConfig[];
  faqs: FaqItem[];
  supportTickets: SupportTicket[];
  campaigns: Campaign[];
  settingsHistory: SettingsHistoryEntry[];
  admins: AdminUserSummary[];
  settings: SiteSettings;
  fraudAlerts?: FraudAlert[];
  paymentTransactions?: PaymentTransaction[];
  courierShipments?: CourierShipment[];
  aiPendingOrderCount?: number;
}

export function AdminDashboard({ user, lang = 'en', onBackToStorefront, onRefreshBootstrap, onUserUpdated, onLogout }: AdminDashboardProps) {
  const isBn = lang === 'bn';
  const [tab, setTab] = useState<AdminTab>('overview');
  const [data, setData] = useState<AdminPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');
  const [fbPendingCount, setFbPendingCount] = useState(0);
  const [fbImportCount, setFbImportCount] = useState(0);
  const [fbTargetProductId, setFbTargetProductId] = useState<number | null>(null);

  // Premium UI Shell & Navigation States
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [dateMenuOpen, setDateMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Unified Hub Sub-tabs
  const [marketingSubTab, setMarketingSubTab] = useState<'banners' | 'campaigns' | 'reviews' | 'homepage'>('banners');
  const [messagesSubTab, setMessagesSubTab] = useState<'tickets' | 'notifications'>('tickets');
  const [revenueSubTab, setRevenueSubTab] = useState<'commissions' | 'payouts' | 'payments' | 'fraud'>('commissions');
  const [sellersSubTab, setSellersSubTab] = useState<'stores' | 'rewards'>('stores');
  const [paymentHubMode, setPaymentHubMode] = useState<'premium' | 'orders'>('premium');
  const [premiumPendingCount, setPremiumPendingCount] = useState(0);

  // Real-Time Period Analytics State
  const [analyticsRange, setAnalyticsRange] = useState<'today' | '7d' | '30d' | '90d' | 'custom'>('30d');
  const [customDateFrom, setCustomDateFrom] = useState(() => new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  const [customDateTo, setCustomDateTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [analyticsData, setAnalyticsData] = useState<AdminAnalyticsResponse | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  // Order Detail Modal, Commission Rate Editor, Ticket Reply & Campaign Create
  const [selectedOrderForModal, setSelectedOrderForModal] = useState<Order | null>(null);
  const [commissionRateInput, setCommissionRateInput] = useState('10');
  const [commissionSaving, setCommissionSaving] = useState(false);
  const [campTitle, setCampTitle] = useState('');
  const [campSub, setCampSub] = useState('');
  const [campBadge, setCampBadge] = useState('');
  const [campDiscount, setCampDiscount] = useState('');
  const [campFlag, setCampFlag] = useState('flash');

  // Product filters & bulk
  const [prodSearch, setProdSearch] = useState('');
  const [prodCatFilter, setProdCatFilter] = useState('');
  const [prodStatusFilter, setProdStatusFilter] = useState<'all' | 'pending_review' | 'draft' | 'approved' | 'published' | 'rejected' | 'archived'>('all');
  const [selectedProdIds, setSelectedProdIds] = useState<number[]>([]);
  const [csvText, setCsvText] = useState('');
  const [showCsvBox, setShowCsvBox] = useState(false);
  const [adminProdPage, setAdminProdPage] = useState(1);
  const [adminCustPage, setAdminCustPage] = useState(1);
  const [adminOrderPage, setAdminOrderPage] = useState(1);
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('all');
  const ADMIN_PAGE_SIZE = 25;

  // Add Product modal/form
  const [newProdName, setNewProdName] = useState('');
  const [newProdBrand, setNewProdBrand] = useState('');
  const [newProdCatId, setNewProdCatId] = useState(1);
  const [newProdSubcat, setNewProdSubcat] = useState('');
  const [newProdVariants, setNewProdVariants] = useState('');
  const [newProdRefPrice, setNewProdRefPrice] = useState('1000');
  const [newProdStock, setNewProdStock] = useState('20');
  const [newProdImages, setNewProdImages] = useState<string[]>([]);
  const [newProdUploading, setNewProdUploading] = useState(false);
  const [newProdDesc, setNewProdDesc] = useState('');
  const [newProdStatus, setNewProdStatus] = useState<'draft' | 'approved' | 'published'>('published');
  const [newProdSeoTitle, setNewProdSeoTitle] = useState('');
  const [newProdSeoDesc, setNewProdSeoDesc] = useState('');
  const [newProdAiBusy, setNewProdAiBusy] = useState(false);
  const [rejectProdModal, setRejectProdModal] = useState<{ id: number; name: string; reason: string } | null>(null);
  const [prodActionBusyId, setProdActionBusyId] = useState<number | null>(null);

  // New / Edit Category
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [newCatParentId, setNewCatParentId] = useState('');
  const [newCatIconName, setNewCatIconName] = useState('Package');
  const [newCatImageUrl, setNewCatImageUrl] = useState('');
  const [editingCatId, setEditingCatId] = useState<number | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatDesc, setEditCatDesc] = useState('');
  const [editCatParentId, setEditCatParentId] = useState('');
  const [editCatSortOrder, setEditCatSortOrder] = useState('0');
  const [editCatIconName, setEditCatIconName] = useState('Package');
  const [editCatImageUrl, setEditCatImageUrl] = useState('');
  const [popularCatsEnabled, setPopularCatsEnabled] = useState(true);
  const [popularCatsAutoRank, setPopularCatsAutoRank] = useState(true);
  const [popularCatsBusy, setPopularCatsBusy] = useState(false);
  const [catImgUploading, setCatImgUploading] = useState(false);
  const [catSearchQuery, setCatSearchQuery] = useState('');
  const [catFilterMode, setCatFilterMode] = useState<'all' | 'top' | 'sub' | 'active' | 'hidden'>('all');
  const [deleteCatModal, setDeleteCatModal] = useState<{ category: Category; reassignTo: string; busy: boolean } | null>(null);

  // New Coupon
  const [cpCode, setCpCode] = useState('');
  const [cpType, setCpType] = useState<'percent' | 'fixed'>('percent');
  const [cpVal, setCpVal] = useState('10');
  const [cpMin, setCpMin] = useState('1000');
  const [cpMaxUses, setCpMaxUses] = useState('0');
  const [cpPerUserLimit, setCpPerUserLimit] = useState('0');
  const [cpExpiresAt, setCpExpiresAt] = useState('');

  // New Banner
  const [bnTitle, setBnTitle] = useState('');
  const [bnSub, setBnSub] = useState('');
  const [bnImg, setBnImg] = useState('');
  const [bnUploading, setBnUploading] = useState(false);
  const [bnUseUrl, setBnUseUrl] = useState(false);

  // Admin-issued password reset code state
  const [issuedResetCode, setIssuedResetCode] = useState<{
    userName: string;
    email: string;
    code: string;
    expiresAt: string;
  } | null>(null);

  // Settings / Homepage
  const [announcementsText, setAnnouncementsText] = useState('');
  const [supportPhone, setSupportPhone] = useState('');
  const [supportEmail, setSupportEmail] = useState('');
  const [bkashNum, setBkashNum] = useState('');
  const [dealSlug, setDealSlug] = useState('');
  const [sectionsConfig, setSectionsConfig] = useState<HomepageSectionConfig[]>([]);

  // Inline Product Edit
  const [editingProdId, setEditingProdId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editBrand, setEditBrand] = useState('');
  const [editCatId, setEditCatId] = useState<number>(1);
  const [editSubcat, setEditSubcat] = useState('');
  const [editVariants, setEditVariants] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editRefPrice, setEditRefPrice] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editDiscount, setEditDiscount] = useState('');
  const [editStock, setEditStock] = useState('');
  const [editCondition, setEditCondition] = useState<'new' | 'refurbished'>('new');
  const [editFreeDelivery, setEditFreeDelivery] = useState(false);
  const [editIsFeatured, setEditIsFeatured] = useState(false);
  const [editIsFlashSale, setEditIsFlashSale] = useState(false);
  const [editIsTrending, setEditIsTrending] = useState(false);
  const [editIsBestSeller, setEditIsBestSeller] = useState(false);
  const [editImages, setEditImages] = useState<string[]>([]);
  const [editUploading, setEditUploading] = useState(false);
  const [editStatus, setEditStatus] = useState<ProductStatus>('approved');
  const [editSeoTitle, setEditSeoTitle] = useState('');
  const [editSeoDesc, setEditSeoDesc] = useState('');
  const [editRejectionReason, setEditRejectionReason] = useState('');
  const [editAiBusy, setEditAiBusy] = useState(false);

  // Inline Delivery Edit
  const [editingZoneId, setEditingZoneId] = useState<number | null>(null);
  const [zoneStd, setZoneStd] = useState('');
  const [zoneExp, setZoneExp] = useState('');
  const [zoneThr, setZoneThr] = useState('');
  const [zoneDays, setZoneDays] = useState('');

  // Inline Order Tracking Edit & Manual Shipments
  const [trackingEdits, setTrackingEdits] = useState<
    Record<number, { tracking: string; courier: string; deliveryCharge: string; shipmentStatus: string }>
  >({});
  const [selectedOrderIds, setSelectedOrderIds] = useState<number[]>([]);
  const [manualShipments, setManualShipments] = useState<CourierShipment[]>([]);
  const [manualCourierBusy, setManualCourierBusy] = useState(false);

  // Customer management controls
  const [custLoyaltyModal, setCustLoyaltyModal] = useState<{ id: number; name: string; delta: string; reason: string } | null>(null);
  const [custActionBusyId, setCustActionBusyId] = useState<number | null>(null);

  // Payment Verification & Reconciliation Center state
  const tabRef = useRef<AdminTab>(tab);
  tabRef.current = tab;
  const [paySubTab, setPaySubTab] = useState<'submissions' | 'cod' | 'audit'>('submissions');
  const [payStatusFilter, setPayStatusFilter] = useState<'all' | 'pending' | 'under_review' | 'verified' | 'rejected' | 'refund_pending' | 'refunded'>('all');
  const [payMethodFilter, setPayMethodFilter] = useState<'all' | 'bkash' | 'nagad' | 'rocket' | 'bank'>('all');
  const [payDateFrom, setPayDateFrom] = useState('');
  const [payDateTo, setPayDateTo] = useState('');
  const [paySearch, setPaySearch] = useState('');
  const [payCenterLoading, setPayCenterLoading] = useState(false);
  const [payCenterData, setPayCenterData] = useState<{
    submissions: PaymentSubmission[];
    codOrders: Order[];
    auditLogs: PaymentAuditLog[];
    summary: {
      pendingSubmissions: number;
      underReviewSubmissions?: number;
      verifiedSubmissions: number;
      rejectedSubmissions: number;
      refundPendingSubmissions?: number;
      refundedSubmissions: number;
      pendingAmount: number;
      verifiedAmount: number;
      codPendingCount: number;
      codCollectedCount: number;
      codReconciledCount: number;
      codPendingAmount: number;
      codCollectedAmount: number;
      codReconciledAmount: number;
    };
  } | null>(null);
  const [payActionBusy, setPayActionBusy] = useState(false);
  const [receiptViewer, setReceiptViewer] = useState<{ title: string; blobUrl: string; loading: boolean; error: string } | null>(null);
  const [verifyModal, setVerifyModal] = useState<{ sub: PaymentSubmission; receivedAmount: string; allowMismatch: boolean; note: string } | null>(null);
  const [rejectModal, setRejectModal] = useState<{ sub: PaymentSubmission; reason: string } | null>(null);
  const [refundModal, setRefundModal] = useState<{ sub: PaymentSubmission; reason: string; mode: 'refund_pending' | 'refunded' } | null>(null);
  const [codModal, setCodModal] = useState<{
    order: Order;
    codStatus: 'collected' | 'reconciled';
    collectedAmount: string;
    allowMismatch: boolean;
    codNote: string;
  } | null>(null);
  const [fraudBusyId, setFraudBusyId] = useState<number | null>(null);

  // Financial Reports state
  const [repFrom, setRepFrom] = useState('');
  const [repTo, setRepTo] = useState('');
  const [repData, setRepData] = useState<FinancialReportResponse | null>(null);
  const [repLoading, setRepLoading] = useState(false);

  // System Health & Migrations snapshot
  const [sysHealth, setSysHealth] = useState<{
    ok: boolean;
    database: string;
    dbLatencyMs?: number;
    migrationVersion?: string;
    storage: string;
    runtime: string;
    realtime: string;
    geminiConfigured?: boolean;
    paymentMode?: string;
    envWarnings?: number;
    envErrors?: number;
  } | null>(null);

  // NEXORA AI PRO Admin Workspace state
  const [aiOverview, setAiOverview] = useState<AdminAiOverviewData | null>(null);
  const [aiAnalytics, setAiAnalytics] = useState<AdminAiAnalyticsData | null>(null);
  const [aiSettingsBusy, setAiSettingsBusy] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSelectedModule, setAiSelectedModule] = useState('marketplace_overview');

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const handleIssueResetCode = async (userId: number, userName: string, email: string) => {
    try {
      const res = await apiFetch<{ ok: boolean; resetCode: string; expiresAt: string; email: string }>(
        `/admin/users/${userId}/reset-code`,
        { method: 'POST' }
      );
      setIssuedResetCode({
        userName,
        email: res.email || email,
        code: res.resetCode,
        expiresAt: res.expiresAt,
      });
      notify(`One-time reset code issued for ${userName}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to generate reset code.');
    }
  };

  const loadPaymentCenter = async (silent = false) => {
    if (!silent) setPayCenterLoading(true);
    try {
      const qs = new URLSearchParams();
      if (payStatusFilter !== 'all') qs.set('status', payStatusFilter);
      if (payMethodFilter !== 'all') qs.set('method', payMethodFilter);
      if (payDateFrom) qs.set('dateFrom', payDateFrom);
      if (payDateTo) qs.set('dateTo', payDateTo);
      if (paySearch.trim()) qs.set('q', paySearch.trim());
      const res = await apiFetch<{
        submissions: PaymentSubmission[];
        codOrders: Order[];
        auditLogs: PaymentAuditLog[];
        summary: {
          pendingSubmissions: number;
          underReviewSubmissions?: number;
          verifiedSubmissions: number;
          rejectedSubmissions: number;
          refundPendingSubmissions?: number;
          refundedSubmissions: number;
          pendingAmount: number;
          verifiedAmount: number;
          codPendingCount: number;
          codCollectedCount: number;
          codReconciledCount: number;
          codPendingAmount: number;
          codCollectedAmount: number;
          codReconciledAmount: number;
        };
      }>(`/admin/payments/center${qs.toString() ? `?${qs.toString()}` : ''}`);
      setPayCenterData(res);
    } catch (err) {
      if (!silent) notify(err instanceof Error ? err.message : 'Unable to load payment verification center.');
    } finally {
      if (!silent) setPayCenterLoading(false);
    }
  };

  const openReceiptPreview = async (title: string, receiptUrl: string) => {
    if (!receiptUrl) return;
    setReceiptViewer({ title, blobUrl: '', loading: true, error: '' });
    try {
      const { objectUrl } = await fetchAuthorizedBlobUrl(receiptUrl);
      setReceiptViewer((prev) => {
        if (!prev) {
          URL.revokeObjectURL(objectUrl);
          return null;
        }
        return { ...prev, blobUrl: objectUrl, loading: false };
      });
    } catch (err) {
      setReceiptViewer((prev) =>
        prev ? { ...prev, loading: false, error: err instanceof Error ? err.message : 'Unable to load receipt.' } : null
      );
    }
  };

  const closeReceiptPreview = () => {
    if (receiptViewer?.blobUrl) URL.revokeObjectURL(receiptViewer.blobUrl);
    setReceiptViewer(null);
  };

  const handleExportPaymentsCsv = async () => {
    try {
      const { objectUrl } = await fetchAuthorizedBlobUrl('/api/admin/payments/export-csv');
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = `nexora-payment-submissions-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(objectUrl);
      notify('Payment submissions CSV exported.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to export payment CSV.');
    }
  };

  const loadAdmin = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiFetch<AdminPayload>('/admin/dashboard');
      setData(res);
      apiFetch<{ counts?: { pending?: number } }>('/admin/premium/requests?status=pending')
        .then((prem) => setPremiumPendingCount(Number(prem.counts?.pending || 0)))
        .catch(() => {});
      if (!silent) {
        setAnnouncementsText((res.settings.announcements || []).join('\n'));
        setSupportPhone(String(res.settings.support_phone || ''));
        setSupportEmail(String(res.settings.support_email || ''));
        setBkashNum(String(res.settings.bkash_merchant_number || ''));
        setDealSlug(String(res.settings.hero_deal_product_slug || ''));
        setSectionsConfig(res.settings.homepage_sections || []);
        setPopularCatsEnabled(res.settings.popular_categories_enabled !== false);
        setPopularCatsAutoRank(res.settings.popular_categories_auto_rank !== false);
        setCommissionRateInput(String(Math.round(Number(res.settings.platform_commission_rate ?? 0.1) * 100)));
        if (res.categories[0]) setNewProdCatId(res.categories[0].id);
      }
    } catch (err) {
      if (!silent) {
        notify(err instanceof Error ? err.message : 'Unable to load admin dashboard.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const loadAnalytics = useCallback(
    async (
      range: 'today' | '7d' | '30d' | '90d' | 'custom' = analyticsRange,
      from = customDateFrom,
      to = customDateTo,
      silent = false
    ) => {
      if (!silent) setAnalyticsLoading(true);
      try {
        const qs = new URLSearchParams({ range });
        if (range === 'custom' && from && to) {
          qs.set('from', from);
          qs.set('to', to);
        }
        const res = await apiFetch<AdminAnalyticsResponse>(`/admin/analytics?${qs.toString()}`);
        setAnalyticsData(res);
      } catch (err) {
        if (!silent) notify(err instanceof Error ? err.message : 'Unable to load marketplace analytics.');
      } finally {
        if (!silent) setAnalyticsLoading(false);
      }
    },
    [analyticsRange, customDateFrom, customDateTo]
  );

  const loadFinancialReport = async (silent = false) => {
    if (!silent) setRepLoading(true);
    try {
      const qs = new URLSearchParams();
      if (repFrom) qs.set('from', repFrom);
      if (repTo) qs.set('to', repTo);
      const res = await apiFetch<FinancialReportResponse>(`/admin/reports/financial${qs.toString() ? `?${qs.toString()}` : ''}`);
      setRepData(res);
    } catch (err) {
      if (!silent) notify(err instanceof Error ? err.message : 'Unable to load financial report.');
    } finally {
      if (!silent) setRepLoading(false);
    }
  };

  const loadSysHealth = async () => {
    try {
      const h = await apiFetch<NonNullable<typeof sysHealth>>('/health');
      setSysHealth(h);
    } catch {
      // ignore non-blocking health fetch error
    }
  };

  const loadAiOverview = async (silent = false) => {
    if (!silent) setAiLoading(true);
    try {
      const [res, analyticsRes] = await Promise.all([
        apiFetch<NonNullable<typeof aiOverview>>('/admin/ai/overview'),
        apiFetch<NonNullable<typeof aiAnalytics>>('/admin/ai/analytics').catch(() => null),
      ]);
      setAiOverview(res);
      if (analyticsRes) setAiAnalytics(analyticsRes);
      const firstId = typeof res.modules?.[0] === 'string' ? res.modules[0] : res.modules?.[0]?.id;
      if (firstId && !res.modules.some((m) => (typeof m === 'string' ? m : m.id) === aiSelectedModule)) {
        setAiSelectedModule(firstId);
      }
    } catch (err) {
      if (!silent) notify(err instanceof Error ? err.message : 'Unable to load NEXORA AI PRO workspace.');
    } finally {
      if (!silent) setAiLoading(false);
    }
  };

  const updateAiGovernance = async (patch: Record<string, unknown>) => {
    setAiSettingsBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; settings: NonNullable<NonNullable<typeof aiOverview>['settings']> }>('/admin/ai/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setAiOverview((prev) => (prev ? { ...prev, settings: res.settings } : prev));
      notify('NEXORA AI PRO settings saved.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update AI settings.');
    } finally {
      setAiSettingsBusy(false);
    }
  };

  const loadManualShipments = async (silent = false) => {
    if (!silent) setManualCourierBusy(true);
    try {
      const res = await apiFetch<{ shipments: CourierShipment[] }>('/admin/courier/shipments');
      setManualShipments(res.shipments || []);
    } catch (err) {
      if (!silent) notify(err instanceof Error ? err.message : 'Unable to load shipments.');
    } finally {
      if (!silent) setManualCourierBusy(false);
    }
  };

  const openAdminTab = (target: AdminTab) => {
    setMobileMenuOpen(false);
    if (target === 'banners') {
      setTab('marketing');
      setMarketingSubTab('banners');
      return;
    }
    if (target === 'homepage') {
      setTab('marketing');
      setMarketingSubTab('homepage');
      return;
    }
    if (target === 'reviews') {
      setTab('marketing');
      setMarketingSubTab('reviews');
      return;
    }
    if (target === 'payments') {
      setTab('payments');
      return;
    }
    if (target === 'payouts') {
      setTab('commissions');
      setRevenueSubTab('payouts');
      return;
    }
    if (target === 'fraud') {
      setTab('commissions');
      setRevenueSubTab('fraud');
      return;
    }
    if (target === 'notifications') {
      setTab('messages');
      setMessagesSubTab('notifications');
      return;
    }
    setTab(target);
  };

  useEffect(() => {
    if (tab === 'overview') {
      loadSysHealth();
      loadAnalytics(analyticsRange, customDateFrom, customDateTo, Boolean(analyticsData));
    } else if (tab === 'analytics') {
      loadAnalytics(analyticsRange, customDateFrom, customDateTo, Boolean(analyticsData));
    } else if (tab === 'payments' || (tab === 'commissions' && revenueSubTab === 'payments')) {
      loadPaymentCenter(false);
    } else if (tab === 'reports') {
      loadFinancialReport(false);
    } else if (tab === 'ai_pro') {
      loadAiOverview(false);
    } else if (tab === 'delivery') {
      loadManualShipments(true);
    }
  }, [tab, revenueSubTab, payStatusFilter, payMethodFilter]);

  useEffect(() => {
    loadAdmin(false);
    if (hasPerm('products')) {
      apiFetch<{ stats?: { unpostedLiveCount?: number } }>('/admin/facebook-publisher/overview')
        .then((res) => setFbPendingCount(Number(res.stats?.unpostedLiveCount || 0)))
        .catch(() => {});
    }
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);

    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = realtimeClient.subscribe((msg) => {
      if (msg.type === 'reconnected' && msg.payload?.polling === true) {
        return;
      }
      if (
        msg.type === 'order:changed' ||
        msg.type === 'product:created' ||
        msg.type === 'product:updated' ||
        msg.type === 'product:deleted' ||
        msg.type === 'category:changed' ||
        msg.type === 'store:changed' ||
        msg.type === 'reconnected'
      ) {
        if (reloadTimer) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          reloadTimer = null;
          loadAdmin(true).catch(() => {});
          if (tabRef.current === 'overview' || tabRef.current === 'analytics') {
            loadAnalytics(analyticsRange, customDateFrom, customDateTo, true).catch(() => {});
          }
          if (tabRef.current === 'payments' || tabRef.current === 'commissions') {
            loadPaymentCenter(true).catch(() => {});
          } else if (tabRef.current === 'ai_pro') {
            loadAiOverview(true).catch(() => {});
          }
        }, 250);
      }
    });
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (reloadTimer) clearTimeout(reloadTimer);
      unsubscribe();
    };
  }, []);

  const adminPerms = user.admin_permissions && user.admin_permissions.length > 0 ? user.admin_permissions : ['*'];
  const hasPerm = (perm?: string | string[]) => {
    if (!perm || adminPerms.includes('*')) return true;
    const list = Array.isArray(perm) ? perm : [perm];
    return list.some((p) => adminPerms.includes(p));
  };

  const pendingOrdersCount = useMemo(
    () => (data?.orders || []).filter((o) => o.order_status === 'pending' || o.order_status === 'processing').length,
    [data?.orders]
  );
  const pendingSellersCount = useMemo(
    () => (data?.stores || []).filter((s) => s.status === 'pending').length,
    [data?.stores]
  );
  const openMessagesCount = useMemo(
    () => (data?.supportTickets || []).filter((t) => t.status === 'open' || t.status === 'in_progress').length,
    [data?.supportTickets]
  );

  const pendingReviewProductsCount = useMemo(
    () => (data?.products || []).filter((p) => p.status === 'pending_review' || p.status === 'pending').length,
    [data?.products]
  );

  const allNavItems: Array<{
    id: AdminTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    perm?: string | string[];
    badge?: number;
  }> = [
    { id: 'overview', label: isBn ? 'ড্যাশবোর্ড' : 'Dashboard', icon: LayoutDashboard },
    {
      id: 'commerce_hub',
      label: isBn ? 'এআই কমার্স হাব' : 'AI Commerce Hub',
      icon: Sparkles,
      perm: 'orders',
    },
    {
      id: 'products',
      label: isBn ? 'পণ্য ব্যবস্থাপক' : 'Product Manager',
      icon: Package,
      perm: 'products',
      badge: pendingReviewProductsCount,
    },
    {
      id: 'facebook_import',
      label: isBn ? 'ফেসবুক প্রোডাক্ট ইমপোর্ট' : 'Facebook Product Import',
      icon: UploadCloud,
      perm: 'products',
      badge: fbImportCount,
    },
    {
      id: 'facebook_sync',
      label: isBn ? 'ফেসবুক পাবলিশিং' : 'Facebook Publishing',
      icon: Share2,
      perm: 'products',
      badge: fbPendingCount,
    },
    { id: 'orders', label: isBn ? 'অর্ডার' : 'Orders', icon: ShoppingBag, perm: 'orders', badge: pendingOrdersCount },
    { id: 'sellers', label: isBn ? 'সেলার' : 'Sellers', icon: StoreIcon, perm: 'sellers', badge: pendingSellersCount },
    { id: 'customers', label: isBn ? 'কাস্টমার' : 'Customers', icon: Users, perm: 'customers' },
    { id: 'categories', label: isBn ? 'ক্যাটাগরি' : 'Categories', icon: FolderTree, perm: 'categories' },
    { id: 'marketing', label: isBn ? 'মার্কেটিং' : 'Marketing', icon: Megaphone, perm: ['content', 'reviews'] },
    { id: 'sales', label: isBn ? 'বিক্রয়' : 'Sales', icon: TrendingUp, perm: 'orders' },
    {
      id: 'payments',
      label: isBn ? 'পেমেন্ট সিস্টেম' : 'Payment System',
      icon: CreditCard,
      perm: ['payments', 'commissions', 'payouts'],
      badge: premiumPendingCount,
    },
    {
      id: 'ai_pro',
      label: isBn ? 'এআই সাপোর্ট' : 'AI Support',
      icon: Bot,
      perm: 'ai_pro',
      badge: data?.aiPendingOrderCount || 0,
    },
    {
      id: 'support',
      label: isBn ? 'কাস্টমার সাপোর্ট' : 'Customer Support',
      icon: LifeBuoy,
      perm: ['support', 'orders', 'settings'],
      badge: openMessagesCount,
    },
    { id: 'coupons', label: isBn ? 'কুপন' : 'Coupons', icon: Percent, perm: 'coupons' },
    { id: 'analytics', label: isBn ? 'অ্যানালিটিক্স' : 'Analytics', icon: BarChart3 },
    { id: 'delivery', label: isBn ? 'ডেলিভারি ও কুরিয়ার' : 'Delivery Management', icon: Truck, perm: 'delivery' },
    {
      id: 'messages',
      label: isBn ? 'মেসেজ ও সাপোর্ট' : 'Messages',
      icon: MessageSquare,
      badge: openMessagesCount > 0 ? openMessagesCount : (data?.notifications?.length || 0),
    },
    { id: 'reports', label: isBn ? 'রিপোর্ট' : 'Reports', icon: FileSpreadsheet, perm: 'reports' },
    { id: 'performance', label: isBn ? 'পারফরম্যান্স' : 'Performance', icon: Activity, perm: 'settings' },
    {
      id: 'commissions',
      label: isBn ? 'রেভিনিউ ও কমিশন' : 'Revenue & Commission',
      icon: Wallet,
      perm: ['commissions', 'payouts', 'payments', 'fraud'],
      badge: data?.kpis.openFraudAlerts || 0,
    },
    { id: 'settings', label: isBn ? 'সেটিংস' : 'Settings', icon: Settings, perm: ['settings', 'admins', 'content', 'support', 'payments', 'delivery'] },
  ];
  const navItems = allNavItems.filter((item) => hasPerm(item.perm));
  const activeNavLabel = navItems.find((n) => n.id === tab)?.label || tab;

  useEffect(() => {
    if (navItems.length > 0 && !navItems.some((n) => n.id === tab)) {
      setTab(navItems[0].id);
    }
  }, [tab, navItems.length]);

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      notify('Fullscreen mode is blocked by browser permissions.');
    }
  };

  const handleRangeChange = (nextRange: 'today' | '7d' | '30d' | '90d' | 'custom', from = customDateFrom, to = customDateTo) => {
    setAnalyticsRange(nextRange);
    setDateMenuOpen(false);
    loadAnalytics(nextRange, from, to, false);
  };

  const productsById = useMemo(() => {
    const map = new Map<number, Product>();
    for (const p of data?.products || []) map.set(p.id, p);
    return map;
  }, [data?.products]);

  const globalSearchResults = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q || !data) return null;
    const orders = data.orders
      .filter((o) => o.order_number.toLowerCase().includes(q) || o.customer_name.toLowerCase().includes(q) || o.phone.includes(q))
      .slice(0, 4);
    const products = data.products
      .filter((p) => p.name.toLowerCase().includes(q) || p.brand.toLowerCase().includes(q))
      .slice(0, 4);
    const customers = data.customers
      .filter((c) => c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q) || (c.phone || '').includes(q))
      .slice(0, 3);
    const sellers = data.stores
      .filter((s) => s.name.toLowerCase().includes(q) || (s.owner_email || '').toLowerCase().includes(q))
      .slice(0, 3);
    return { orders, products, customers, sellers };
  }, [globalSearch, data]);

  const handleBulkAction = async (action: string, value?: unknown) => {
    if (selectedProdIds.length === 0) return;
    try {
      await apiFetch('/admin/products/bulk-edit', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedProdIds, action, value }),
      });
      setSelectedProdIds([]);
      notify(`Bulk action (${action}) completed.`);
      await loadAdmin();
      onRefreshBootstrap();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Bulk action failed.');
    }
  };

  const handleCsvImport = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ imported: number }>('/admin/products/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csvText }),
      });
      notify(`Imported ${res.imported} products with +৳50 pricing rule.`);
      setShowCsvBox(false);
      await loadAdmin();
      onRefreshBootstrap();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'CSV import failed.');
    }
  };

  const handleDownloadReportCsv = () => {
    if (!data) return;
    const rows = [
      ['Order Number', 'Customer', 'Division', 'Payment Method', 'Payment Status', 'Order Status', 'Courier / Tracking', 'Total BDT'],
      ...data.orders.map((o) => [
        o.order_number,
        o.customer_name,
        o.division,
        o.payment_method,
        o.payment_status,
        o.order_status,
        [o.courier_name, o.tracking_number].filter(Boolean).join(' / '),
        String(o.total_amount),
      ]),
    ];
    const csv = rows.map((r) => r.map((c) => escapeCsvCell(c)).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexora-orders-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const prodStatusCounts = useMemo(() => {
    const all = data?.products || [];
    return {
      all: all.length,
      pending_review: all.filter((p) => p.status === 'pending_review' || p.status === 'pending').length,
      draft: all.filter((p) => p.status === 'draft').length,
      approved: all.filter((p) => p.status === 'approved').length,
      published: all.filter((p) => p.status === 'published').length,
      rejected: all.filter((p) => p.status === 'rejected').length,
      archived: all.filter((p) => p.status === 'archived').length,
    };
  }, [data?.products]);

  const filteredProducts = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    return (data?.products || []).filter((p) => {
      const matchesQ =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        (p.store_name || '').toLowerCase().includes(q);
      const matchesCat = !prodCatFilter || String(p.category_id) === prodCatFilter;
      const matchesStatus =
        prodStatusFilter === 'all'
          ? true
          : prodStatusFilter === 'pending_review'
            ? p.status === 'pending_review' || p.status === 'pending'
            : p.status === prodStatusFilter;
      return matchesQ && matchesCat && matchesStatus;
    });
  }, [data?.products, prodSearch, prodCatFilter, prodStatusFilter]);

  useEffect(() => {
    setAdminProdPage(1);
  }, [prodSearch, prodCatFilter, prodStatusFilter]);

  const handleExportProducts = async (format: 'csv' | 'json') => {
    try {
      const qs = new URLSearchParams({ format });
      if (prodStatusFilter !== 'all') qs.set('status', prodStatusFilter);
      if (prodCatFilter) qs.set('categoryId', prodCatFilter);
      if (prodSearch.trim()) qs.set('q', prodSearch.trim());
      const { objectUrl } = await fetchAuthorizedBlobUrl(`/api/admin/products/export?${qs.toString()}`);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = `nexora-products-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
      notify(`Products exported as ${format.toUpperCase()}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : `Unable to export ${format.toUpperCase()}.`);
    }
  };

  const handleAdminAiAssist = async (mode: 'create' | 'edit') => {
    const name = (mode === 'create' ? newProdName : editName).trim();
    if (!name) {
      notify('Enter a Product Name first so AI Assist can generate copy and SEO tags.');
      return;
    }
    if (mode === 'create') setNewProdAiBusy(true);
    else setEditAiBusy(true);
    try {
      const catId = mode === 'create' ? newProdCatId : editCatId;
      const catName = data?.categories.find((c) => c.id === catId)?.name || '';
      const priceVal =
        mode === 'create'
          ? Math.max(1, Math.round(Number(newProdRefPrice) || 0)) + 50
          : Math.max(1, Math.round(Number(editPrice) || Number(editRefPrice) || 0));
      const res = await apiFetch<{ assistant: ProductAssistantOutput }>('/ai/product-assistant', {
        method: 'POST',
        body: JSON.stringify({
          productId: mode === 'edit' ? editingProdId : undefined,
          name,
          brand: (mode === 'create' ? newProdBrand : editBrand).trim(),
          categoryId: catId,
          categoryName: catName,
          priceBdt: Number.isFinite(priceVal) && priceVal > 0 ? priceVal : undefined,
          discountPercent: mode === 'edit' ? Number(editDiscount) || 0 : 0,
          stockQty: Number(mode === 'create' ? newProdStock : editStock),
          condition: mode === 'edit' ? editCondition : 'new',
          freeDelivery: mode === 'edit' ? editFreeDelivery : false,
          notes: (mode === 'create' ? newProdDesc : editDesc).trim(),
        }),
      });
      const out = res.assistant;
      if (mode === 'create') {
        if (out.description) setNewProdDesc(out.description);
        if (out.seoTitle) setNewProdSeoTitle(out.seoTitle);
        if (out.seoDescription) setNewProdSeoDesc(out.seoDescription);
      } else {
        if (out.description) setEditDesc(out.description);
        if (out.seoTitle) setEditSeoTitle(out.seoTitle);
        if (out.seoDescription) setEditSeoDesc(out.seoDescription);
      }
      notify(`AI Assist generated description & SEO metadata (${out.modelUsed}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'AI Product Assistant unavailable.');
    } finally {
      setNewProdAiBusy(false);
      setEditAiBusy(false);
    }
  };

  const handleLifecycleAction = async (
    productId: number,
    action: 'approve' | 'publish' | 'archive' | 'restore',
    body?: Record<string, unknown>
  ) => {
    setProdActionBusyId(productId);
    try {
      await apiFetch(`/admin/products/${productId}/${action}`, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      });
      const labels: Record<typeof action, string> = {
        approve: 'Product approved.',
        publish: 'Product published live to storefront.',
        archive: 'Product archived and hidden from storefront.',
        restore: 'Product restored.',
      };
      notify(labels[action]);
      await loadAdmin(true);
      onRefreshBootstrap();
    } catch (err) {
      notify(err instanceof Error ? err.message : `Unable to ${action} product.`);
    } finally {
      setProdActionBusyId(null);
    }
  };

  const handleConfirmRejectProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectProdModal) return;
    const reason = rejectProdModal.reason.trim();
    if (reason.length < 3) {
      notify('Please enter a clear rejection reason (at least 3 characters).');
      return;
    }
    setProdActionBusyId(rejectProdModal.id);
    try {
      await apiFetch(`/admin/products/${rejectProdModal.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      notify(`Rejected "${rejectProdModal.name}" and notified the seller.`);
      setRejectProdModal(null);
      await loadAdmin(true);
      onRefreshBootstrap();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to reject product.');
    } finally {
      setProdActionBusyId(null);
    }
  };

  const verifiedCount = useMemo(
    () => (data?.products || []).filter((p) => p.verification_status === 'verified_reference').length,
    [data?.products]
  );
  const awaitingCount = useMemo(
    () => (data?.products || []).filter((p) => p.verification_status === 'awaiting_verification').length,
    [data?.products]
  );

  const adminInitials = (user.name || 'AD')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className="dark nx-admin-shell min-h-screen flex flex-col lg:flex-row relative">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#020817]/75 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Fixed Collapsible Dark-Navy Glass Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen shrink-0 flex flex-col bg-[#060E27]/95 backdrop-blur-2xl border-r border-white/10 transition-all duration-300 ${
          sidebarCollapsed ? 'w-[80px]' : 'w-[254px]'
        } ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Brand Header */}
        <div className="h-[70px] px-4 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
          <div className={`flex items-center gap-3 min-w-0 ${sidebarCollapsed ? 'mx-auto' : ''}`}>
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#00A3FF] via-[#0066FF] to-[#6366F1] flex items-center justify-center shadow-[0_6px_20px_rgba(0,102,255,0.45)] shrink-0">
              <span className="font-display font-black text-white text-base tracking-tight">N</span>
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <p className="font-display font-extrabold text-[15px] tracking-tight text-white leading-tight truncate">NEXORA</p>
                <p className="text-[10px] text-slate-400 truncate">Multi-Vendor Marketplace</p>
              </div>
            )}
          </div>
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              aria-label="Collapse sidebar"
              className="hidden lg:inline-flex w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 items-center justify-center text-slate-300 hover:text-white cursor-pointer transition-colors"
            >
              <PanelLeftClose className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-slate-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {sidebarCollapsed && (
          <div className="hidden lg:flex justify-center pt-3">
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              aria-label="Expand sidebar"
              className="w-9 h-8 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer transition-colors"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Navigation Links */}
        <nav aria-label="Admin dashboard navigation" className="flex-1 overflow-y-auto px-3 py-3 space-y-1 no-scrollbar">
          {navItems.map((item) => {
            const isActive = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={sidebarCollapsed ? item.label : undefined}
                onClick={() => openAdminTab(item.id)}
                className={`w-full min-h-[40px] px-3 py-2 rounded-xl text-[13px] font-medium flex items-center ${
                  sidebarCollapsed ? 'justify-center' : 'justify-between'
                } gap-2.5 transition-all cursor-pointer relative ${
                  isActive
                    ? 'bg-gradient-to-r from-[#0066FF] to-[#2563EB] text-white font-semibold shadow-[0_8px_24px_rgba(0,102,255,0.4)]'
                    : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <item.icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!sidebarCollapsed && typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums shrink-0 ${
                      item.id === 'messages'
                        ? 'bg-rose-500 text-white shadow-[0_0_12px_rgba(244,63,94,0.5)]'
                        : item.id === 'commissions'
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-[#00A3FF] text-white'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom AI Pro Card + Admin Footer */}
        <div className="p-3 border-t border-white/10 space-y-2.5 shrink-0">
          {hasPerm('ai_pro') && (
            sidebarCollapsed ? (
              <button
                type="button"
                title="NEXORA AI PRO"
                onClick={() => openAdminTab('ai_pro')}
                className={`w-full h-10 rounded-xl flex items-center justify-center cursor-pointer transition-all ${
                  tab === 'ai_pro'
                    ? 'bg-gradient-to-r from-purple-600 to-[#0066FF] text-white shadow-[0_8px_24px_rgba(124,58,237,0.45)]'
                    : 'bg-purple-500/15 border border-purple-400/30 text-purple-200 hover:bg-purple-500/25'
                }`}
              >
                <Crown className="w-4 h-4" />
              </button>
            ) : (
              <div className="rounded-2xl p-3.5 bg-gradient-to-br from-[#0066FF]/20 via-[#7C3AED]/20 to-[#0B1739] border border-purple-400/25 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
                    <Crown className="w-3.5 h-3.5 text-amber-400" />
                    <span>NEXORA AI PRO</span>
                  </span>
                  {(data?.aiPendingOrderCount || 0) > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-bold tabular-nums">
                      {data?.aiPendingOrderCount}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-300 leading-snug">
                  {isBn ? '১৩টি এআই অপারেশন ও অর্ডার ড্রাফট পরিচালনা করুন' : 'Run 13 AI modules & approve smart chat orders.'}
                </p>
                <button
                  type="button"
                  onClick={() => openAdminTab('ai_pro')}
                  className="w-full py-1.5 px-3 rounded-xl bg-gradient-to-r from-[#0066FF] via-[#6366F1] to-[#A855F7] hover:brightness-110 text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 shadow-[0_6px_18px_rgba(99,102,241,0.4)] cursor-pointer transition-all"
                >
                  <span>{tab === 'ai_pro' ? 'AI Workspace Active' : 'Launch AI Pro'}</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            )
          )}

          {/* Admin Identity Strip */}
          <div className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'justify-between'} gap-2 px-1.5 pt-1`}>
            <button
              type="button"
              onClick={() => openAdminTab('settings')}
              className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
            >
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#0066FF] to-[#7C3AED] text-white font-bold text-xs flex items-center justify-center ring-2 ring-white/15 shrink-0">
                {adminInitials}
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate flex items-center gap-1 group-hover:text-[#38BDF8] transition-colors">
                    <span className="truncate">{user.name}</span>
                    <BadgeCheck className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                  </p>
                  <p className="text-[10px] text-slate-400 truncate">{user.admin_label || 'Super Admin'}</p>
                </div>
              )}
            </button>
            {!sidebarCollapsed && (
              <button
                type="button"
                onClick={onBackToStorefront}
                title="View live storefront"
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white cursor-pointer transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Glass Navigation Bar */}
        <header className="sticky top-0 z-30 h-[70px] px-4 sm:px-6 lg:px-8 bg-[#050D25]/85 backdrop-blur-2xl border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/15 border border-white/10 flex items-center justify-center text-slate-200 cursor-pointer shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            {/* Global Search */}
            <div className="relative w-full max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="Global admin search"
                value={globalSearch}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder={isBn ? 'পণ্য, অর্ডার, কাস্টমার বা সেলার খুঁজুন...' : 'Search anything... (products, orders, users)'}
                className="w-full h-10 pl-10 pr-4 rounded-xl bg-[#0B1739]/80 border border-white/10 focus:border-[#0066FF] focus:outline-none text-xs text-white placeholder:text-slate-400 transition-colors"
              />
              {searchFocused && globalSearchResults && (
                <div className="absolute left-0 right-0 mt-2 rounded-2xl bg-[#0B1739] border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.75)] p-3 space-y-3 z-50 max-h-[380px] overflow-y-auto text-xs">
                  {globalSearchResults.orders.length === 0 &&
                  globalSearchResults.products.length === 0 &&
                  globalSearchResults.customers.length === 0 &&
                  globalSearchResults.sellers.length === 0 ? (
                    <p className="text-center text-slate-400 py-3">No matching records found for "{globalSearch}".</p>
                  ) : (
                    <>
                      {globalSearchResults.orders.length > 0 && (
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">Orders</p>
                          {globalSearchResults.orders.map((o) => (
                            <button
                              key={`sr-o-${o.id}`}
                              type="button"
                              onMouseDown={() => {
                                setSelectedOrderForModal(o);
                                setGlobalSearch('');
                              }}
                              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-white/10 text-left cursor-pointer"
                            >
                              <span>
                                <strong className="font-mono text-[#38BDF8]">{o.order_number}</strong> · {o.customer_name}
                              </span>
                              <span className="font-bold tabular-nums text-white">{formatBDT(o.total_amount)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {globalSearchResults.products.length > 0 && (
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">Products</p>
                          {globalSearchResults.products.map((p) => (
                            <button
                              key={`sr-p-${p.id}`}
                              type="button"
                              onMouseDown={() => {
                                setProdSearch(p.name);
                                openAdminTab('products');
                                setGlobalSearch('');
                              }}
                              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-white/10 text-left cursor-pointer"
                            >
                              <span className="truncate">{p.name}</span>
                              <span className="font-bold tabular-nums text-emerald-400 shrink-0">{formatBDT(p.selling_price)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {globalSearchResults.sellers.length > 0 && (
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">Sellers</p>
                          {globalSearchResults.sellers.map((s) => (
                            <button
                              key={`sr-s-${s.id}`}
                              type="button"
                              onMouseDown={() => {
                                openAdminTab('sellers');
                                setGlobalSearch('');
                              }}
                              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-white/10 text-left cursor-pointer"
                            >
                              <span>{s.name}</span>
                              <span className="text-[11px] text-slate-400 capitalize">{s.status}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {globalSearchResults.customers.length > 0 && (
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">Customers</p>
                          {globalSearchResults.customers.map((c) => (
                            <button
                              key={`sr-c-${c.id}`}
                              type="button"
                              onMouseDown={() => {
                                openAdminTab('customers');
                                setGlobalSearch('');
                              }}
                              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-white/10 text-left cursor-pointer"
                            >
                              <span>{c.name}</span>
                              <span className="text-[11px] text-slate-400">{c.phone || c.email}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right Action Controls */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {toast && (
              <div className="hidden xl:flex animate-nx-fade-up px-3.5 py-1.5 rounded-xl bg-[#0066FF]/20 border border-[#0066FF]/40 text-[#38BDF8] text-xs font-semibold">
                {toast}
              </div>
            )}

            {/* Notification Bell Popover */}
            <div className="relative">
              <button
                type="button"
                aria-label="Open notifications"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setProfileMenuOpen(false);
                }}
                className="relative w-9 h-9 rounded-xl bg-[#0B1739]/90 hover:bg-white/10 border border-white/10 flex items-center justify-center text-slate-200 cursor-pointer transition-colors"
              >
                <Bell className="w-4 h-4" />
                {((data?.notifications?.length || 0) + openMessagesCount) > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-[0_0_10px_rgba(244,63,94,0.65)]">
                    {Math.min(99, (data?.notifications?.length || 0) + openMessagesCount)}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl bg-[#0B1739] border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.75)] p-3.5 z-50 text-xs space-y-3">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <span className="font-display font-bold text-white">Notifications</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        openAdminTab('notifications');
                      }}
                      className="text-[#38BDF8] hover:underline font-semibold cursor-pointer"
                    >
                      View All
                    </button>
                  </div>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {(data?.notifications || []).slice(0, 6).map((n) => (
                      <div key={n.id} className="p-2.5 rounded-xl bg-white/[0.04] border border-white/5">
                        <p className="font-semibold text-white">{n.title}</p>
                        <p className="text-slate-400 mt-0.5 line-clamp-2">{n.message}</p>
                      </div>
                    ))}
                    {(data?.notifications || []).length === 0 && (
                      <p className="text-slate-400 text-center py-4">No notifications right now.</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Fullscreen Toggle */}
            <button
              type="button"
              onClick={handleToggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              className="hidden sm:flex w-9 h-9 rounded-xl bg-[#0B1739]/90 hover:bg-white/10 border border-white/10 items-center justify-center text-slate-200 cursor-pointer transition-colors"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            {/* Admin Profile Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen((v) => !v);
                  setNotifOpen(false);
                }}
                className="h-9 pl-1.5 pr-3 rounded-xl bg-[#0B1739]/90 hover:bg-white/10 border border-white/10 flex items-center gap-2 text-xs font-semibold text-white cursor-pointer transition-colors"
              >
                <span className="w-6 h-6 rounded-full bg-gradient-to-br from-[#0066FF] to-[#A855F7] text-white text-[10px] font-bold flex items-center justify-center">
                  {adminInitials}
                </span>
                <span className="hidden sm:inline max-w-[100px] truncate">{user.name.split(' ')[0] || 'Admin'}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 rounded-2xl bg-[#0B1739] border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.75)] p-2 z-50 text-xs space-y-1">
                  <div className="px-3 py-2 border-b border-white/10 mb-1">
                    <p className="font-bold text-white truncate">{user.name}</p>
                    <p className="text-[11px] text-slate-400 truncate">{user.admin_label || 'Super Admin'}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      openAdminTab('settings');
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-white/10 text-slate-200 cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>Account &amp; Security</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onBackToStorefront();
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-white/10 text-slate-200 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Back to Storefront</span>
                  </button>
                  {onLogout && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onLogout();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sign Out</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Workspace Main Body */}
        <main className="flex-1 p-4 sm:p-6 lg:p-7 space-y-6 overflow-x-hidden">
          {toast && (
            <div className="xl:hidden animate-nx-fade-up px-4 py-2.5 rounded-xl bg-[#0066FF]/20 border border-[#0066FF]/40 text-[#38BDF8] text-xs font-semibold">
              {toast}
            </div>
          )}

          {tab !== 'overview' && (
            <div className="flex flex-wrap items-center justify-between gap-4 pb-1">
              <div>
                <h1 className="font-display font-bold text-2xl text-white tracking-tight">{activeNavLabel}</h1>
                <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                  {isBn
                    ? `নেক্সোরা মার্কেটপ্লেস অ্যাডমিন · ${data?.kpis.totalProducts || 0}টি পণ্য (${verifiedCount} যাচাইকৃত · ${awaitingCount} অপেক্ষমাণ)`
                    : `NEXORA Marketplace · ${data?.kpis.totalProducts || 0} Products (${verifiedCount} Verified · ${awaitingCount} Awaiting Verification)`}
                </p>
              </div>
            </div>
          )}

          {loading || !data ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-32 rounded-2xl bg-[#0B1739]/60 border border-white/10 animate-pulse" />
              ))}
            </div>
          ) : (
            <>
              {/* 1. OVERVIEW DASHBOARD */}
              {tab === 'overview' && (() => {
                const k = analyticsData?.kpis;
                const displaySales = k ? k.totalSales : data.kpis.confirmedSales;
                const displayOrders = k ? k.totalOrders : data.kpis.totalOrders;
                const displayCustomers = k ? k.totalCustomers : data.kpis.totalCustomers;
                const displaySellers = k ? k.totalSellers : data.kpis.totalSellers;
                const avgRating = k?.averageRating ?? 0;

                const kpiCards: Array<{
                  label: string;
                  value: string;
                  growth: number;
                  subText: string;
                  accent: 'blue' | 'emerald' | 'purple' | 'orange';
                  cardBg: string;
                  iconBg: string;
                  icon: React.ComponentType<{ className?: string }>;
                  spark: number[];
                }> = [
                  {
                    label: isBn ? 'মোট আয়' : 'Total Revenue',
                    value: formatBDT(displaySales),
                    growth: k?.salesGrowthPct ?? 0,
                    subText: analyticsData?.label || 'Last 30 Days',
                    accent: 'blue',
                    cardBg: 'from-[#0066FF]/30 via-[#0B1739]/90 to-[#0B1739]/95 border-[#00A3FF]/35',
                    iconBg: 'bg-[#0066FF] text-white shadow-[0_8px_20px_rgba(0,102,255,0.45)]',
                    icon: ShoppingCart,
                    spark: k?.sparklines.sales || [],
                  },
                  {
                    label: isBn ? 'মোট অর্ডার' : 'Total Orders',
                    value: displayOrders.toLocaleString(),
                    growth: k?.ordersGrowthPct ?? 0,
                    subText: analyticsData?.label || 'Last 30 Days',
                    accent: 'emerald',
                    cardBg: 'from-emerald-500/20 via-[#0B1739]/90 to-[#0B1739]/95 border-emerald-400/30',
                    iconBg: 'bg-emerald-500 text-white shadow-[0_8px_20px_rgba(16,185,129,0.4)]',
                    icon: Package,
                    spark: k?.sparklines.orders || [],
                  },
                  {
                    label: isBn ? 'মোট কাস্টমার' : 'Total Customers',
                    value: displayCustomers.toLocaleString(),
                    growth: k?.customersGrowthPct ?? 0,
                    subText: k ? `+${k.newCustomers} new in period` : 'Registered buyers',
                    accent: 'purple',
                    cardBg: 'from-purple-500/25 via-[#0B1739]/90 to-[#0B1739]/95 border-purple-400/35',
                    iconBg: 'bg-purple-600 text-white shadow-[0_8px_20px_rgba(147,51,234,0.45)]',
                    icon: Users,
                    spark: k?.sparklines.customers || [],
                  },
                  {
                    label: isBn ? 'মোট সেলার' : 'Total Sellers',
                    value: displaySellers.toLocaleString(),
                    growth: k?.sellersGrowthPct ?? 0,
                    subText: k ? `${k.activeSellers} active stores` : 'Marketplace vendors',
                    accent: 'orange',
                    cardBg: 'from-amber-500/20 via-[#0B1739]/90 to-[#0B1739]/95 border-amber-400/30',
                    iconBg: 'bg-amber-500 text-white shadow-[0_8px_20px_rgba(245,158,11,0.4)]',
                    icon: StoreIcon,
                    spark: k?.sparklines.sellers || [],
                  },
                ];

                const recentOrders = data.orders.slice(0, 5);
                const statusBadgeStyle = (st: string) => {
                  switch (st) {
                    case 'delivered':
                      return 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30';
                    case 'processing':
                    case 'confirmed':
                      return 'bg-sky-500/20 text-sky-300 border-sky-400/30';
                    case 'shipped':
                    case 'out_for_delivery':
                      return 'bg-purple-500/20 text-purple-300 border-purple-400/30';
                    case 'cancelled':
                    case 'returned':
                      return 'bg-rose-500/20 text-rose-300 border-rose-400/30';
                    default:
                      return 'bg-amber-500/20 text-amber-300 border-amber-400/30';
                  }
                };

                return (
                  <div className="space-y-6 animate-nx-fade-up">
                    {/* Welcome Header & Date Filter */}
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <h1 className="font-display font-extrabold text-2xl sm:text-[26px] text-white tracking-tight">
                          {isBn ? `স্বাগতম, ${user.name.split(' ')[0] || 'Admin'}!` : `Welcome Back, ${user.name.split(' ')[0] || 'Admin'}!`}
                        </h1>
                        <p className="text-xs text-slate-400 mt-1">
                          {isBn
                            ? 'আজ আপনার নেক্সোরা মার্কেটপ্লেসের রিয়েল-টাইম অবস্থা দেখুন।'
                            : "Here's what's happening with your marketplace."}
                        </p>
                      </div>

                      {/* Date Filter Dropdown */}
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setDateMenuOpen((v) => !v)}
                          className="h-10 px-4 rounded-xl bg-[#0B1739]/90 hover:bg-white/10 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer transition-colors"
                        >
                          <Calendar className="w-4 h-4 text-[#38BDF8]" />
                          <span>{analyticsData?.label || 'Last 30 Days'}</span>
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        </button>

                        {dateMenuOpen && (
                          <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-[#0B1739] border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.75)] p-3 z-40 text-xs space-y-2">
                            {(
                              [
                                { id: 'today', label: 'Today' },
                                { id: '7d', label: 'Last 7 Days' },
                                { id: '30d', label: 'Last 30 Days' },
                                { id: '90d', label: 'Last 90 Days' },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => handleRangeChange(opt.id)}
                                className={`w-full text-left px-3 py-2 rounded-xl font-medium cursor-pointer transition-colors ${
                                  analyticsRange === opt.id
                                    ? 'bg-[#0066FF] text-white'
                                    : 'text-slate-200 hover:bg-white/10'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                            <div className="pt-2 border-t border-white/10 space-y-2">
                              <p className="text-[11px] font-semibold text-slate-400">Custom Date Range</p>
                              <div className="grid grid-cols-2 gap-1.5">
                                <input
                                  type="date"
                                  aria-label="Custom range from date"
                                  value={customDateFrom}
                                  onChange={(e) => setCustomDateFrom(e.target.value)}
                                  className="px-2 py-1.5 rounded-lg bg-[#050D25] border border-white/15 text-[11px] text-white"
                                />
                                <input
                                  type="date"
                                  aria-label="Custom range to date"
                                  value={customDateTo}
                                  onChange={(e) => setCustomDateTo(e.target.value)}
                                  className="px-2 py-1.5 rounded-lg bg-[#050D25] border border-white/15 text-[11px] text-white"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => handleRangeChange('custom', customDateFrom, customDateTo)}
                                className="w-full py-1.5 rounded-lg bg-[#0066FF] text-white font-semibold cursor-pointer"
                              >
                                Apply Custom Dates
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 4 Gradient KPI Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                      {kpiCards.map((card) => {
                        const positive = card.growth >= 0;
                        return (
                          <div
                            key={card.label}
                            className={`rounded-2xl p-5 bg-gradient-to-br ${card.cardBg} border backdrop-blur-xl shadow-[0_14px_38px_-14px_rgba(0,0,0,0.75)] flex items-end justify-between gap-3 transition-transform duration-200 hover:-translate-y-0.5`}
                          >
                            <div className="flex items-start gap-3.5 min-w-0">
                              <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${card.iconBg}`}>
                                <card.icon className="w-5 h-5" />
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-slate-300 truncate">{card.label}</p>
                                <p className="font-display font-extrabold text-xl sm:text-2xl text-white mt-0.5 tabular-nums truncate">
                                  {card.value}
                                </p>
                                <div className="flex items-center gap-1.5 mt-1 text-[11px] font-semibold tabular-nums">
                                  <span
                                    className={`inline-flex items-center gap-0.5 ${
                                      positive ? 'text-emerald-400' : 'text-rose-400'
                                    }`}
                                  >
                                    {positive ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                                    {positive ? `+${card.growth}%` : `${card.growth}%`}
                                  </span>
                                  <span className="text-slate-400 font-normal truncate">{card.subText}</span>
                                </div>
                              </div>
                            </div>
                            <KpiSparkBars values={card.spark} accent={card.accent} />
                          </div>
                        );
                      })}
                    </div>

                    {/* Middle Charts Section: Sales Overview (8) + Top Categories Donut (4) */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                      <div className="lg:col-span-8 nx-admin-card p-5 sm:p-6 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-[#0066FF]/20 border border-[#0066FF]/35 flex items-center justify-center text-[#38BDF8]">
                              <BarChart3 className="w-4 h-4" />
                            </div>
                            <div>
                              <h2 className="font-display font-bold text-base text-white">
                                {isBn ? 'বিক্রয় ওভারভিউ' : 'Sales Overview'}
                              </h2>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 text-xs">
                            <div className="flex items-center gap-3 text-slate-300">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-full bg-[#00D1FF] shadow-[0_0_8px_#00D1FF]" />
                                <span>{isBn ? 'বিক্রয়' : 'Sales'}</span>
                              </span>
                              <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-full bg-[#A855F7] shadow-[0_0_8px_#A855F7]" />
                                <span>{isBn ? 'অর্ডার' : 'Orders'}</span>
                              </span>
                            </div>

                            <div className="inline-flex items-center rounded-xl bg-[#050D25]/80 border border-white/10 p-1">
                              {(
                                [
                                  { id: 'today', label: 'Today' },
                                  { id: '7d', label: '7D' },
                                  { id: '30d', label: '30D' },
                                  { id: '90d', label: '90D' },
                                ] as const
                              ).map((btn) => (
                                <button
                                  key={btn.id}
                                  type="button"
                                  onClick={() => handleRangeChange(btn.id)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                                    analyticsRange === btn.id
                                      ? 'bg-[#0066FF] text-white'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                >
                                  {btn.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        <SalesOverviewLineChart
                          series={analyticsData?.series || []}
                          loading={analyticsLoading}
                          isBn={isBn}
                        />
                      </div>

                      <div className="lg:col-span-4 nx-admin-card p-5 sm:p-6 flex flex-col justify-between space-y-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-purple-500/20 border border-purple-400/35 flex items-center justify-center text-purple-300">
                              <FolderTree className="w-4 h-4" />
                            </div>
                            <h2 className="font-display font-bold text-base text-white">
                              {isBn ? 'শীর্ষ ক্যাটাগরি' : 'Top Categories'}
                            </h2>
                          </div>
                          <button
                            type="button"
                            onClick={() => openAdminTab('categories')}
                            className="text-xs font-semibold text-[#38BDF8] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>View All</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <TopCategoriesDonutChart
                          categories={analyticsData?.topCategories || []}
                          scope={analyticsData?.topCategoriesScope || 'period'}
                          isBn={isBn}
                          onSelectCategory={(catId) => {
                            if (catId) {
                              setProdCatFilter(String(catId));
                              openAdminTab('products');
                            }
                          }}
                        />
                      </div>
                    </div>

                    {/* Bottom Section: Recent Orders (7) + Quick Stats & Recent Activities (5) */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                      {/* Recent Orders Table */}
                      <div className="lg:col-span-7 nx-admin-card p-5 sm:p-6 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-400/35 flex items-center justify-center text-amber-300">
                              <ShoppingBag className="w-4 h-4" />
                            </div>
                            <h2 className="font-display font-bold text-base text-white">
                              {isBn ? 'সাম্প্রতিক অর্ডারসমূহ' : 'Recent Orders'}
                            </h2>
                          </div>
                          <button
                            type="button"
                            onClick={() => openAdminTab('orders')}
                            className="text-xs font-semibold text-[#38BDF8] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>View All</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left">
                            <thead className="text-slate-400 border-b border-white/10">
                              <tr>
                                <th className="py-2.5 pr-3 font-semibold">#</th>
                                <th className="py-2.5 pr-3 font-semibold">Customer</th>
                                <th className="py-2.5 pr-3 font-semibold">Product</th>
                                <th className="py-2.5 pr-3 font-semibold text-right">Amount</th>
                                <th className="py-2.5 pr-3 font-semibold">Status</th>
                                <th className="py-2.5 pr-3 font-semibold">Date</th>
                                <th className="py-2.5 font-semibold text-right">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/10">
                              {recentOrders.length === 0 ? (
                                <tr>
                                  <td colSpan={7} className="py-8 text-center text-slate-400">
                                    No orders placed yet.
                                  </td>
                                </tr>
                              ) : (
                                recentOrders.map((o) => {
                                  const firstItem = o.items?.[0];
                                  const itemProd = firstItem ? productsById.get(firstItem.product_id) : undefined;
                                  const extraCount = Math.max(0, (o.items?.length || 1) - 1);
                                  const custInit = (o.customer_name || 'CU')
                                    .split(/\s+/)
                                    .slice(0, 2)
                                    .map((w) => w[0]?.toUpperCase() || '')
                                    .join('');
                                  return (
                                    <tr key={o.id} className="hover:bg-white/[0.04] transition-colors">
                                      <td className="py-3 pr-3 font-mono font-bold text-[#38BDF8] whitespace-nowrap">
                                        {o.order_number}
                                      </td>
                                      <td className="py-3 pr-3">
                                        <div className="flex items-center gap-2 min-w-[120px]">
                                          <span className="w-7 h-7 rounded-full bg-white/10 border border-white/15 text-[10px] font-bold text-white flex items-center justify-center shrink-0">
                                            {custInit}
                                          </span>
                                          <span className="font-medium text-white truncate max-w-[130px]">
                                            {o.customer_name}
                                          </span>
                                        </div>
                                      </td>
                                      <td className="py-3 pr-3">
                                        <div className="flex items-center gap-2 min-w-[140px]">
                                          <div className="w-7 h-7 rounded-lg overflow-hidden border border-white/10 bg-white/5 shrink-0">
                                            <ProductVisual
                                              imageUrl={itemProd?.image_url || ''}
                                              title={firstItem?.product_name || 'Order Item'}
                                              brand={itemProd?.brand || 'NEXORA'}
                                              categorySlug={itemProd?.category_slug}
                                              width={28}
                                              height={28}
                                              className="w-full h-full"
                                              iconSize="w-3.5 h-3.5"
                                            />
                                          </div>
                                          <span className="text-slate-200 truncate max-w-[150px]">
                                            {firstItem?.product_name || `${o.payment_method.toUpperCase()} Order`}
                                            {extraCount > 0 ? ` +${extraCount}` : ''}
                                          </span>
                                        </div>
                                      </td>
                                      <td className="py-3 pr-3 text-right font-bold tabular-nums text-white whitespace-nowrap">
                                        {formatBDT(o.total_amount)}
                                      </td>
                                      <td className="py-3 pr-3 whitespace-nowrap">
                                        <span className={`inline-flex px-2.5 py-0.5 rounded-full border text-[10px] font-bold capitalize ${statusBadgeStyle(o.order_status)}`}>
                                          {localizeStatus(o.order_status, lang)}
                                        </span>
                                      </td>
                                      <td className="py-3 pr-3 text-slate-400 whitespace-nowrap tabular-nums">
                                        {formatDisplayDate(o.created_at)}
                                      </td>
                                      <td className="py-3 text-right whitespace-nowrap">
                                        <button
                                          type="button"
                                          onClick={() => setSelectedOrderForModal(o)}
                                          className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-[#0066FF]/30 border border-white/10 text-[11px] font-semibold text-[#38BDF8] hover:text-white cursor-pointer transition-colors"
                                        >
                                          Details
                                        </button>
                                      </td>
                                    </tr>
                                  );
                                })
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Quick Stats + Recent Activities */}
                      <div className="lg:col-span-5 space-y-5">
                        {/* Quick Stats */}
                        <div className="nx-admin-card p-5 space-y-4">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <TrendingUp className="w-4 h-4 text-[#A855F7]" />
                              <h2 className="font-display font-bold text-base text-white">
                                {isBn ? 'দ্রুত পরিসংখ্যান' : 'Quick Stats'}
                              </h2>
                            </div>
                            <button
                              type="button"
                              onClick={() => openAdminTab('analytics')}
                              className="text-xs font-semibold text-[#38BDF8] hover:underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span>View Details</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3 gap-3">
                            {[
                              {
                                label: isBn ? 'মোট পণ্য' : 'Total Products',
                                val: Number(data.kpis.totalProducts || data.products.length).toLocaleString(),
                                bg: 'from-purple-500/20 to-[#050D25]/80 border-purple-400/25',
                                iconColor: 'text-purple-400 bg-purple-500/20',
                                icon: Package,
                                targetTab: 'products' as AdminTab,
                              },
                              {
                                label: isBn ? 'অপেক্ষমাণ অর্ডার' : 'Pending Orders',
                                val: Number(
                                  data.kpis.pendingOrders ??
                                    data.orders.filter((o) => o.order_status === 'pending' || o.payment_status === 'pending').length
                                ).toLocaleString(),
                                bg: 'from-sky-500/20 to-[#050D25]/80 border-sky-400/25',
                                iconColor: 'text-sky-400 bg-sky-500/20',
                                icon: ShoppingCart,
                                targetTab: 'orders' as AdminTab,
                              },
                              {
                                label: isBn ? 'অপেক্ষমাণ সেলার' : 'Pending Sellers',
                                val: Number(
                                  data.kpis.pendingSellers ?? data.stores.filter((s) => s.status === 'pending').length
                                ).toLocaleString(),
                                bg: 'from-amber-500/20 to-[#050D25]/80 border-amber-400/25',
                                iconColor: 'text-amber-400 bg-amber-500/20',
                                icon: StoreIcon,
                                targetTab: 'sellers' as AdminTab,
                              },
                              {
                                label: isBn ? 'কম স্টক পণ্য' : 'Low Stock SKUs',
                                val: Number(
                                  data.kpis.lowStockCount ??
                                    data.products.filter((p) => Number(p.stock_qty) <= Number(data.kpis.lowStockThreshold ?? data.settings?.product_low_stock_threshold ?? 5)).length
                                ).toLocaleString(),
                                bg: 'from-rose-500/20 to-[#050D25]/80 border-rose-400/25',
                                iconColor: 'text-rose-400 bg-rose-500/20',
                                icon: AlertTriangle,
                                targetTab: 'products' as AdminTab,
                              },
                              {
                                label: isBn ? 'মোট অর্ডার' : 'All-Time Orders',
                                val: (k?.allTimeOrders ?? data.kpis.totalOrders).toLocaleString(),
                                bg: 'from-emerald-500/20 to-[#050D25]/80 border-emerald-400/25',
                                iconColor: 'text-emerald-400 bg-emerald-500/20',
                                icon: ShoppingBag,
                                targetTab: 'orders' as AdminTab,
                              },
                              {
                                label: isBn ? 'গড় রেটিং' : 'Avg Rating',
                                val: avgRating > 0 ? avgRating.toFixed(1) : '—',
                                bg: 'from-indigo-500/20 to-[#050D25]/80 border-indigo-400/25',
                                iconColor: 'text-indigo-400 bg-indigo-500/20',
                                icon: Star,
                                targetTab: 'reviews' as AdminTab,
                              },
                            ].map((qs) => (
                              <button
                                key={qs.label}
                                type="button"
                                onClick={() => openAdminTab(qs.targetTab)}
                                className={`rounded-xl p-3 bg-gradient-to-br ${qs.bg} border flex flex-col items-center text-center gap-1.5 hover:brightness-110 transition-all cursor-pointer`}
                              >
                                <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${qs.iconColor}`}>
                                  <qs.icon className="w-4 h-4" />
                                </div>
                                <p className="font-display font-extrabold text-lg text-white tabular-nums leading-tight">
                                  {qs.val}
                                </p>
                                <p className="text-[11px] text-slate-400">{qs.label}</p>
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Recent Activities Timeline */}
                        <div className="nx-admin-card p-5 space-y-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Bell className="w-4 h-4 text-amber-400" />
                              <h2 className="font-display font-bold text-base text-white">
                                {isBn ? 'সাম্প্রতিক কার্যক্রম' : 'Recent Activities'}
                              </h2>
                            </div>
                            <button
                              type="button"
                              onClick={() => openAdminTab('messages')}
                              className="text-xs font-semibold text-[#38BDF8] hover:underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span>View All</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="space-y-3 max-h-[250px] overflow-y-auto pr-1">
                            {(analyticsData?.recentActivities || []).length === 0 ? (
                              <p className="text-xs text-slate-400 py-4 text-center">
                                No recent marketplace activities logged yet.
                              </p>
                            ) : (
                              (analyticsData?.recentActivities || []).slice(0, 6).map((act) => {
                                const dotColor =
                                  act.type === 'seller'
                                    ? 'bg-emerald-400 shadow-[0_0_8px_#34D399]'
                                    : act.type === 'order'
                                      ? 'bg-[#38BDF8] shadow-[0_0_8px_#38BDF8]'
                                      : act.type === 'review'
                                        ? 'bg-amber-400 shadow-[0_0_8px_#FBBF24]'
                                        : 'bg-purple-400 shadow-[0_0_8px_#C084FC]';
                                return (
                                  <div key={act.id} className="flex items-start justify-between gap-3 text-xs pb-2.5 border-b border-white/10 last:border-b-0 last:pb-0">
                                    <div className="flex items-start gap-2.5 min-w-0">
                                      <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${dotColor}`} />
                                      <div className="min-w-0">
                                        <p className="text-slate-100 font-medium leading-snug truncate">{act.title}</p>
                                        {act.detail && (
                                          <p className="text-[11px] text-slate-400 truncate mt-0.5">{act.detail}</p>
                                        )}
                                      </div>
                                    </div>
                                    <span className="text-[11px] text-slate-400 whitespace-nowrap tabular-nums shrink-0">
                                      {formatRelativeTime(act.created_at)}
                                    </span>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Low Stock Alerts & Recent Financial Transactions */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                      <div className="lg:col-span-6 nx-admin-card p-5 sm:p-6 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-rose-500/20 border border-rose-400/35 flex items-center justify-center text-rose-300">
                              <AlertTriangle className="w-4 h-4" />
                            </div>
                            <div>
                              <h2 className="font-display font-bold text-base text-white">
                                {isBn ? 'কম স্টক সতর্কতা' : 'Low Stock Products'}
                              </h2>
                              <p className="text-[11px] text-slate-400">
                                SKUs at or below threshold ({data.kpis.lowStockThreshold ?? data.settings?.product_low_stock_threshold ?? 5} units)
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => openAdminTab('products')}
                            className="text-xs font-semibold text-[#38BDF8] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>Manage Inventory</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {(data.lowStockProducts || []).length === 0 ? (
                          <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/25 p-4 text-xs text-emerald-300 flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>All active catalog SKUs are comfortably stocked above threshold.</span>
                          </div>
                        ) : (
                          <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
                            {(data.lowStockProducts || []).slice(0, 8).map((lp) => (
                              <div
                                key={lp.id}
                                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/10 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-white truncate">{lp.name}</p>
                                  <p className="text-[11px] text-slate-400 truncate mt-0.5">
                                    {lp.store_name || 'NEXORA Official'} · {lp.category_name} · {formatBDT(lp.selling_price)}
                                  </p>
                                </div>
                                <span
                                  className={`px-2.5 py-1 rounded-full border text-[11px] font-bold tabular-nums shrink-0 ${
                                    lp.stock_qty <= 0
                                      ? 'bg-rose-500/20 text-rose-300 border-rose-400/35'
                                      : 'bg-amber-500/20 text-amber-300 border-amber-400/35'
                                  }`}
                                >
                                  {lp.stock_qty <= 0 ? 'Out of Stock' : `${lp.stock_qty} left`}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="lg:col-span-6 nx-admin-card p-5 sm:p-6 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-400/35 flex items-center justify-center text-emerald-300">
                              <CreditCard className="w-4 h-4" />
                            </div>
                            <div>
                              <h2 className="font-display font-bold text-base text-white">
                                {isBn ? 'সাম্প্রতিক লেনদেন' : 'Recent Transactions'}
                              </h2>
                              <p className="text-[11px] text-slate-400">
                                Latest manual bKash/Nagad/Rocket/Bank submissions &amp; settlements
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => openAdminTab('payments')}
                            className="text-xs font-semibold text-[#38BDF8] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>Payment Desk</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {(data.recentTransactions || []).length === 0 ? (
                          <div className="rounded-xl bg-white/[0.03] border border-white/10 p-4 text-xs text-slate-400 text-center">
                            No payment transactions recorded yet.
                          </div>
                        ) : (
                          <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
                            {(data.recentTransactions || []).slice(0, 8).map((tx) => {
                              const st = tx.status.toLowerCase();
                              const badgeCls =
                                st === 'verified' || st === 'paid'
                                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
                                  : st === 'rejected' || st === 'refunded'
                                    ? 'bg-rose-500/20 text-rose-300 border-rose-400/30'
                                    : 'bg-amber-500/20 text-amber-300 border-amber-400/30';
                              return (
                                <div
                                  key={tx.id}
                                  className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/10 text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="font-mono font-bold text-[#38BDF8]">{tx.order_number}</span>
                                      <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-bold uppercase text-slate-200">
                                        {tx.payment_method}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-slate-400 truncate mt-0.5">
                                      {tx.customer_name}
                                      {tx.trx_id ? ` · TrxID ${tx.trx_id}` : ''} · {formatRelativeTime(tx.created_at)}
                                    </p>
                                  </div>
                                  <div className="text-right shrink-0 space-y-1">
                                    <p className="font-bold text-white tabular-nums">{formatBDT(tx.amount)}</p>
                                    <span className={`inline-flex px-2 py-0.5 rounded-full border text-[10px] font-bold capitalize ${badgeCls}`}>
                                      {tx.status.replace(/_/g, ' ')}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Compact Live System Health Strip */}
                    {sysHealth && (
                      <div className="nx-admin-card px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className={`inline-flex items-center gap-1.5 font-bold ${sysHealth.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                            <span className={`w-2 h-2 rounded-full ${sysHealth.ok ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                            {sysHealth.ok ? 'Marketplace Systems Healthy' : 'Database Alert'}
                          </span>
                          <span className="text-slate-400 tabular-nums">
                            DB: <strong className="text-white uppercase">{sysHealth.database}</strong>
                            {sysHealth.dbLatencyMs !== undefined ? ` (${sysHealth.dbLatencyMs}ms)` : ''}
                          </span>
                          <span className="text-slate-400 font-mono text-[11px]">
                            Migration: <strong className="text-white">{sysHealth.migrationVersion || 'untracked'}</strong>
                          </span>
                          <span className="text-slate-400">
                            Storage: <strong className="text-white">{sysHealth.storage}</strong>
                          </span>
                          <span className="text-slate-400">
                            Payments: <strong className="text-white">bKash · Nagad · Rocket · Bank · COD</strong>
                          </span>
                        </div>
                        <div className="flex items-center gap-3 text-[11px]">
                          <span className="text-emerald-400 font-semibold">Courier: 100% Manual</span>
                          <button type="button" onClick={loadSysHealth} className="text-[#38BDF8] hover:underline cursor-pointer">
                            Re-check
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* 1B. ANALYTICS WORKSPACE */}
              {tab === 'analytics' && (() => {
                const aKpis = analyticsData?.kpis;
                return (
                  <div className="space-y-6">
                    <div className="nx-admin-card rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-display font-bold text-base text-white flex items-center gap-2">
                          <BarChart3 className="w-4 h-4 text-[#38BDF8]" />
                          <span>Marketplace Analytics &amp; Revenue Telemetry</span>
                        </h2>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Real-time BDT revenue velocity, order pipeline, category mix, and top-performing SKUs.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        {(
                          [
                            { id: 'today', label: 'Today' },
                            { id: '7d', label: '7D' },
                            { id: '30d', label: '30D' },
                            { id: '90d', label: '90D' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setAnalyticsRange(opt.id);
                              loadAnalytics(opt.id, customDateFrom, customDateTo, false);
                            }}
                            className={`px-3 py-1.5 rounded-xl font-semibold cursor-pointer transition-colors ${
                              analyticsRange === opt.id
                                ? 'bg-[#0066FF] text-white shadow-[0_4px_14px_rgba(0,102,255,0.45)]'
                                : 'bg-white/5 border border-white/10 text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => loadAnalytics(analyticsRange, customDateFrom, customDateTo, false)}
                          disabled={analyticsLoading}
                          className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${analyticsLoading ? 'animate-spin' : ''}`} />
                          <span>Refresh</span>
                        </button>
                      </div>
                    </div>

                    {/* Period Summary Row */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                      {[
                        {
                          label: 'Total Revenue',
                          value: formatBDT(aKpis?.totalSales ?? data.kpis.confirmedSales),
                          delta: `${(aKpis?.salesGrowthPct ?? 0) >= 0 ? '+' : ''}${(aKpis?.salesGrowthPct ?? 0).toFixed(1)}% vs prior`,
                          gradient: 'from-[#0066FF]/25 via-[#0B1739]/85 to-[#0B1739]/90 border-[#0066FF]/35',
                          accent: 'text-[#38BDF8]',
                        },
                        {
                          label: 'Orders in Period',
                          value: String(aKpis?.totalOrders ?? data.kpis.totalOrders),
                          delta: `${(aKpis?.ordersGrowthPct ?? 0) >= 0 ? '+' : ''}${(aKpis?.ordersGrowthPct ?? 0).toFixed(1)}% vs prior`,
                          gradient: 'from-emerald-500/20 via-[#0B1739]/85 to-[#0B1739]/90 border-emerald-400/30',
                          accent: 'text-emerald-300',
                        },
                        {
                          label: 'Net Customers',
                          value: String(aKpis?.totalCustomers ?? data.kpis.totalCustomers),
                          delta: `${(aKpis?.customersGrowthPct ?? 0) >= 0 ? '+' : ''}${(aKpis?.customersGrowthPct ?? 0).toFixed(1)}% vs prior`,
                          gradient: 'from-purple-500/25 via-[#0B1739]/85 to-[#0B1739]/90 border-purple-400/30',
                          accent: 'text-purple-300',
                        },
                        {
                          label: 'Verified Rating',
                          value: `${(aKpis?.averageRating ?? 0).toFixed(1)} / 5.0`,
                          delta: `${aKpis?.ratingCount ?? data.reviews.length} customer reviews`,
                          gradient: 'from-amber-500/20 via-[#0B1739]/85 to-[#0B1739]/90 border-amber-400/30',
                          accent: 'text-amber-300',
                        },
                      ].map((card) => (
                        <div
                          key={card.label}
                          className={`rounded-2xl p-5 bg-gradient-to-br ${card.gradient} border backdrop-blur-xl shadow-[0_14px_34px_rgba(2,8,28,0.45)]`}
                        >
                          <p className="text-xs font-medium text-slate-300">{card.label}</p>
                          <p className="font-display font-extrabold text-2xl text-white mt-1 tabular-nums">{card.value}</p>
                          <p className={`text-[11px] font-semibold mt-1.5 ${card.accent}`}>{card.delta}</p>
                        </div>
                      ))}
                    </div>

                    {/* Charts Row */}
                    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                      <div className="xl:col-span-7 nx-admin-card rounded-2xl p-5">
                        <div className="flex items-center justify-between gap-2 mb-3">
                          <div>
                            <h3 className="font-display font-bold text-base text-white">Revenue &amp; Orders Trend</h3>
                            <p className="text-xs text-slate-400">Dual spline curve over {analyticsData?.label || 'selected period'}</p>
                          </div>
                        </div>
                        <SalesOverviewLineChart series={analyticsData?.series || []} isBn={isBn} />
                      </div>
                      <div className="xl:col-span-5 nx-admin-card rounded-2xl p-5">
                        <div className="flex items-center justify-between gap-2 mb-3">
                          <div>
                            <h3 className="font-display font-bold text-base text-white">Category Share</h3>
                            <p className="text-xs text-slate-400">GMV distribution across NEXORA categories</p>
                          </div>
                        </div>
                        <TopCategoriesDonutChart
                          categories={analyticsData?.topCategories || []}
                          scope={analyticsData?.topCategoriesScope || 'all_time'}
                          isBn={isBn}
                          onSelectCategory={() => openAdminTab('categories')}
                        />
                      </div>
                    </div>

                    {/* Order Pipeline & Payment Methods Breakdown */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                      <div className="nx-admin-card rounded-2xl p-5 space-y-3.5">
                        <h3 className="font-display font-bold text-sm text-white">Order Fulfillment Pipeline</h3>
                        {(() => {
                          const breakdownEntries = Object.entries(analyticsData?.orderStatusBreakdown || {}) as Array<[string, number]>;
                          const total = breakdownEntries.reduce((sum, [, count]) => sum + Number(count || 0), 0);
                          if (total === 0) {
                            return <p className="text-xs text-slate-400">No order distribution recorded in this period.</p>;
                          }
                          return (
                            <div className="space-y-2.5">
                              {breakdownEntries.map(([statusKey, count]) => {
                                const pct = Math.round((Number(count || 0) / Math.max(1, total)) * 100);
                                return (
                                  <div key={statusKey} className="space-y-1 text-xs">
                                    <div className="flex items-center justify-between">
                                      <span className="capitalize text-slate-200 font-medium">{localizeStatus(statusKey, lang)}</span>
                                      <span className="text-slate-300 font-bold tabular-nums">
                                        {count} orders ({pct}%)
                                      </span>
                                    </div>
                                    <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                                      <div
                                        className="h-full rounded-full bg-gradient-to-r from-[#0066FF] to-[#38BDF8]"
                                        style={{ width: `${Math.max(4, pct)}%` }}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })()}
                      </div>

                      <div className="nx-admin-card rounded-2xl p-5 space-y-3.5">
                        <h3 className="font-display font-bold text-sm text-white">Payment Gateway Mix</h3>
                        {(analyticsData?.paymentMethodBreakdown || []).length === 0 ? (
                          <p className="text-xs text-slate-400">No payment method volume recorded in this period.</p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {(analyticsData?.paymentMethodBreakdown || []).map((pm) => (
                              <div key={pm.method} className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-1">
                                <div className="flex items-center justify-between text-xs">
                                  <span className="uppercase font-bold text-[#38BDF8]">{pm.method}</span>
                                  <span className="text-slate-400 tabular-nums">{pm.orders} orders</span>
                                </div>
                                <p className="font-display font-extrabold text-lg text-white tabular-nums">{formatBDT(pm.amount)}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Top Selling Products */}
                    <div className="nx-admin-card rounded-2xl overflow-hidden">
                      <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
                        <div>
                          <h3 className="font-display font-bold text-sm text-white">Top Performing Products</h3>
                          <p className="text-[11px] text-slate-400">Ranked by real verified order units and BDT revenue</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openAdminTab('products')}
                          className="text-xs font-semibold text-[#38BDF8] hover:text-white cursor-pointer"
                        >
                          Manage Products →
                        </button>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-white/[0.03] text-slate-400 border-b border-white/10">
                            <tr>
                              <th className="px-4 py-3">Product</th>
                              <th className="px-4 py-3">Brand</th>
                              <th className="px-4 py-3 text-right">Units Sold</th>
                              <th className="px-4 py-3 text-right">Revenue</th>
                              <th className="px-4 py-3 text-right">Stock</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/10">
                            {(analyticsData?.topProducts || []).length === 0 ? (
                              <tr>
                                <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                                  No product sales recorded in this date range.
                                </td>
                              </tr>
                            ) : (
                              (analyticsData?.topProducts || []).map((tp) => (
                                <tr key={tp.id} className="hover:bg-white/[0.04]">
                                  <td className="px-4 py-3 font-semibold text-white">{tp.name}</td>
                                  <td className="px-4 py-3 text-slate-300">{tp.brand || 'NEXORA'}</td>
                                  <td className="px-4 py-3 text-right tabular-nums text-[#38BDF8] font-bold">{tp.units_sold}</td>
                                  <td className="px-4 py-3 text-right tabular-nums font-bold text-white">{formatBDT(tp.revenue)}</td>
                                  <td className="px-4 py-3 text-right tabular-nums text-slate-300">{tp.stock_qty}</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                );
              })()}

            {/* NEXORA AI COMMERCE HUB (17-SECTION UNIFIED PLATFORM) */}
            {tab === 'commerce_hub' && (
              <Suspense fallback={<div className="p-6 text-xs text-slate-400">Loading NEXORA AI Commerce Hub...</div>}>
                <AdminCommerceHub
                  onNavigateTab={(target) => setTab(target as AdminTab)}
                  onNotify={(msg) => notify(msg)}
                />
              </Suspense>
            )}

            {/* MANUAL FACEBOOK PRODUCT IMPORT CENTER (ZERO BUDGET / ANDROID) */}
            {tab === 'facebook_import' && (
              <Suspense fallback={<div className="p-6 text-xs text-slate-400">Loading Facebook Product Import Center...</div>}>
                <AdminFacebookImportCenter
                  isBn={isBn}
                  onNotify={notify}
                  onStatsChange={setFbImportCount}
                  onProductChanged={() => {
                    loadAdmin(true).catch(() => {});
                  }}
                  onOpenProductManager={() => setTab('products')}
                />
              </Suspense>
            )}

            {/* MANUAL FACEBOOK PUBLISHING CENTER */}
            {tab === 'facebook_sync' && (
              <Suspense fallback={<div className="p-6 text-xs text-slate-400">Loading Manual Facebook Publishing Center...</div>}>
                <AdminFacebookPublisher
                  isBn={isBn}
                  initialProductId={fbTargetProductId}
                  onNotify={notify}
                  onStatsChange={setFbPendingCount}
                  onProductUpdated={() => {
                    loadAdmin(true).catch(() => {});
                  }}
                />
              </Suspense>
            )}

            <div className="nx-admin-legacy-adapt space-y-6">
            {/* 2. CENTRAL PRODUCT MANAGER */}
            {tab === 'products' && (
              <div className="space-y-5">
                {/* Status Lifecycle Filter Pills */}
                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-3 flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'all', label: isBn ? 'সব' : 'All', count: prodStatusCounts.all },
                      { id: 'pending_review', label: isBn ? 'রিভিউ বাকি' : 'Pending Review', count: prodStatusCounts.pending_review },
                      { id: 'published', label: isBn ? 'প্রকাশিত' : 'Published', count: prodStatusCounts.published },
                      { id: 'approved', label: isBn ? 'অনুমোদিত' : 'Approved', count: prodStatusCounts.approved },
                      { id: 'draft', label: isBn ? 'খসড়া' : 'Draft', count: prodStatusCounts.draft },
                      { id: 'rejected', label: isBn ? 'প্রত্যাখ্যাত' : 'Rejected', count: prodStatusCounts.rejected },
                      { id: 'archived', label: isBn ? 'আর্কাইভ' : 'Archived', count: prodStatusCounts.archived },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setProdStatusFilter(st.id)}
                      className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        prodStatusFilter === st.id
                          ? 'bg-[#1746A2] text-white'
                          : 'bg-[#F8FAFC] dark:bg-slate-800 text-[#475467] dark:text-slate-300 hover:border-[#1746A2] border border-[#E4E7EC] dark:border-slate-700'
                      }`}
                    >
                      <span>{st.label}</span>
                      <span className="px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/10 text-[10px] tabular-nums">{st.count}</span>
                    </button>
                  ))}
                </div>

                {/* Search, Export & Bulk Actions Toolbar */}
                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                    <input
                      aria-label="Search products, brand, or store"
                      value={prodSearch}
                      onChange={(e) => setProdSearch(e.target.value)}
                      placeholder={isBn ? 'পণ্য, ব্র্যান্ড বা স্টোর খুঁজুন...' : 'Search product, brand, store...'}
                      className="px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs flex-1 min-w-[180px]"
                    />
                    <select
                      aria-label="Filter products by category"
                      value={prodCatFilter}
                      onChange={(e) => setProdCatFilter(e.target.value)}
                      className="px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs bg-white dark:bg-slate-800"
                    >
                      <option value="">{isBn ? 'সব ক্যাটাগরি' : 'All Categories'}</option>
                      {data.categories.map((c) => (
                        <option key={c.id} value={String(c.id)}>
                          {c.name} ({c.product_count})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleExportProducts('csv')}
                      className="min-h-[40px] px-3 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5 text-[#1746A2]" />
                      <span>Export CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportProducts('json')}
                      className="min-h-[40px] px-3 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Export JSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('facebook_import')}
                      className="min-h-[40px] px-3.5 rounded-lg bg-[#0B1F3A] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <UploadCloud className="w-3.5 h-3.5" />
                      <span>{isBn ? 'ফেসবুক ইমপোর্ট সেন্টার' : 'FB Import Center'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCsvBox((v) => !v)}
                      className="min-h-[40px] px-3.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#1746A2] dark:text-blue-400 cursor-pointer whitespace-nowrap"
                    >
                      {isBn ? 'CSV বাল্ক ইমপোর্ট' : 'CSV Bulk Import'}
                    </button>
                    {selectedProdIds.length > 0 && (
                      <>
                        <button type="button" onClick={() => handleBulkAction('approve')} className="min-h-[40px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold cursor-pointer whitespace-nowrap">
                          {isBn ? `অনুমোদন (${selectedProdIds.length})` : `Approve (${selectedProdIds.length})`}
                        </button>
                        <button type="button" onClick={() => handleBulkAction('publish')} className="min-h-[40px] px-3 rounded-lg bg-[#1746A2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap">
                          {isBn ? `প্রকাশ (${selectedProdIds.length})` : `Publish (${selectedProdIds.length})`}
                        </button>
                        <button type="button" onClick={() => handleBulkAction('archive')} className="min-h-[40px] px-3 rounded-lg bg-amber-600 text-white text-xs font-semibold cursor-pointer whitespace-nowrap">
                          {isBn ? `আর্কাইভ (${selectedProdIds.length})` : `Archive (${selectedProdIds.length})`}
                        </button>
                        <button type="button" onClick={() => handleBulkAction('delete')} className="min-h-[40px] px-3 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer whitespace-nowrap">
                          {isBn ? `মুছুন (${selectedProdIds.length})` : `Delete (${selectedProdIds.length})`}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {showCsvBox && (
                  <form onSubmit={handleCsvImport} className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-3">
                    <p className="text-xs font-bold text-[#0B1F3A] dark:text-white">Bulk CSV Import (name,category,brand,reference_price,stock,image_url)</p>
                    <textarea
                      rows={4}
                      value={csvText}
                      onChange={(e) => setCsvText(e.target.value)}
                      placeholder="name,category,brand,reference_price,stock,image_url"
                      className="w-full p-3 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs"
                    />
                    <button type="submit" className="px-4 py-2 rounded-lg bg-[#1746A2] text-white text-xs font-semibold cursor-pointer">
                      {isBn ? 'CSV সারি ইমপোর্ট করুন' : 'Import CSV Rows'}
                    </button>
                  </form>
                )}

                {/* Add Product Section (Real File Upload + AI Assist + SEO) */}
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (newProdUploading) {
                      notify('Please wait for image uploads to finish.');
                      return;
                    }
                    try {
                      const variantList = newProdVariants
                        .split(',')
                        .map((v) => v.trim())
                        .filter(Boolean);
                      await apiFetch('/admin/products', {
                        method: 'POST',
                        body: JSON.stringify({
                          name: newProdName,
                          brand: newProdBrand,
                          categoryId: newProdCatId,
                          subcategory: newProdSubcat.trim(),
                          variants: variantList.length > 0 ? variantList : ['Standard'],
                          referencePrice: Number(newProdRefPrice),
                          applyPlus50: true,
                          stockQty: Number(newProdStock),
                          images: newProdImages,
                          description: newProdDesc,
                          status: newProdStatus,
                          seoTitle: newProdSeoTitle.trim(),
                          seoDescription: newProdSeoDesc.trim(),
                        }),
                      });
                      setNewProdName('');
                      setNewProdBrand('');
                      setNewProdSubcat('');
                      setNewProdVariants('');
                      setNewProdDesc('');
                      setNewProdSeoTitle('');
                      setNewProdSeoDesc('');
                      setNewProdImages([]);
                      notify(
                        newProdStatus === 'draft'
                          ? 'Product saved as draft.'
                          : 'Product created and synced to storefront.'
                      );
                      await loadAdmin();
                      onRefreshBootstrap();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Unable to create product.');
                    }
                  }}
                  className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl p-4 sm:p-6 space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E4E7EC] dark:border-slate-700">
                    <div>
                      <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-slate-100">
                        Add New Product
                      </h3>
                      <p className="text-xs text-[#667085] dark:text-slate-400">
                        Upload photos directly, use AI Assist for descriptions & SEO, and choose Draft or Published status.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={newProdAiBusy}
                        onClick={() => handleAdminAiAssist('create')}
                        className="min-h-[40px] px-3.5 rounded-xl bg-gradient-to-r from-[#0066FF] to-[#7C3AED] hover:brightness-110 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{newProdAiBusy ? 'Generating...' : 'AI Assist Copy & SEO'}</span>
                      </button>
                      <span className="text-xs font-semibold text-[#1746A2] tabular-nums">
                        Selling: {formatBDT(Math.max(1, Math.round(Number(newProdRefPrice) || 0)) + 50)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-end">
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-medium mb-1">Product Name *</label>
                      <input
                        required
                        value={newProdName}
                        onChange={(e) => setNewProdName(e.target.value)}
                        placeholder="Product title"
                        className="w-full px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium mb-1">Brand *</label>
                      <input
                        required
                        value={newProdBrand}
                        onChange={(e) => setNewProdBrand(e.target.value)}
                        placeholder="Brand"
                        className="w-full px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium mb-1">Category</label>
                      <select
                        value={newProdCatId}
                        onChange={(e) => setNewProdCatId(Number(e.target.value))}
                        className="w-full px-2.5 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs bg-white dark:bg-slate-800"
                      >
                        {data.categories.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium mb-1">Ref Price (+৳50 auto)</label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={newProdRefPrice}
                        onChange={(e) => setNewProdRefPrice(e.target.value)}
                        className="w-full px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium mb-1">Stock</label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={newProdStock}
                        onChange={(e) => setNewProdStock(e.target.value)}
                        className="w-full px-2.5 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-medium mb-1">Subcategory (optional)</label>
                      <input
                        value={newProdSubcat}
                        onChange={(e) => setNewProdSubcat(e.target.value)}
                        placeholder="e.g. Wireless Audio, Sneakers"
                        className="w-full px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-5">
                      <label className="block text-[11px] font-medium mb-1">Variants (comma separated, optional)</label>
                      <input
                        value={newProdVariants}
                        onChange={(e) => setNewProdVariants(e.target.value)}
                        placeholder="e.g. Black, Silver or M, L, XL"
                        className="w-full px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label htmlFor="admin-new-status" className="block text-[11px] font-medium mb-1">Initial Status</label>
                      <select
                        id="admin-new-status"
                        value={newProdStatus}
                        onChange={(e) => setNewProdStatus(e.target.value as 'draft' | 'approved' | 'published')}
                        className="w-full px-2.5 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      >
                        <option value="published">Published (Live)</option>
                        <option value="approved">Approved</option>
                        <option value="draft">Draft (Hidden)</option>
                      </select>
                    </div>
                    <div className="sm:col-span-12">
                      <label className="block text-[11px] font-medium mb-1">Description (optional)</label>
                      <textarea
                        rows={2}
                        value={newProdDesc}
                        onChange={(e) => setNewProdDesc(e.target.value)}
                        placeholder="Highlight features, materials, and warranty details..."
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-5">
                      <label className="block text-[11px] font-medium mb-1">SEO Title (optional)</label>
                      <input
                        value={newProdSeoTitle}
                        onChange={(e) => setNewProdSeoTitle(e.target.value)}
                        placeholder="Auto-filled via AI Assist or leave blank"
                        className="w-full px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-7">
                      <label className="block text-[11px] font-medium mb-1">SEO Meta Description (optional)</label>
                      <input
                        value={newProdSeoDesc}
                        onChange={(e) => setNewProdSeoDesc(e.target.value)}
                        placeholder="Concise search snippet for Google..."
                        className="w-full px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[#E4E7EC] dark:border-slate-700">
                    <ProductImageManager
                      images={newProdImages}
                      onChange={setNewProdImages}
                      productTitle={newProdName.trim() || 'New Product'}
                      onUploadingChange={setNewProdUploading}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-[#E4E7EC] dark:border-slate-700">
                    {newProdImages.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setNewProdImages([])}
                        className="min-h-[42px] px-3.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-medium text-[#667085] hover:text-[#101828] cursor-pointer"
                      >
                        Clear Images
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={newProdUploading}
                      className="min-h-[42px] px-5 rounded-lg bg-[#1746A2] hover:bg-[#133A88] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      {newProdUploading
                        ? 'Uploading Images...'
                        : newProdStatus === 'draft'
                          ? 'Save Draft Product'
                          : '+ Publish Product'}
                    </button>
                  </div>
                </form>

                {/* Reject Seller Product Modal */}
                {rejectProdModal && (
                  <form
                    onSubmit={handleConfirmRejectProduct}
                    className="bg-red-950/30 border border-red-500/50 rounded-2xl p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display font-bold text-sm text-red-200">
                        Reject Product: {rejectProdModal.name}
                      </h3>
                      <button
                        type="button"
                        onClick={() => setRejectProdModal(null)}
                        className="text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                    <p className="text-xs text-slate-300">
                      Provide a clear reason. The seller will see this explanation in their dashboard so they can fix and resubmit.
                    </p>
                    <textarea
                      required
                      minLength={3}
                      rows={3}
                      value={rejectProdModal.reason}
                      onChange={(e) => setRejectProdModal({ ...rejectProdModal, reason: e.target.value })}
                      placeholder="e.g. Please upload clearer product photos and verify exact price in BDT."
                      className="w-full p-3 rounded-xl border border-red-400/40 bg-slate-900 text-xs text-white"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setRejectProdModal(null)}
                        className="min-h-[40px] px-4 rounded-lg border border-white/15 text-xs font-semibold text-slate-200 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={prodActionBusyId === rejectProdModal.id}
                        className="min-h-[40px] px-4 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                      >
                        Confirm Rejection & Notify Seller
                      </button>
                    </div>
                  </form>
                )}

                {editingProdId !== null && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (editUploading) {
                        notify('Please wait for image uploads to finish.');
                        return;
                      }
                      try {
                        const variantList = editVariants
                          .split(',')
                          .map((v) => v.trim())
                          .filter(Boolean);
                        await apiFetch(`/admin/products/${editingProdId}`, {
                          method: 'PUT',
                          body: JSON.stringify({
                            name: editName,
                            brand: editBrand,
                            categoryId: editCatId,
                            subcategory: editSubcat.trim(),
                            variants: variantList.length > 0 ? variantList : ['Standard'],
                            description: editDesc,
                            referencePrice: Number(editRefPrice),
                            sellingPrice: Number(editPrice),
                            discountPercent: Number(editDiscount),
                            stockQty: Number(editStock),
                            condition: editCondition,
                            freeDelivery: editFreeDelivery,
                            isFeatured: editIsFeatured,
                            isFlashSale: editIsFlashSale,
                            isTrending: editIsTrending,
                            isBestSeller: editIsBestSeller,
                            images: editImages,
                            status: editStatus,
                            seoTitle: editSeoTitle.trim(),
                            seoDescription: editSeoDesc.trim(),
                            rejectionReason: editStatus === 'rejected' ? editRejectionReason.trim() : undefined,
                          }),
                        });
                        setEditingProdId(null);
                        notify('Product updated and synced live.');
                        await loadAdmin(true);
                        onRefreshBootstrap();
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Unable to update product.');
                      }
                    }}
                    className="bg-white dark:bg-slate-900 border border-[#1746A2] rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E4E7EC] dark:border-slate-700">
                      <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-slate-100">
                        Edit Product #{editingProdId}
                      </h3>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={editAiBusy}
                          onClick={() => handleAdminAiAssist('edit')}
                          className="min-h-[36px] px-3 rounded-lg bg-gradient-to-r from-[#0066FF] to-[#7C3AED] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>{editAiBusy ? 'Generating...' : 'AI Assist Copy & SEO'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingProdId(null)}
                          className="text-xs font-medium text-[#475467] hover:text-[#101828] cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-medium mb-1">Product Name</label>
                        <input
                          required
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium mb-1">Brand</label>
                        <input
                          required
                          value={editBrand}
                          onChange={(e) => setEditBrand(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium mb-1">Category</label>
                        <select
                          value={editCatId}
                          onChange={(e) => setEditCatId(Number(e.target.value))}
                          className="w-full px-2.5 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        >
                          {data.categories.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium mb-1">Subcategory</label>
                        <input
                          value={editSubcat}
                          onChange={(e) => setEditSubcat(e.target.value)}
                          placeholder="Optional"
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium mb-1">Ref Price (৳)</label>
                        <input
                          type="number"
                          min={1}
                          required
                          value={editRefPrice}
                          onChange={(e) => setEditRefPrice(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium mb-1">Selling Price (৳)</label>
                        <input
                          type="number"
                          min={1}
                          required
                          value={editPrice}
                          onChange={(e) => setEditPrice(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium mb-1">Discount (%)</label>
                        <input
                          type="number"
                          min={0}
                          max={85}
                          value={editDiscount}
                          onChange={(e) => setEditDiscount(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium mb-1">Stock</label>
                        <input
                          type="number"
                          min={0}
                          required
                          value={editStock}
                          onChange={(e) => setEditStock(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor="admin-edit-status" className="block text-[11px] font-medium mb-1">Lifecycle Status</label>
                        <select
                          id="admin-edit-status"
                          value={editStatus}
                          onChange={(e) => setEditStatus(e.target.value as ProductStatus)}
                          className="w-full px-2.5 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        >
                          <option value="published">Published (Live)</option>
                          <option value="approved">Approved</option>
                          <option value="pending_review">Pending Review</option>
                          <option value="draft">Draft</option>
                          <option value="rejected">Rejected</option>
                          <option value="archived">Archived</option>
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor="admin-edit-condition" className="block text-[11px] font-medium mb-1">Condition</label>
                        <select
                          id="admin-edit-condition"
                          value={editCondition}
                          onChange={(e) => setEditCondition(e.target.value as 'new' | 'refurbished')}
                          className="w-full px-2.5 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        >
                          <option value="new">New</option>
                          <option value="refurbished">Refurbished</option>
                        </select>
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-medium mb-1">Variants (comma separated)</label>
                        <input
                          value={editVariants}
                          onChange={(e) => setEditVariants(e.target.value)}
                          placeholder="e.g. Black, Silver or M, L"
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-8 flex flex-wrap items-center gap-4 pb-1.5 text-xs">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={editFreeDelivery} onChange={(e) => setEditFreeDelivery(e.target.checked)} />
                          <span>Free Delivery</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={editIsFeatured} onChange={(e) => setEditIsFeatured(e.target.checked)} />
                          <span>Featured</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={editIsFlashSale} onChange={(e) => setEditIsFlashSale(e.target.checked)} />
                          <span>Flash Sale</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={editIsTrending} onChange={(e) => setEditIsTrending(e.target.checked)} />
                          <span>Trending</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={editIsBestSeller} onChange={(e) => setEditIsBestSeller(e.target.checked)} />
                          <span>Best Seller</span>
                        </label>
                      </div>
                      <div className="sm:col-span-12">
                        <label className="block text-[11px] font-medium mb-1">Description</label>
                        <textarea
                          rows={2}
                          value={editDesc}
                          onChange={(e) => setEditDesc(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-medium mb-1">SEO Title</label>
                        <input
                          value={editSeoTitle}
                          onChange={(e) => setEditSeoTitle(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-7">
                        <label className="block text-[11px] font-medium mb-1">SEO Meta Description</label>
                        <input
                          value={editSeoDesc}
                          onChange={(e) => setEditSeoDesc(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        />
                      </div>
                      {editStatus === 'rejected' && (
                        <div className="sm:col-span-12">
                          <label className="block text-[11px] font-medium text-red-400 mb-1">Rejection Reason</label>
                          <input
                            value={editRejectionReason}
                            onChange={(e) => setEditRejectionReason(e.target.value)}
                            placeholder="Explain why the seller needs to update this product..."
                            className="w-full px-3 py-2 rounded-lg border border-red-400/50 bg-slate-800 text-xs"
                          />
                        </div>
                      )}
                    </div>

                    <ProductImageManager
                      images={editImages}
                      onChange={setEditImages}
                      productTitle={editName.trim() || 'Product'}
                      onUploadingChange={setEditUploading}
                      compact
                    />

                    <div className="flex justify-end gap-2 pt-2 border-t border-[#E4E7EC] dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => setEditingProdId(null)}
                        className="py-2 px-4 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-medium cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={editUploading}
                        className="py-2 px-5 rounded-lg bg-[#1746A2] hover:bg-[#133A88] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                      >
                        {editUploading ? 'Uploading...' : 'Save Changes'}
                      </button>
                    </div>
                  </form>
                )}

                {/* Mobile Android Product Cards */}
                <div className="md:hidden space-y-3">
                  {filteredProducts.length === 0 ? (
                    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl p-6 text-center text-xs text-slate-400">
                      No matching products found.
                    </div>
                  ) : (
                    filteredProducts.slice((adminProdPage - 1) * ADMIN_PAGE_SIZE, adminProdPage * ADMIN_PAGE_SIZE).map((p) => {
                      const prodGallery = parseProductGallery(p);
                      const isLive = p.status === 'approved' || p.status === 'published';
                      return (
                        <div key={p.id} className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl p-4 space-y-3">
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
                                <span className="text-xs font-bold text-[#38BDF8] tabular-nums shrink-0">{formatBDT(p.selling_price)}</span>
                              </div>
                              <p className="text-[11px] text-[#667085] dark:text-slate-400 mt-0.5">
                                {p.brand} · {p.category_name} · Stock: {p.stock_qty}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${
                                  p.status === 'published' ? 'bg-emerald-500/20 text-emerald-300' :
                                  p.status === 'approved' ? 'bg-sky-500/20 text-sky-300' :
                                  p.status === 'rejected' ? 'bg-red-500/20 text-red-300' :
                                  p.status === 'archived' ? 'bg-slate-600/40 text-slate-300' :
                                  'bg-amber-500/20 text-amber-300'
                                }`}>
                                  {localizeStatus(p.status, lang)}
                                </span>
                                {Number(p.fb_post_count || 0) > 0 && (
                                  <span className="px-2 py-0.5 rounded-full bg-blue-500/20 text-[10px] font-semibold text-blue-300">
                                    FB: {p.fb_post_count}×
                                  </span>
                                )}
                              </div>
                              {p.status === 'rejected' && p.rejection_reason && (
                                <p className="mt-1.5 text-[11px] text-red-400">Reason: {p.rejection_reason}</p>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/10">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingProdId(p.id);
                                setEditName(p.name);
                                setEditBrand(p.brand);
                                setEditCatId(p.category_id);
                                setEditSubcat(p.subcategory || '');
                                setEditVariants(parseProductVariantsText(p));
                                setEditDesc(p.description || '');
                                setEditRefPrice(String(p.reference_price));
                                setEditPrice(String(p.selling_price));
                                setEditDiscount(String(p.discount_percent || 0));
                                setEditStock(String(p.stock_qty));
                                setEditCondition(p.condition === 'refurbished' ? 'refurbished' : 'new');
                                setEditFreeDelivery(Boolean(p.free_delivery));
                                setEditIsFeatured(Boolean(p.is_featured));
                                setEditIsFlashSale(Boolean(p.is_flash_sale));
                                setEditIsTrending(Boolean(p.is_trending));
                                setEditIsBestSeller(Boolean(p.is_best_seller));
                                setEditImages(prodGallery);
                                setEditStatus(p.status);
                                setEditSeoTitle(p.seo_title || '');
                                setEditSeoDesc(p.seo_description || '');
                                setEditRejectionReason(p.rejection_reason || '');
                              }}
                              className="min-h-[44px] rounded-xl bg-white/10 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>

                            {p.status !== 'published' && p.status !== 'archived' && (
                              <button
                                type="button"
                                disabled={prodActionBusyId === p.id}
                                onClick={() => handleLifecycleAction(p.id, 'publish')}
                                className="min-h-[44px] rounded-xl bg-emerald-600 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Globe className="w-3.5 h-3.5" />
                                <span>Publish Live</span>
                              </button>
                            )}

                            {(p.status === 'pending_review' || p.status === 'pending' || p.status === 'draft') && (
                              <button
                                type="button"
                                disabled={prodActionBusyId === p.id}
                                onClick={() => handleLifecycleAction(p.id, 'approve')}
                                className="min-h-[44px] rounded-xl bg-sky-600 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Approve</span>
                              </button>
                            )}

                            {p.status !== 'rejected' && p.status !== 'archived' && (
                              <button
                                type="button"
                                onClick={() => setRejectProdModal({ id: p.id, name: p.name, reason: p.rejection_reason || '' })}
                                className="min-h-[44px] rounded-xl bg-rose-600/80 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Reject</span>
                              </button>
                            )}

                            {isLive && (
                              <button
                                type="button"
                                onClick={() => {
                                  setFbTargetProductId(p.id);
                                  setTab('facebook_sync');
                                }}
                                className="min-h-[44px] rounded-xl bg-[#1877F2] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Share2 className="w-3.5 h-3.5" />
                                <span>Share on FB</span>
                              </button>
                            )}

                            {p.status === 'archived' ? (
                              <button
                                type="button"
                                disabled={prodActionBusyId === p.id}
                                onClick={() => handleLifecycleAction(p.id, 'restore', { targetStatus: 'published' })}
                                className="min-h-[44px] rounded-xl bg-amber-600 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Restore</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={prodActionBusyId === p.id}
                                onClick={() => handleLifecycleAction(p.id, 'archive')}
                                className="min-h-[44px] rounded-xl bg-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Archive className="w-3.5 h-3.5" />
                                <span>Archive</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                      <tr>
                        <th className="p-3 w-8">
                          <input
                            type="checkbox"
                            aria-label="Select all filtered products"
                            checked={filteredProducts.length > 0 && filteredProducts.every((p) => selectedProdIds.includes(p.id))}
                            onChange={(e) =>
                              setSelectedProdIds(e.target.checked ? filteredProducts.map((p) => p.id) : [])
                            }
                          />
                        </th>
                        <th className="p-3">Product</th>
                        <th className="p-3">Category / Store</th>
                        <th className="p-3 text-right">Ref Price</th>
                        <th className="p-3 text-right">Selling Price</th>
                        <th className="p-3 text-right">Stock</th>
                        <th className="p-3">FB</th>
                        <th className="p-3">Status</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                      {filteredProducts.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="p-8 text-center text-[#667085] dark:text-slate-400">
                            No matching products found.
                          </td>
                        </tr>
                      ) : (
                        filteredProducts.slice((adminProdPage - 1) * ADMIN_PAGE_SIZE, adminProdPage * ADMIN_PAGE_SIZE).map((p) => {
                          const prodGallery = parseProductGallery(p);
                          const isLive = p.status === 'approved' || p.status === 'published';
                          return (
                          <tr key={p.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/50">
                            <td className="p-3">
                              <input
                                type="checkbox"
                                aria-label={`Select ${p.name}`}
                                checked={selectedProdIds.includes(p.id)}
                                onChange={(e) =>
                                  setSelectedProdIds((prev) =>
                                    e.target.checked ? [...prev, p.id] : prev.filter((id) => id !== p.id)
                                  )
                                }
                              />
                            </td>
                            <td className="p-3">
                              <div className="flex items-center gap-2.5 max-w-[260px]">
                                <div className="w-10 h-10 rounded-lg overflow-hidden border border-[#E4E7EC] dark:border-slate-700 shrink-0 bg-[#F8FAFC]">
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
                                  <p className="text-[10px] text-[#475467] dark:text-slate-300 tabular-nums">
                                    {p.brand} · {prodGallery.length} {prodGallery.length === 1 ? 'photo' : 'photos'}
                                  </p>
                                  {p.status === 'rejected' && p.rejection_reason && (
                                    <p className="text-[10px] text-red-400 truncate">Reason: {p.rejection_reason}</p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="p-3 text-[#475467] dark:text-slate-300">
                              <p>{p.category_name}</p>
                              <p className="text-[10px] text-slate-400 truncate max-w-[130px]">{p.store_name}</p>
                            </td>
                            <td className="p-3 text-right tabular-nums text-[#475467] dark:text-slate-300">{formatBDT(p.reference_price)}</td>
                            <td className="p-3 text-right tabular-nums font-bold text-[#1746A2]">{formatBDT(p.selling_price)}</td>
                            <td className="p-3 text-right tabular-nums">{p.stock_qty}</td>
                            <td className="p-3 tabular-nums">
                              {Number(p.fb_post_count || 0) > 0 ? (
                                <span className="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 text-[10px] font-semibold">
                                  {p.fb_post_count}×
                                </span>
                              ) : (
                                <span className="text-slate-500 text-[10px]">—</span>
                              )}
                            </td>
                            <td className="p-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${
                                p.status === 'published' ? 'bg-emerald-500/20 text-emerald-300' :
                                p.status === 'approved' ? 'bg-sky-500/20 text-sky-300' :
                                p.status === 'rejected' ? 'bg-red-500/20 text-red-300' :
                                p.status === 'archived' ? 'bg-slate-600/40 text-slate-300' :
                                'bg-amber-500/20 text-amber-300'
                              }`}>
                                {localizeStatus(p.status, lang)}
                              </span>
                            </td>
                            <td className="p-3 text-right space-x-2 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingProdId(p.id);
                                  setEditName(p.name);
                                  setEditBrand(p.brand);
                                  setEditCatId(p.category_id);
                                  setEditSubcat(p.subcategory || '');
                                  setEditVariants(parseProductVariantsText(p));
                                  setEditDesc(p.description || '');
                                  setEditRefPrice(String(p.reference_price));
                                  setEditPrice(String(p.selling_price));
                                  setEditDiscount(String(p.discount_percent || 0));
                                  setEditStock(String(p.stock_qty));
                                  setEditCondition(p.condition === 'refurbished' ? 'refurbished' : 'new');
                                  setEditFreeDelivery(Boolean(p.free_delivery));
                                  setEditIsFeatured(Boolean(p.is_featured));
                                  setEditIsFlashSale(Boolean(p.is_flash_sale));
                                  setEditIsTrending(Boolean(p.is_trending));
                                  setEditIsBestSeller(Boolean(p.is_best_seller));
                                  setEditImages(prodGallery);
                                  setEditStatus(p.status);
                                  setEditSeoTitle(p.seo_title || '');
                                  setEditSeoDesc(p.seo_description || '');
                                  setEditRejectionReason(p.rejection_reason || '');
                                }}
                                className="text-[#1746A2] font-semibold hover:underline inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" /> Edit
                              </button>
                              {(p.status === 'pending_review' || p.status === 'pending' || p.status === 'draft') && (
                                <button
                                  type="button"
                                  disabled={prodActionBusyId === p.id}
                                  onClick={() => handleLifecycleAction(p.id, 'approve')}
                                  className="text-sky-400 font-semibold hover:underline cursor-pointer"
                                >
                                  Approve
                                </button>
                              )}
                              {p.status !== 'published' && p.status !== 'archived' && (
                                <button
                                  type="button"
                                  disabled={prodActionBusyId === p.id}
                                  onClick={() => handleLifecycleAction(p.id, 'publish')}
                                  className="text-emerald-400 font-semibold hover:underline cursor-pointer"
                                >
                                  Publish
                                </button>
                              )}
                              {p.status !== 'rejected' && p.status !== 'archived' && (
                                <button
                                  type="button"
                                  onClick={() => setRejectProdModal({ id: p.id, name: p.name, reason: p.rejection_reason || '' })}
                                  className="text-rose-400 font-semibold hover:underline cursor-pointer"
                                >
                                  Reject
                                </button>
                              )}
                              {isLive && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFbTargetProductId(p.id);
                                    setTab('facebook_sync');
                                  }}
                                  className="text-blue-400 font-semibold hover:underline cursor-pointer"
                                >
                                  FB Post
                                </button>
                              )}
                              {p.status === 'archived' ? (
                                <button
                                  type="button"
                                  disabled={prodActionBusyId === p.id}
                                  onClick={() => handleLifecycleAction(p.id, 'restore', { targetStatus: 'published' })}
                                  className="text-amber-400 font-semibold hover:underline cursor-pointer"
                                >
                                  Restore
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={prodActionBusyId === p.id}
                                  onClick={() => handleLifecycleAction(p.id, 'archive')}
                                  className="text-slate-400 hover:underline cursor-pointer"
                                >
                                  Archive
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/admin/products/${p.id}`, { method: 'DELETE' });
                                    notify('Product deleted.');
                                    await loadAdmin(true);
                                    onRefreshBootstrap();
                                  } catch (err) {
                                    notify(err instanceof Error ? err.message : 'Unable to delete product.');
                                  }
                                }}
                                className="text-red-600 hover:underline cursor-pointer"
                              >
                                Delete
                              </button>
                            </td>
                          </tr>
                        );
                        })
                      )}
                    </tbody>
                  </table>
                  {filteredProducts.length > ADMIN_PAGE_SIZE && (
                    <div className="px-4 py-3 border-t border-[#E4E7EC] dark:border-slate-700 flex items-center justify-between text-xs text-[#667085] dark:text-slate-400">
                      <span className="tabular-nums">
                        Showing {(adminProdPage - 1) * ADMIN_PAGE_SIZE + 1}–{Math.min(adminProdPage * ADMIN_PAGE_SIZE, filteredProducts.length)} of {filteredProducts.length}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={adminProdPage <= 1}
                          onClick={() => setAdminProdPage((p) => Math.max(1, p - 1))}
                          className="px-3 py-1 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={adminProdPage * ADMIN_PAGE_SIZE >= filteredProducts.length}
                          onClick={() => setAdminProdPage((p) => p + 1)}
                          className="px-3 py-1 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 3. CATEGORIES */}
            {tab === 'categories' && (() => {
              const CAT_ICON_OPTIONS = [
                'Cpu', 'Smartphone', 'Headphones', 'Laptop', 'Mouse', 'Shirt', 'Sparkles', 'Smile', 'Watch',
                'Footprints', 'Briefcase', 'Heart', 'Droplets', 'Wind', 'Activity', 'Home', 'Armchair',
                'Utensils', 'Fan', 'Lamp', 'ShoppingBasket', 'Baby', 'Gamepad2', 'BookOpen', 'Dumbbell',
                'Compass', 'Car', 'Gem', 'PawPrint', 'Joystick', 'Camera', 'Printer', 'Scissors', 'Crown',
                'Moon', 'Package',
              ];
              const handleCategoryImageUpload = async (file: File, target: 'new' | 'edit') => {
                if (!file.type.startsWith('image/')) {
                  notify('Please choose an image file (PNG, JPG, WebP, or AVIF).');
                  return;
                }
                if (file.size > 4 * 1024 * 1024) {
                  notify('Category image must be 4 MB or smaller.');
                  return;
                }
                setCatImgUploading(true);
                try {
                  const dataUrl = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result || ''));
                    reader.onerror = () => reject(new Error('Failed to read image file.'));
                    reader.readAsDataURL(file);
                  });
                  const uploaded = await apiFetch<{ url: string }>('/admin/upload-category-image', {
                    method: 'POST',
                    body: JSON.stringify({ filename: file.name, dataUrl }),
                  });
                  if (target === 'new') setNewCatImageUrl(uploaded.url);
                  else setEditCatImageUrl(uploaded.url);
                  notify('Category image uploaded.');
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Unable to upload category image.');
                } finally {
                  setCatImgUploading(false);
                }
              };
              const savePopularCategorySetting = async (patch: { popular_categories_enabled?: boolean; popular_categories_auto_rank?: boolean }) => {
                setPopularCatsBusy(true);
                try {
                  await apiFetch('/admin/settings', {
                    method: 'PUT',
                    body: JSON.stringify(patch),
                  });
                  notify('Popular Categories setting updated live.');
                  await loadAdmin(true);
                  onRefreshBootstrap();
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Unable to save Popular Categories setting.');
                } finally {
                  setPopularCatsBusy(false);
                }
              };
              const getActiveCount = (c: Category) => Number(c.active_product_count ?? c.product_count ?? 0);
              const visibleCats = data.categories.filter((c) => c.is_visible !== 0);
              const previewRanked = popularCatsEnabled
                ? (popularCatsAutoRank
                    ? [...visibleCats]
                        .filter((c) => getActiveCount(c) > 0)
                        .sort((a, b) =>
                          getActiveCount(b) - getActiveCount(a) ||
                          Number(b.is_featured || 0) - Number(a.is_featured || 0) ||
                          Number(a.sort_order || 0) - Number(b.sort_order || 0) ||
                          String(a.name).localeCompare(String(b.name)) ||
                          a.id - b.id
                        )
                        .slice(0, 10)
                    : (visibleCats.some((c) => c.is_featured === 1) ? visibleCats.filter((c) => c.is_featured === 1) : visibleCats)
                        .slice()
                        .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0) || getActiveCount(b) - getActiveCount(a) || a.id - b.id)
                        .slice(0, 10))
                : [];
              const rankById = new Map<number, number>(previewRanked.map((c, idx) => [c.id, idx + 1]));

              return (
              <div className="space-y-5">
                {/* Popular Categories Live Control Card */}
                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                        Homepage Popular Categories (Top 10 Dynamic Ranking)
                      </h2>
                      <p className="text-[11px] text-[#667085] dark:text-slate-400 mt-0.5">
                        Counts only active, approved &amp; published products from active stores. Updates live on the homepage.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <label className="inline-flex items-center gap-2 font-semibold text-[#101828] dark:text-slate-100 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={popularCatsBusy}
                          checked={popularCatsEnabled}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setPopularCatsEnabled(next);
                            void savePopularCategorySetting({ popular_categories_enabled: next });
                          }}
                          className="accent-[#1746A2]"
                        />
                        <span>Enable Section</span>
                      </label>
                      <label className="inline-flex items-center gap-2 font-semibold text-[#101828] dark:text-slate-100 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={popularCatsBusy || !popularCatsEnabled}
                          checked={popularCatsAutoRank}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setPopularCatsAutoRank(next);
                            void savePopularCategorySetting({ popular_categories_auto_rank: next });
                          }}
                          className="accent-[#1746A2]"
                        />
                        <span>Automatic Ranking by Product Count</span>
                      </label>
                    </div>
                  </div>
                  {popularCatsEnabled && (
                    <div className="border-t border-[#E4E7EC] dark:border-slate-800 pt-3">
                      <p className="text-[11px] font-semibold text-[#475467] dark:text-slate-300 mb-2">
                        Current Homepage Top {previewRanked.length} Preview ({popularCatsAutoRank ? 'Auto-Ranked Descending' : 'Manual Sort Order'})
                      </p>
                      {previewRanked.length === 0 ? (
                        <p className="text-[11px] text-[#667085] dark:text-slate-400">
                          No visible categories have active approved products yet.
                        </p>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                          {previewRanked.map((c, idx) => (
                            <div
                              key={c.id}
                              className="px-2.5 py-2 rounded-xl bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 text-[11px] flex items-center justify-between gap-2"
                            >
                              <span className="truncate font-medium text-[#101828] dark:text-slate-100">
                                {idx + 1}. {c.name}
                              </span>
                              <span className="tabular-nums font-bold text-[#1746A2] dark:text-blue-400 shrink-0">
                                {getActiveCount(c)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiFetch('/admin/categories', {
                        method: 'POST',
                        body: JSON.stringify({
                          name: newCatName,
                          description: newCatDesc,
                          parentId: newCatParentId ? Number(newCatParentId) : null,
                          iconName: newCatIconName || 'Package',
                          imageUrl: newCatImageUrl.trim(),
                        }),
                      });
                      setNewCatName('');
                      setNewCatDesc('');
                      setNewCatParentId('');
                      setNewCatIconName('Package');
                      setNewCatImageUrl('');
                      notify('Category added.');
                      await loadAdmin();
                      onRefreshBootstrap();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Unable to add category.');
                    }
                  }}
                  className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 flex flex-wrap gap-3 items-end"
                >
                  <div>
                    <label className="block text-xs font-medium mb-1">New Category Name</label>
                    <input required value={newCatName} onChange={(e) => setNewCatName(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs w-48" />
                  </div>
                  <div>
                    <label htmlFor="admin-new-cat-parent" className="block text-xs font-medium mb-1">Parent Category</label>
                    <select
                      id="admin-new-cat-parent"
                      value={newCatParentId}
                      onChange={(e) => setNewCatParentId(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs bg-white dark:bg-slate-800 w-40"
                    >
                      <option value="">None (Top Level)</option>
                      {data.categories.map((c) => (
                        <option key={c.id} value={String(c.id)}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="admin-new-cat-icon" className="block text-xs font-medium mb-1">Icon</label>
                    <select
                      id="admin-new-cat-icon"
                      value={newCatIconName}
                      onChange={(e) => setNewCatIconName(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs bg-white dark:bg-slate-800 w-36"
                    >
                      {CAT_ICON_OPTIONS.map((ic) => (
                        <option key={ic} value={ic}>{ic}</option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-[180px] flex-1">
                    <label className="block text-xs font-medium mb-1">Image URL (optional)</label>
                    <div className="flex gap-1.5">
                      <input
                        value={newCatImageUrl}
                        onChange={(e) => setNewCatImageUrl(e.target.value)}
                        placeholder="https://... or upload"
                        className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      />
                      <label className="px-2.5 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 hover:border-[#0755E9] text-[11px] font-semibold cursor-pointer shrink-0 flex items-center">
                        <span>{catImgUploading ? 'Uploading...' : 'Gallery'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          disabled={catImgUploading}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleCategoryImageUpload(f, 'new');
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                    {newCatImageUrl && (
                      <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[#667085]">
                        <img src={newCatImageUrl} alt="New category preview" className="w-8 h-8 rounded-lg object-cover border border-[#E4E7EC]" />
                        <button type="button" onClick={() => setNewCatImageUrl('')} className="text-rose-600 hover:underline cursor-pointer">
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-[180px]">
                    <label className="block text-xs font-medium mb-1">Description</label>
                    <input value={newCatDesc} onChange={(e) => setNewCatDesc(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                  </div>
                  <button type="submit" className="px-4 py-2 rounded-lg bg-[#1746A2] hover:bg-[#0755E9] text-white text-xs font-semibold cursor-pointer">
                    + Add Category
                  </button>
                </form>

                {editingCatId !== null && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await apiFetch(`/admin/categories/${editingCatId}`, {
                          method: 'PUT',
                          body: JSON.stringify({
                            name: editCatName,
                            description: editCatDesc,
                            parentId: editCatParentId ? Number(editCatParentId) : null,
                            sortOrder: Number(editCatSortOrder) || 0,
                            iconName: editCatIconName || 'Package',
                            imageUrl: editCatImageUrl.trim(),
                          }),
                        });
                        setEditingCatId(null);
                        notify('Category updated.');
                        await loadAdmin();
                        onRefreshBootstrap();
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Unable to update category.');
                      }
                    }}
                    className="bg-white dark:bg-slate-900 border border-[#1746A2] rounded-2xl p-4 flex flex-wrap gap-3 items-end"
                  >
                    <div>
                      <label className="block text-xs font-medium mb-1">Edit Name</label>
                      <input required value={editCatName} onChange={(e) => setEditCatName(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs w-44" />
                    </div>
                    <div>
                      <label htmlFor="admin-edit-cat-parent" className="block text-xs font-medium mb-1">Parent Category</label>
                      <select
                        id="admin-edit-cat-parent"
                        value={editCatParentId}
                        onChange={(e) => setEditCatParentId(e.target.value)}
                        className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs bg-white dark:bg-slate-800 w-40"
                      >
                        <option value="">None (Top Level)</option>
                        {(() => {
                          const blockedIds = new Set<number>([editingCatId]);
                          const queue = [editingCatId];
                          while (queue.length > 0) {
                            const cur = queue.pop()!;
                            for (const child of data.categories) {
                              if (child.parent_id === cur && !blockedIds.has(child.id)) {
                                blockedIds.add(child.id);
                                queue.push(child.id);
                              }
                            }
                          }
                          return data.categories
                            .filter((c) => !blockedIds.has(c.id))
                            .map((c) => (
                              <option key={c.id} value={String(c.id)}>{c.name}</option>
                            ));
                        })()}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="admin-edit-cat-icon" className="block text-xs font-medium mb-1">Icon</label>
                      <select
                        id="admin-edit-cat-icon"
                        value={editCatIconName}
                        onChange={(e) => setEditCatIconName(e.target.value)}
                        className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs bg-white dark:bg-slate-800 w-36"
                      >
                        {CAT_ICON_OPTIONS.map((ic) => (
                          <option key={ic} value={ic}>{ic}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Order</label>
                      <input type="number" value={editCatSortOrder} onChange={(e) => setEditCatSortOrder(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs w-20 tabular-nums" />
                    </div>
                    <div className="min-w-[180px] flex-1">
                      <label className="block text-xs font-medium mb-1">Image URL (optional)</label>
                      <div className="flex gap-1.5">
                        <input
                          value={editCatImageUrl}
                          onChange={(e) => setEditCatImageUrl(e.target.value)}
                          placeholder="https://... or upload"
                          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        />
                        <label className="px-2.5 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 hover:border-[#0755E9] text-[11px] font-semibold cursor-pointer shrink-0 flex items-center">
                          <span>{catImgUploading ? 'Uploading...' : 'Gallery'}</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            disabled={catImgUploading}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleCategoryImageUpload(f, 'edit');
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {editCatImageUrl && (
                          <button
                            type="button"
                            onClick={() => setEditCatImageUrl('')}
                            className="px-2 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-[11px] text-rose-600 cursor-pointer shrink-0"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex-1 min-w-[160px]">
                      <label className="block text-xs font-medium mb-1">Description</label>
                      <input value={editCatDesc} onChange={(e) => setEditCatDesc(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                    </div>
                    <div className="flex gap-2">
                      <button type="submit" className="px-4 py-2 rounded-lg bg-[#1746A2] text-white text-xs font-semibold cursor-pointer">
                        Save
                      </button>
                      <button type="button" onClick={() => setEditingCatId(null)} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs cursor-pointer">
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {/* Search & Filter Toolbar */}
                {(() => {
                  const q = catSearchQuery.trim().toLowerCase();
                  const filteredCategories = data.categories.filter((c) => {
                    if (catFilterMode === 'top' && c.parent_id) return false;
                    if (catFilterMode === 'sub' && !c.parent_id) return false;
                    if (catFilterMode === 'active' && c.is_visible === 0) return false;
                    if (catFilterMode === 'hidden' && c.is_visible !== 0) return false;
                    if (!q) return true;
                    const parentName = c.parent_id ? data.categories.find((p) => p.id === c.parent_id)?.name || '' : '';
                    return (
                      c.name.toLowerCase().includes(q) ||
                      c.slug.toLowerCase().includes(q) ||
                      (c.description || '').toLowerCase().includes(q) ||
                      parentName.toLowerCase().includes(q)
                    );
                  });

                  const childCountMap = new Map<number, number>();
                  for (const c of data.categories) {
                    if (c.parent_id) {
                      childCountMap.set(c.parent_id, (childCountMap.get(c.parent_id) || 0) + 1);
                    }
                  }

                  return (
                    <div className="space-y-3">
                      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                        <div className="relative flex-1 min-w-[200px]">
                          <Search className="w-3.5 h-3.5 text-[#98A2B3] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="search"
                            value={catSearchQuery}
                            onChange={(e) => setCatSearchQuery(e.target.value)}
                            placeholder="Search categories by name, slug, or parent..."
                            className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 text-xs focus:outline-none focus:border-[#0755E9]"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {(
                            [
                              { id: 'all', label: `All (${data.categories.length})` },
                              { id: 'top', label: 'Top-Level' },
                              { id: 'sub', label: 'Subcategories' },
                              { id: 'active', label: 'Active' },
                              { id: 'hidden', label: 'Hidden' },
                            ] as const
                          ).map((pill) => (
                            <button
                              key={pill.id}
                              type="button"
                              onClick={() => setCatFilterMode(pill.id)}
                              className={`px-2.5 py-1.5 rounded-lg font-semibold cursor-pointer border transition-colors ${
                                catFilterMode === pill.id
                                  ? 'bg-[#0755E9] text-white border-[#0755E9]'
                                  : 'bg-[#F8FAFC] dark:bg-slate-800 text-[#475467] dark:text-slate-300 border-[#E4E7EC] dark:border-slate-700 hover:border-[#0755E9]'
                              }`}
                            >
                              {pill.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                            <tr>
                              <th className="p-3">Order</th>
                              <th className="p-3">Category</th>
                              <th className="p-3">Top 10</th>
                              <th className="p-3 text-right">Active / Total</th>
                              <th className="p-3">Featured</th>
                              <th className="p-3">Status</th>
                              <th className="p-3 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                            {filteredCategories.length === 0 ? (
                              <tr>
                                <td colSpan={7} className="p-8 text-center text-[#667085] dark:text-slate-400">
                                  No categories match your search or filter.
                                </td>
                              </tr>
                            ) : (
                              filteredCategories.map((c) => {
                                const parentName = c.parent_id ? data.categories.find((p) => p.id === c.parent_id)?.name : null;
                                const subCount = childCountMap.get(c.id) || 0;
                                const activeCnt = getActiveCount(c);
                                const homeRank = rankById.get(c.id);
                                return (
                                  <tr key={c.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                                    <td className="p-3 tabular-nums">{c.sort_order}</td>
                                    <td className="p-3 font-semibold text-[#101828] dark:text-slate-100">
                                      <div className="flex items-center gap-2.5">
                                        {c.image_url ? (
                                          <img
                                            src={c.image_url}
                                            alt={c.name}
                                            className="w-8 h-8 rounded-lg object-cover border border-[#E4E7EC] dark:border-slate-700 shrink-0"
                                          />
                                        ) : (
                                          <span className="w-8 h-8 rounded-lg bg-[#EAF2FF] dark:bg-blue-950/40 text-[#0755E9] flex items-center justify-center shrink-0 text-[10px] font-bold">
                                            {(c.icon_name || 'P').slice(0, 2)}
                                          </span>
                                        )}
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            {parentName && <span className="text-[#98A2B3] font-normal">└</span>}
                                            <span>{c.name}</span>
                                            {parentName && (
                                              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#667085] dark:text-slate-400">
                                                under {parentName}
                                              </span>
                                            )}
                                            {subCount > 0 && (
                                              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#EAF2FF] dark:bg-blue-950/40 text-[#0755E9] dark:text-blue-300 tabular-nums">
                                                {subCount} sub
                                              </span>
                                            )}
                                          </div>
                                          <p className="text-[10px] font-mono font-normal text-[#667085] dark:text-slate-400">
                                            /{c.slug} · {c.icon_name || 'Package'}
                                          </p>
                                        </div>
                                      </div>
                                    </td>
                                    <td className="p-3 tabular-nums text-[11px] font-semibold text-[#1746A2] dark:text-blue-400">
                                      {homeRank ? `#${homeRank}` : '—'}
                                    </td>
                                    <td className="p-3 text-right tabular-nums">
                                      <span className="font-semibold text-[#101828] dark:text-slate-100">{activeCnt}</span>
                                      {activeCnt !== c.product_count && (
                                        <span className="text-[#667085] dark:text-slate-400"> / {c.product_count}</span>
                                      )}
                                    </td>
                                    <td className="p-3">
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          try {
                                            await apiFetch(`/admin/categories/${c.id}`, {
                                              method: 'PUT',
                                              body: JSON.stringify({ isFeatured: c.is_featured === 0 }),
                                            });
                                            await loadAdmin(true);
                                            onRefreshBootstrap();
                                          } catch (err) {
                                            notify(err instanceof Error ? err.message : 'Unable to update featured flag.');
                                          }
                                        }}
                                        className={`text-xs font-semibold cursor-pointer ${c.is_featured ? 'text-[#1746A2] dark:text-blue-400' : 'text-[#667085] dark:text-slate-400'}`}
                                      >
                                        {c.is_featured ? 'Featured' : 'Standard'}
                                      </button>
                                    </td>
                                    <td className="p-3">
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          try {
                                            await apiFetch(`/admin/categories/${c.id}`, {
                                              method: 'PUT',
                                              body: JSON.stringify({ isVisible: c.is_visible === 0 }),
                                            });
                                            notify(c.is_visible === 0 ? `"${c.name}" activated.` : `"${c.name}" hidden.`);
                                            await loadAdmin(true);
                                            onRefreshBootstrap();
                                          } catch (err) {
                                            notify(err instanceof Error ? err.message : 'Unable to update visibility.');
                                          }
                                        }}
                                        className={`text-xs font-semibold cursor-pointer ${c.is_visible ? 'text-emerald-700 dark:text-emerald-400' : 'text-[#667085] dark:text-slate-400'}`}
                                      >
                                        {c.is_visible ? 'Active' : 'Hidden'}
                                      </button>
                                    </td>
                                    <td className="p-3 text-right space-x-2.5 whitespace-nowrap">
                                      {!c.parent_id && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setNewCatParentId(String(c.id));
                                            document.getElementById('admin-new-cat-parent')?.focus();
                                            window.scrollTo({ top: 0, behavior: 'smooth' });
                                            notify(`Adding subcategory under "${c.name}".`);
                                          }}
                                          className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                                        >
                                          + Sub
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingCatId(c.id);
                                          setEditCatName(c.name);
                                          setEditCatDesc(c.description || '');
                                          setEditCatParentId(c.parent_id ? String(c.parent_id) : '');
                                          setEditCatSortOrder(String(c.sort_order ?? 0));
                                          setEditCatIconName(c.icon_name || 'Package');
                                          setEditCatImageUrl(c.image_url || '');
                                          window.scrollTo({ top: 0, behavior: 'smooth' });
                                        }}
                                        className="text-[#1746A2] dark:text-blue-400 font-semibold hover:underline cursor-pointer"
                                      >
                                        Edit
                                      </button>
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          if (Number(c.product_count || 0) > 0) {
                                            const defaultTarget = data.categories.find((x) => x.id !== c.id);
                                            setDeleteCatModal({
                                              category: c,
                                              reassignTo: defaultTarget ? String(defaultTarget.id) : '',
                                              busy: false,
                                            });
                                            return;
                                          }
                                          try {
                                            await apiFetch(`/admin/categories/${c.id}`, { method: 'DELETE' });
                                            notify(`Category "${c.name}" deleted.`);
                                            await loadAdmin();
                                            onRefreshBootstrap();
                                          } catch (err) {
                                            notify(err instanceof Error ? err.message : 'Cannot delete category.');
                                          }
                                        }}
                                        className="text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                                      >
                                        Delete
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()}

                {/* Safe Category Delete / Reassign / Deactivate Modal */}
                {deleteCatModal && (
                  <div
                    role="dialog"
                    aria-modal="true"
                    className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
                    onClick={() => !deleteCatModal.busy && setDeleteCatModal(null)}
                  >
                    <div
                      className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 p-5 space-y-4 shadow-2xl"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div>
                        <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                          Protect Products in &ldquo;{deleteCatModal.category.name}&rdquo;
                        </h3>
                        <p className="text-xs text-[#667085] dark:text-slate-400 mt-1">
                          This category currently has <strong className="text-[#101828] dark:text-white tabular-nums">{deleteCatModal.category.product_count}</strong> assigned products. Choose a safe action instead of deleting products:
                        </p>
                      </div>

                      <div className="space-y-2">
                        <label htmlFor="reassign-cat-select" className="block text-xs font-semibold text-[#101828] dark:text-slate-200">
                          Option 1: Reassign products &amp; delete category
                        </label>
                        <select
                          id="reassign-cat-select"
                          value={deleteCatModal.reassignTo}
                          disabled={deleteCatModal.busy}
                          onChange={(e) => setDeleteCatModal((prev) => (prev ? { ...prev, reassignTo: e.target.value } : null))}
                          className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        >
                          {data.categories
                            .filter((x) => x.id !== deleteCatModal.category.id)
                            .map((x) => (
                              <option key={x.id} value={String(x.id)}>
                                {x.name} ({x.product_count} products)
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={deleteCatModal.busy || !deleteCatModal.reassignTo}
                          onClick={async () => {
                            setDeleteCatModal((prev) => (prev ? { ...prev, busy: true } : null));
                            try {
                              await apiFetch(
                                `/admin/categories/${deleteCatModal.category.id}?reassignTo=${encodeURIComponent(deleteCatModal.reassignTo)}`,
                                { method: 'DELETE' }
                              );
                              notify(`Products reassigned and "${deleteCatModal.category.name}" deleted.`);
                              setDeleteCatModal(null);
                              await loadAdmin();
                              onRefreshBootstrap();
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Unable to reassign category.');
                              setDeleteCatModal((prev) => (prev ? { ...prev, busy: false } : null));
                            }
                          }}
                          className="w-full py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                        >
                          Reassign Products &amp; Delete
                        </button>
                      </div>

                      <div className="pt-3 border-t border-[#E4E7EC] dark:border-slate-800 space-y-2">
                        <p className="text-xs font-semibold text-[#101828] dark:text-slate-200">
                          Option 2: Deactivate (hide from storefront safely)
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={deleteCatModal.busy}
                            onClick={async () => {
                              setDeleteCatModal((prev) => (prev ? { ...prev, busy: true } : null));
                              try {
                                await apiFetch(`/admin/categories/${deleteCatModal.category.id}?deactivate=1`, {
                                  method: 'DELETE',
                                });
                                notify(`"${deleteCatModal.category.name}" hidden safely.`);
                                setDeleteCatModal(null);
                                await loadAdmin();
                                onRefreshBootstrap();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Unable to deactivate category.');
                                setDeleteCatModal((prev) => (prev ? { ...prev, busy: false } : null));
                              }
                            }}
                            className="flex-1 py-2 rounded-xl bg-[#0755E9] hover:bg-[#0645C4] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                          >
                            Deactivate Category
                          </button>
                          <button
                            type="button"
                            disabled={deleteCatModal.busy}
                            onClick={() => setDeleteCatModal(null)}
                            className="px-4 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
              );
            })()}

            {/* 4. SELLERS & RANKINGS / MYSTERY BOX */}
            {tab === 'sellers' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2 p-1.5 rounded-2xl bg-[#0B1739]/80 border border-white/10 w-fit">
                  <button
                    type="button"
                    onClick={() => setSellersSubTab('stores')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                      sellersSubTab === 'stores'
                        ? 'bg-[#0066FF] text-white shadow-[0_6px_18px_rgba(0,102,255,0.4)]'
                        : 'text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <StoreIcon className="w-3.5 h-3.5" />
                    <span>Seller Stores ({data.stores.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSellersSubTab('rewards')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                      sellersSubTab === 'rewards'
                        ? 'bg-[#0066FF] text-white shadow-[0_6px_18px_rgba(0,102,255,0.4)]'
                        : 'text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Gift className="w-3.5 h-3.5" />
                    <span>Rankings &amp; Mystery Box</span>
                  </button>
                </div>

                {sellersSubTab === 'rewards' ? (
                  <Suspense fallback={<div className="p-6 text-xs text-slate-400">Loading Seller Rankings &amp; Mystery Box center...</div>}>
                    <AdminMysteryBoxPanel stores={data.stores} onNotify={notify} />
                  </Suspense>
                ) : (
                  <>
                    {issuedResetCode && (
                      <div className="bg-[#EFF6FF] dark:bg-blue-950/40 border border-[#1746A2]/40 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div>
                          <p className="font-bold text-[#0B1F3A] dark:text-white flex items-center gap-1.5">
                            <KeyRound className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
                            <span>One-Time Password Reset Code Issued for {issuedResetCode.userName}</span>
                          </p>
                          <p className="text-[#667085] dark:text-slate-300 mt-1">
                            Email: <span className="font-medium text-[#101828] dark:text-white">{issuedResetCode.email}</span> · Code:{' '}
                            <span className="font-mono font-bold text-sm text-[#1746A2] dark:text-blue-300 bg-white dark:bg-slate-900 px-2 py-0.5 rounded border border-[#1746A2]/30">
                              {issuedResetCode.code}
                            </span>{' '}
                            · Expires in 15 minutes
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(issuedResetCode.code).catch(() => {});
                              notify('Reset code copied to clipboard.');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer"
                          >
                            Copy Code
                          </button>
                          <button
                            type="button"
                            onClick={() => setIssuedResetCode(null)}
                            className="px-3 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 cursor-pointer"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                          <tr>
                            <th className="p-3.5">Store Name</th>
                            <th className="p-3.5">Owner</th>
                            <th className="p-3.5">Division</th>
                            <th className="p-3.5">Rank</th>
                            <th className="p-3.5 text-right">Products</th>
                            <th className="p-3.5 text-right">Gross Sales</th>
                            <th className="p-3.5">Verified</th>
                            <th className="p-3.5">Status</th>
                            <th className="p-3.5 text-right">Security</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                          {data.stores.map((s) => (
                            <tr key={s.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                              <td className="p-3.5 font-semibold text-[#101828] dark:text-white">{s.name}</td>
                              <td className="p-3.5 text-[#667085] dark:text-slate-400">{s.owner_email}</td>
                              <td className="p-3.5">{s.division}</td>
                              <td className="p-3.5">
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-[#1746A2] dark:text-blue-300 font-semibold text-[11px]">
                                  <Award className="w-3 h-3" />
                                  {s.seller_rank || 'Bronze Seller'}
                                </span>
                              </td>
                              <td className="p-3.5 text-right tabular-nums">{s.product_count}</td>
                              <td className="p-3.5 text-right tabular-nums font-semibold">{formatBDT(s.financials?.grossSales || 0)}</td>
                              <td className="p-3.5">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await apiFetch(`/admin/stores/${s.id}`, { method: 'PATCH', body: JSON.stringify({ verified: s.verified === 0 }) });
                                      notify(s.verified === 0 ? `Store "${s.name}" verified.` : `Verification removed for "${s.name}".`);
                                      await loadAdmin();
                                      onRefreshBootstrap();
                                    } catch (err) {
                                      notify(err instanceof Error ? err.message : 'Unable to update store.');
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 font-semibold text-[#1746A2] dark:text-blue-400 cursor-pointer"
                                >
                                  <BadgeCheck className="w-4 h-4" />
                                  <span>{s.verified ? 'Verified' : 'Verify Store'}</span>
                                </button>
                              </td>
                              <td className="p-3.5">
                                <div className="flex items-center gap-2">
                                  <span className={`font-semibold ${s.status === 'active' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                                    {localizeStatus(s.status || '', lang)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const nextStatus = s.status === 'active' ? 'suspended' : 'active';
                                      try {
                                        await apiFetch(`/admin/stores/${s.id}`, {
                                          method: 'PATCH',
                                          body: JSON.stringify({ status: nextStatus }),
                                        });
                                        notify(`Store "${s.name}" set to ${nextStatus}.`);
                                        await loadAdmin();
                                        onRefreshBootstrap();
                                      } catch (err) {
                                        notify(err instanceof Error ? err.message : 'Unable to update store status.');
                                      }
                                    }}
                                    className="px-2 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 text-[11px] font-semibold hover:border-[#1746A2] cursor-pointer"
                                  >
                                    {s.status === 'active' ? 'Suspend' : 'Activate'}
                                  </button>
                                </div>
                              </td>
                              <td className="p-3.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleIssueResetCode(s.owner_user_id, s.owner_name || s.name, s.owner_email || '')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 text-[11px] font-semibold text-[#1746A2] dark:text-blue-400 hover:border-[#1746A2] cursor-pointer"
                                >
                                  <KeyRound className="w-3 h-3" />
                                  <span>Reset Code</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* 5. CUSTOMERS */}
            {tab === 'customers' && (
              <div className="space-y-4">
                {issuedResetCode && (
                  <div className="bg-[#EFF6FF] dark:bg-blue-950/40 border border-[#1746A2]/40 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-bold text-[#0B1F3A] dark:text-white flex items-center gap-1.5">
                        <KeyRound className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
                        <span>One-Time Password Reset Code Issued for {issuedResetCode.userName}</span>
                      </p>
                      <p className="text-[#667085] dark:text-slate-300 mt-1">
                        Email: <span className="font-medium text-[#101828] dark:text-white">{issuedResetCode.email}</span> · Code:{' '}
                        <span className="font-mono font-bold text-sm text-[#1746A2] dark:text-blue-300 bg-white dark:bg-slate-900 px-2 py-0.5 rounded border border-[#1746A2]/30">
                          {issuedResetCode.code}
                        </span>{' '}
                        · Expires in 15 minutes
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(issuedResetCode.code).catch(() => {});
                          notify('Reset code copied to clipboard.');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer"
                      >
                        Copy Code
                      </button>
                      <button
                        type="button"
                        onClick={() => setIssuedResetCode(null)}
                        className="px-3 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}

                {custLoyaltyModal && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setCustActionBusyId(custLoyaltyModal.id);
                      try {
                        await apiFetch(`/admin/customers/${custLoyaltyModal.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({
                            loyaltyPointsDelta: Number(custLoyaltyModal.delta),
                            loyaltyReason: custLoyaltyModal.reason || 'Admin loyalty adjustment',
                          }),
                        });
                        notify(`Adjusted loyalty points for ${custLoyaltyModal.name}.`);
                        setCustLoyaltyModal(null);
                        await loadAdmin(true);
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Unable to adjust loyalty points.');
                      } finally {
                        setCustActionBusyId(null);
                      }
                    }}
                    className="bg-white dark:bg-slate-900 border border-[#1746A2] rounded-2xl p-4 flex flex-wrap items-end gap-3 text-xs"
                  >
                    <div>
                      <p className="font-bold text-[#0B1F3A] dark:text-white mb-1">Adjust Loyalty Points · {custLoyaltyModal.name}</p>
                      <input
                        type="number"
                        required
                        value={custLoyaltyModal.delta}
                        onChange={(e) => setCustLoyaltyModal({ ...custLoyaltyModal, delta: e.target.value })}
                        placeholder="e.g. 100 or -50"
                        className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 w-36 tabular-nums"
                      />
                    </div>
                    <div className="flex-1 min-w-[200px]">
                      <label className="block font-semibold mb-1">Reason</label>
                      <input
                        value={custLoyaltyModal.reason}
                        onChange={(e) => setCustLoyaltyModal({ ...custLoyaltyModal, reason: e.target.value })}
                        placeholder="e.g. Goodwill credit / order bonus"
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                    <button type="submit" disabled={custActionBusyId === custLoyaltyModal.id} className="px-4 py-2 rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer">
                      Apply Points
                    </button>
                    <button type="button" onClick={() => setCustLoyaltyModal(null)} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 cursor-pointer">
                      Cancel
                    </button>
                  </form>
                )}

                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                      <tr>
                        <th className="p-3.5">Customer Name</th>
                        <th className="p-3.5">Contact</th>
                        <th className="p-3.5">Division</th>
                        <th className="p-3.5 text-right">Orders / Spent</th>
                        <th className="p-3.5 text-right">Loyalty Pts</th>
                        <th className="p-3.5">Status</th>
                        <th className="p-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                      {data.customers.length === 0 ? (
                        <tr><td colSpan={7} className="p-6 text-center text-[#667085] dark:text-slate-400">No registered customers yet.</td></tr>
                      ) : (
                        data.customers.slice((adminCustPage - 1) * ADMIN_PAGE_SIZE, adminCustPage * ADMIN_PAGE_SIZE).map((c) => {
                          const suspended = Boolean(c.is_suspended);
                          return (
                            <tr key={c.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                              <td className="p-3.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <p className="font-semibold text-[#101828] dark:text-white">{c.name}</p>
                                  {c.premium_status === 'active' && (
                                    <span
                                      title={c.premium_plan_name || 'Premium Member'}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-400/30 text-[10px] font-bold"
                                    >
                                      <Crown className="w-2.5 h-2.5" />
                                      PRO
                                    </span>
                                  )}
                                </div>
                                {c.referral_code && (
                                  <p className="text-[10px] font-mono text-[#667085] dark:text-slate-400">Ref: {c.referral_code}</p>
                                )}
                              </td>
                              <td className="p-3.5 text-[#667085] dark:text-slate-400">
                                <p>{c.email}</p>
                                <p className="font-mono text-[11px]">{c.phone || '—'}</p>
                              </td>
                              <td className="p-3.5">{c.division}</td>
                              <td className="p-3.5 text-right tabular-nums">
                                <p className="font-semibold">{formatBDT(c.total_spent)}</p>
                                <p className="text-[11px] text-[#667085] dark:text-slate-400">{c.order_count} orders</p>
                              </td>
                              <td className="p-3.5 text-right tabular-nums font-bold text-[#1746A2] dark:text-blue-400">
                                {Number(c.loyalty_points || 0)}
                              </td>
                              <td className="p-3.5">
                                <span className={`font-semibold ${suspended ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                                  {suspended ? 'Suspended' : 'Active'}
                                </span>
                              </td>
                              <td className="p-3.5 text-right space-x-1.5 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => setCustLoyaltyModal({ id: c.id, name: c.name, delta: '50', reason: '' })}
                                  className="px-2 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 text-[11px] font-semibold text-[#1746A2] dark:text-blue-400 cursor-pointer"
                                >
                                  +Pts
                                </button>
                                <button
                                  type="button"
                                  disabled={custActionBusyId === c.id}
                                  onClick={async () => {
                                    setCustActionBusyId(c.id);
                                    try {
                                      await apiFetch(`/admin/customers/${c.id}`, {
                                        method: 'PATCH',
                                        body: JSON.stringify({ isSuspended: !suspended }),
                                      });
                                      notify(`${c.name} ${suspended ? 'activated' : 'suspended'}.`);
                                      await loadAdmin(true);
                                    } catch (err) {
                                      notify(err instanceof Error ? err.message : 'Unable to update customer.');
                                    } finally {
                                      setCustActionBusyId(null);
                                    }
                                  }}
                                  className={`px-2 py-1 rounded border text-[11px] font-semibold cursor-pointer ${
                                    suspended ? 'border-emerald-300 text-emerald-700' : 'border-rose-200 text-rose-600'
                                  }`}
                                >
                                  {suspended ? 'Activate' : 'Suspend'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleIssueResetCode(c.id, c.name, c.email)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 text-[11px] font-semibold text-[#1746A2] dark:text-blue-400 hover:border-[#1746A2] cursor-pointer"
                                >
                                  <KeyRound className="w-3 h-3" />
                                  <span>Reset</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                  {data.customers.length > ADMIN_PAGE_SIZE && (
                    <div className="px-4 py-3 border-t border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between text-xs text-[#667085] dark:text-slate-400">
                      <span className="tabular-nums">
                        Showing {(adminCustPage - 1) * ADMIN_PAGE_SIZE + 1}–{Math.min(adminCustPage * ADMIN_PAGE_SIZE, data.customers.length)} of {data.customers.length}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={adminCustPage <= 1}
                          onClick={() => setAdminCustPage((p) => Math.max(1, p - 1))}
                          className="px-3 py-1 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={adminCustPage * ADMIN_PAGE_SIZE >= data.customers.length}
                          onClick={() => setAdminCustPage((p) => p + 1)}
                          className="px-3 py-1 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 6. ORDERS & MANUAL COURIER MANAGEMENT */}
            {tab === 'orders' && (() => {
              const q = orderSearch.trim().toLowerCase();
              const filteredOrders = data.orders.filter((o) => {
                const matchStatus = orderStatusFilter === 'all' || o.order_status === orderStatusFilter;
                const matchSearch =
                  !q ||
                  o.order_number.toLowerCase().includes(q) ||
                  o.customer_name.toLowerCase().includes(q) ||
                  (o.phone || '').toLowerCase().includes(q) ||
                  (o.bkash_tx_id || '').toLowerCase().includes(q);
                return matchStatus && matchSearch;
              });
              const pagedOrders = filteredOrders.slice((adminOrderPage - 1) * ADMIN_PAGE_SIZE, adminOrderPage * ADMIN_PAGE_SIZE);

              return (
              <div className="space-y-6">
                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold text-[#0B1F3A] dark:text-white flex items-center gap-2">
                      <Truck className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
                      <span>Orders &amp; Manual Courier Management</span>
                    </p>
                    <p className="text-[#667085] dark:text-slate-400 mt-0.5">
                      Inspect order line items, receipts, payment verification, and assign couriers &amp; tracking IDs manually.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={orderSearch}
                      onChange={(e) => {
                        setOrderSearch(e.target.value);
                        setAdminOrderPage(1);
                      }}
                      placeholder="Search order #, phone, customer, TrxID..."
                      className="px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs w-60"
                    />
                    <select
                      aria-label="Filter orders by status"
                      value={orderStatusFilter}
                      onChange={(e) => {
                        setOrderStatusFilter(e.target.value);
                        setAdminOrderPage(1);
                      }}
                      className="px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                    >
                      <option value="all">All Statuses</option>
                      {['pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'returned'].map((st) => (
                        <option key={st} value={st}>
                          {localizeStatus(st, lang)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => openAdminTab('delivery')}
                      className="px-3.5 py-2 rounded-xl bg-[#1746A2] text-white font-semibold cursor-pointer"
                    >
                      View All Shipments
                    </button>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                      <tr>
                        <th className="p-3.5 w-8">
                          <input
                            type="checkbox"
                            aria-label="Select orders"
                            checked={
                              pagedOrders.length > 0 &&
                              pagedOrders.every((o) => selectedOrderIds.includes(o.id))
                            }
                            onChange={(e) => {
                              const pageIds = pagedOrders.map((o) => o.id);
                              setSelectedOrderIds(e.target.checked ? pageIds : []);
                            }}
                          />
                        </th>
                        <th className="p-3.5">Order #</th>
                        <th className="p-3.5">Customer</th>
                        <th className="p-3.5">Method / Trx Reference</th>
                        <th className="p-3.5">Courier &amp; Tracking</th>
                        <th className="p-3.5 text-right">Total</th>
                        <th className="p-3.5">Payment Status</th>
                        <th className="p-3.5">Order Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                      {pagedOrders.length === 0 ? (
                        <tr><td colSpan={8} className="p-6 text-center text-[#667085] dark:text-slate-400">No orders match the current filter.</td></tr>
                      ) : (
                        pagedOrders.map((o) => {
                          const tEdit = trackingEdits[o.id] || {
                            tracking: o.tracking_number || '',
                            courier: o.courier_name || '',
                            deliveryCharge: String(o.delivery_charge ?? 0),
                            shipmentStatus: o.shipment_status || 'pending',
                          };
                          return (
                            <tr key={o.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40 align-top">
                              <td className="p-3.5">
                                <input
                                  type="checkbox"
                                  aria-label={`Select order ${o.order_number}`}
                                  checked={selectedOrderIds.includes(o.id)}
                                  onChange={(e) =>
                                    setSelectedOrderIds((prev) =>
                                      e.target.checked ? [...prev, o.id] : prev.filter((id) => id !== o.id)
                                    )
                                  }
                                />
                              </td>
                              <td className="p-3.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedOrderForModal(o)}
                                  className="font-mono font-bold text-[#1746A2] dark:text-blue-400 hover:underline cursor-pointer text-left block"
                                >
                                  {o.order_number}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSelectedOrderForModal(o)}
                                  className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-500/15 border border-blue-400/25 text-[#38BDF8] text-[10px] font-semibold cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>Details</span>
                                </button>
                              </td>
                              <td className="p-3.5">
                                <p className="font-semibold text-[#101828] dark:text-white">{o.customer_name}</p>
                                <p className="text-[#667085] dark:text-slate-400">{o.phone} · {o.division}</p>
                              </td>
                              <td className="p-3.5 uppercase">
                                {o.payment_method}
                                {o.bkash_tx_id && <span className="block font-mono text-[11px] text-[#1746A2] dark:text-blue-400">Trx: {o.bkash_tx_id}</span>}
                              </td>
                              <td className="p-3.5">
                                <div className="flex flex-col gap-1.5 min-w-[200px]">
                                  {o.shipment_status && (
                                    <span className="inline-flex w-fit px-2 py-0.5 rounded bg-[#EFF6FF] dark:bg-blue-950/40 text-[#1746A2] dark:text-blue-300 text-[10px] font-semibold uppercase tracking-wide">
                                      {o.shipment_status.replace(/_/g, ' ')}
                                    </span>
                                  )}
                                  <input
                                    value={tEdit.courier}
                                    onChange={(e) =>
                                      setTrackingEdits((prev) => ({ ...prev, [o.id]: { ...tEdit, courier: e.target.value } }))
                                    }
                                    placeholder="Courier company name"
                                    className="px-2 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px]"
                                  />
                                  <input
                                    value={tEdit.tracking}
                                    onChange={(e) =>
                                      setTrackingEdits((prev) => ({ ...prev, [o.id]: { ...tEdit, tracking: e.target.value } }))
                                    }
                                    placeholder="Tracking ID"
                                    className="px-2 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-mono"
                                  />
                                  <div className="flex gap-1">
                                    <input
                                      type="number"
                                      min={0}
                                      value={tEdit.deliveryCharge}
                                      onChange={(e) =>
                                        setTrackingEdits((prev) => ({ ...prev, [o.id]: { ...tEdit, deliveryCharge: e.target.value } }))
                                      }
                                      placeholder="Charge"
                                      title="Delivery charge (BDT)"
                                      className="w-20 px-2 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] tabular-nums"
                                    />
                                    <select
                                      aria-label={`Shipment status for ${o.order_number}`}
                                      value={tEdit.shipmentStatus}
                                      onChange={(e) =>
                                        setTrackingEdits((prev) => ({ ...prev, [o.id]: { ...tEdit, shipmentStatus: e.target.value } }))
                                      }
                                      className="flex-1 px-1.5 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px]"
                                    >
                                      <option value="pending">Pending</option>
                                      <option value="packed">Packed</option>
                                      <option value="picked_up">Picked Up</option>
                                      <option value="in_transit">In Transit</option>
                                      <option value="out_for_delivery">Out for Delivery</option>
                                      <option value="delivered">Delivered</option>
                                      <option value="returned">Returned</option>
                                      <option value="cancelled">Cancelled</option>
                                      <option value="failed">Failed</option>
                                    </select>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        try {
                                          await apiFetch(`/admin/courier/orders/${o.id}`, {
                                            method: 'PUT',
                                            body: JSON.stringify({
                                              courierName: tEdit.courier,
                                              trackingNumber: tEdit.tracking,
                                              deliveryCharge: Number(tEdit.deliveryCharge || 0),
                                              shipmentStatus: tEdit.shipmentStatus,
                                            }),
                                          });
                                          notify(`Courier details saved for ${o.order_number}`);
                                          await loadAdmin(true);
                                        } catch (err) {
                                          notify(err instanceof Error ? err.message : 'Unable to save courier details.');
                                        }
                                      }}
                                      className="px-2 py-1 rounded bg-[#1746A2] text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      Save
                                    </button>
                                  </div>
                                </div>
                              </td>
                              <td className="p-3.5 text-right font-bold tabular-nums">{formatBDT(o.total_amount)}</td>
                              <td className="p-3.5">
                                <select
                                  aria-label={`Payment status for order ${o.order_number}`}
                                  value={o.payment_status}
                                  onChange={async (e) => {
                                    try {
                                      await apiFetch(`/admin/orders/${o.id}`, {
                                        method: 'PATCH',
                                        body: JSON.stringify({ paymentStatus: e.target.value }),
                                      });
                                      notify(`Payment status updated for ${o.order_number}`);
                                      await loadAdmin();
                                    } catch (err) {
                                      notify(err instanceof Error ? err.message : 'Unable to update payment status.');
                                    }
                                  }}
                                  className="px-2 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                                >
                                  <option value="pending">{localizeStatus('pending', lang)}</option>
                                  <option value="under_review">{localizeStatus('under_review', lang)}</option>
                                  <option value="verified">{localizeStatus('verified', lang)}</option>
                                  <option value="rejected">{localizeStatus('rejected', lang)}</option>
                                  <option value="failed">{localizeStatus('failed', lang)}</option>
                                  <option value="refund_pending">{localizeStatus('refund_pending', lang)}</option>
                                  <option value="refunded">{localizeStatus('refunded', lang)}</option>
                                </select>
                              </td>
                              <td className="p-3.5">
                                <select
                                  aria-label={`Order status for order ${o.order_number}`}
                                  value={o.order_status}
                                  onChange={async (e) => {
                                    try {
                                      await apiFetch(`/admin/orders/${o.id}`, {
                                        method: 'PATCH',
                                        body: JSON.stringify({ orderStatus: e.target.value }),
                                      });
                                      notify(`Order status updated for ${o.order_number}`);
                                      await loadAdmin();
                                    } catch (err) {
                                      notify(err instanceof Error ? err.message : 'Unable to update order status.');
                                    }
                                  }}
                                  className="px-2 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                                >
                                  {['pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'returned'].map((st) => (
                                    <option key={st} value={st}>
                                      {localizeStatus(st, lang)}
                                    </option>
                                  ))}
                                </select>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                  {filteredOrders.length > ADMIN_PAGE_SIZE && (
                    <div className="px-4 py-3 border-t border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between text-xs text-[#667085] dark:text-slate-400">
                      <span className="tabular-nums">
                        Showing {(adminOrderPage - 1) * ADMIN_PAGE_SIZE + 1}–{Math.min(adminOrderPage * ADMIN_PAGE_SIZE, filteredOrders.length)} of {filteredOrders.length}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={adminOrderPage <= 1}
                          onClick={() => setAdminOrderPage((p) => Math.max(1, p - 1))}
                          className="px-3 py-1 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={adminOrderPage * ADMIN_PAGE_SIZE >= filteredOrders.length}
                          onClick={() => setAdminOrderPage((p) => p + 1)}
                          className="px-3 py-1 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {data.returnRequests.length > 0 && (
                  <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-3">
                    <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                      {isBn ? 'রিটার্ন অনুরোধসমূহ' : 'Return Requests'}
                    </h3>
                    {data.returnRequests.map((rr) => (
                      <div key={rr.id} className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div>
                          <span className="font-mono font-bold text-[#1746A2] dark:text-blue-400">{rr.order_number}</span> · {rr.customer_name} ·{' '}
                          <span className="text-[#667085] dark:text-slate-400">{rr.reason}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold">{localizeStatus(rr.status || '', lang)}</span>
                          {rr.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/admin/returns/${rr.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'refunded' }) });
                                    notify('Return approved and refunded.');
                                    await loadAdmin();
                                  } catch (err) {
                                    notify(err instanceof Error ? err.message : 'Unable to process refund.');
                                  }
                                }}
                                className="px-2.5 py-1 rounded bg-[#1746A2] text-white font-semibold cursor-pointer"
                              >
                                Approve & Refund
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/admin/returns/${rr.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'rejected' }) });
                                    notify('Return rejected.');
                                    await loadAdmin();
                                  } catch (err) {
                                    notify(err instanceof Error ? err.message : 'Unable to reject return.');
                                  }
                                }}
                                className="px-2.5 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              );
            })()}

            {/* SALES PERFORMANCE CENTER */}
            {tab === 'sales' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 sm:p-5">
                  <div>
                    <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
                      <span>Marketplace Sales Overview</span>
                    </h2>
                    <p className="text-xs text-[#667085] dark:text-slate-400 mt-0.5">
                      Confirmed sales, payment channel mix, commission yield, and recent customer orders.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadReportCsv}
                      className="px-3.5 py-2 rounded-xl bg-[#1746A2] hover:bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export Sales CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openAdminTab('reports')}
                      className="px-3.5 py-2 rounded-xl border border-[#1746A2]/30 text-[#1746A2] dark:text-blue-400 text-xs font-semibold cursor-pointer"
                    >
                      Financial Reports
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  {[
                    { label: 'Confirmed Sales', value: formatBDT(data.kpis.confirmedSales), sub: `${data.kpis.totalOrders} total orders` },
                    { label: 'Gross Order Value', value: formatBDT(data.kpis.totalOrderValue), sub: `${data.kpis.pendingOrders || 0} active pending` },
                    { label: 'bKash / MFS Verified', value: formatBDT(data.kpis.bkashTotal), sub: `${formatBDT(data.kpis.pendingPayments)} pending verification` },
                    { label: 'COD Volume', value: formatBDT(data.kpis.codTotal), sub: 'Cash on Delivery' },
                    { label: 'Platform Commission', value: formatBDT(data.kpis.platformCommission), sub: `Seller net ${formatBDT(data.kpis.sellerEarnings)}` },
                  ].map((item) => (
                    <div key={item.label} className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4">
                      <p className="text-[11px] font-semibold text-[#667085] dark:text-slate-400">{item.label}</p>
                      <p className="font-display font-extrabold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">{item.value}</p>
                      <p className="text-[11px] text-[#667085] dark:text-slate-400 mt-1">{item.sub}</p>
                    </div>
                  ))}
                </div>

                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                  <div className="p-4 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between gap-2">
                    <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">Recent Marketplace Sales</h3>
                    <button
                      type="button"
                      onClick={() => openAdminTab('orders')}
                      className="text-xs font-semibold text-[#1746A2] dark:text-blue-400 cursor-pointer"
                    >
                      Manage All Orders →
                    </button>
                  </div>
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                      <tr>
                        <th className="p-3.5">Order #</th>
                        <th className="p-3.5">Customer</th>
                        <th className="p-3.5">Method</th>
                        <th className="p-3.5">Payment</th>
                        <th className="p-3.5">Status</th>
                        <th className="p-3.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                      {data.orders.slice(0, 15).map((o) => (
                        <tr key={o.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                          <td className="p-3.5">
                            <button
                              type="button"
                              onClick={() => setSelectedOrderForModal(o)}
                              className="font-mono font-bold text-[#1746A2] dark:text-blue-400 hover:underline cursor-pointer"
                            >
                              {o.order_number}
                            </button>
                          </td>
                          <td className="p-3.5 font-semibold text-[#101828] dark:text-white">{o.customer_name}</td>
                          <td className="p-3.5 uppercase">{o.payment_method}</td>
                          <td className="p-3.5 capitalize">{localizeStatus(o.payment_status, lang)}</td>
                          <td className="p-3.5 capitalize">{localizeStatus(o.order_status, lang)}</td>
                          <td className="p-3.5 text-right font-bold tabular-nums">{formatBDT(o.total_amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* UNIFIED REVENUE, COMMISSION, PAYOUTS & FRAUD HUB */}
            {(tab === 'commissions' || tab === 'payouts' || tab === 'fraud') && (
              <div className="flex flex-wrap items-center gap-2 p-1.5 rounded-2xl bg-[#0B1739]/80 border border-white/10 w-fit">
                {[
                  { id: 'commissions' as const, label: 'Commission Control & Ledger', active: tab === 'commissions' && revenueSubTab === 'commissions' },
                  { id: 'payouts' as const, label: `Seller Payouts (${data.payouts.filter((p) => p.status === 'pending').length})`, active: tab === 'payouts' || (tab === 'commissions' && revenueSubTab === 'payouts') },
                  { id: 'payments' as const, label: 'Manual Payments & COD', active: tab === 'commissions' && revenueSubTab === 'payments' },
                  { id: 'fraud' as const, label: `Fraud Monitor (${(data.fraudAlerts || []).filter((f) => f.status === 'open').length})`, active: tab === 'fraud' || (tab === 'commissions' && revenueSubTab === 'fraud') },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setTab('commissions');
                      setRevenueSubTab(sub.id);
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-all ${
                      sub.active
                        ? 'bg-[#0066FF] text-white shadow-[0_6px_18px_rgba(0,102,255,0.4)]'
                        : 'text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
            )}

            {/* PAYMENT SYSTEM HUB SWITCHER (PREMIUM MEMBERSHIP + ORDER PAYMENTS) */}
            {tab === 'payments' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 p-1.5 rounded-2xl bg-[#0B1739]/80 border border-white/10 w-fit">
                    <button
                      type="button"
                      onClick={() => setPaymentHubMode('premium')}
                      className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                        paymentHubMode === 'premium'
                          ? 'bg-[#0066FF] text-white shadow-[0_6px_18px_rgba(0,102,255,0.4)]'
                          : 'text-slate-300 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <Crown className="w-3.5 h-3.5" />
                      <span>Premium Membership Payments ({premiumPendingCount} pending)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentHubMode('orders');
                        loadPaymentCenter(false);
                      }}
                      className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                        paymentHubMode === 'orders'
                          ? 'bg-[#0066FF] text-white shadow-[0_6px_18px_rgba(0,102,255,0.4)]'
                          : 'text-slate-300 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>Order Manual Payments &amp; COD</span>
                    </button>
                  </div>
                </div>

                {paymentHubMode === 'premium' && (
                  <Suspense fallback={<div className="p-6 text-xs text-slate-400">Loading Premium Membership Payments...</div>}>
                    <AdminPremiumPaymentsPanel
                      onNotify={notify}
                      onReloadAdmin={() => loadAdmin(true)}
                    />
                  </Suspense>
                )}
              </div>
            )}

            {/* 7. PAYMENT VERIFICATION & RECONCILIATION CENTER */}
            {((tab === 'payments' && paymentHubMode === 'orders') || (tab === 'commissions' && revenueSubTab === 'payments')) && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 sm:p-5">
                  <div>
                    <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
                      <CreditCard className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
                      <span>Payment Verification &amp; COD Reconciliation Center</span>
                    </h2>
                    <p className="text-xs text-[#667085] dark:text-slate-400 mt-0.5">
                      Inspect manual bKash, Nagad, Rocket &amp; Bank Transfer submissions, verify amounts and receipts, reconcile COD cash collections, and audit every payment action.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => loadPaymentCenter(false)}
                      disabled={payCenterLoading}
                      className="px-3.5 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${payCenterLoading ? 'animate-spin' : ''}`} />
                      <span>Refresh</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportPaymentsCsv}
                      className="px-3.5 py-2 rounded-xl bg-[#1746A2] hover:bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export Submissions CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('settings')}
                      className="px-3.5 py-2 rounded-xl border border-[#1746A2]/30 text-[#1746A2] dark:text-blue-400 text-xs font-semibold cursor-pointer"
                    >
                      Configure Accounts
                    </button>
                  </div>
                </div>

                {/* Summary KPI Strip */}
                {payCenterData && (
                  <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4">
                      <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">Pending / Review</p>
                      <p className="font-display font-extrabold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">
                        {payCenterData.summary.pendingSubmissions + (payCenterData.summary.underReviewSubmissions || 0)}
                      </p>
                      <p className="text-[11px] text-[#667085] dark:text-slate-400 tabular-nums">
                        {formatBDT(payCenterData.summary.pendingAmount)} ({payCenterData.summary.underReviewSubmissions || 0} reviewing)
                      </p>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4">
                      <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">Verified Manual</p>
                      <p className="font-display font-extrabold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">
                        {payCenterData.summary.verifiedSubmissions}
                      </p>
                      <p className="text-[11px] text-[#667085] dark:text-slate-400 tabular-nums">{formatBDT(payCenterData.summary.verifiedAmount)}</p>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4">
                      <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-400">Rejected / Refund Queue</p>
                      <p className="font-display font-extrabold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">
                        {payCenterData.summary.rejectedSubmissions} / {(payCenterData.summary.refundPendingSubmissions || 0) + payCenterData.summary.refundedSubmissions}
                      </p>
                      <p className="text-[11px] text-[#667085] dark:text-slate-400">
                        {payCenterData.summary.refundPendingSubmissions || 0} refund pending · {payCenterData.summary.refundedSubmissions} refunded
                      </p>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4">
                      <p className="text-[11px] font-semibold text-[#667085] dark:text-slate-400">COD Pending</p>
                      <p className="font-display font-extrabold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">
                        {payCenterData.summary.codPendingCount}
                      </p>
                      <p className="text-[11px] text-[#667085] dark:text-slate-400 tabular-nums">{formatBDT(payCenterData.summary.codPendingAmount)}</p>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4">
                      <p className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">COD Collected</p>
                      <p className="font-display font-extrabold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">
                        {payCenterData.summary.codCollectedCount}
                      </p>
                      <p className="text-[11px] text-[#667085] dark:text-slate-400 tabular-nums">{formatBDT(payCenterData.summary.codCollectedAmount)}</p>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4">
                      <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">COD Reconciled</p>
                      <p className="font-display font-extrabold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">
                        {payCenterData.summary.codReconciledCount}
                      </p>
                      <p className="text-[11px] text-[#667085] dark:text-slate-400 tabular-nums">{formatBDT(payCenterData.summary.codReconciledAmount)}</p>
                    </div>
                  </div>
                )}

                {/* Sub-tabs */}
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: 'submissions' as const, label: `Manual Submissions (${payCenterData?.submissions.length || 0})` },
                    { id: 'cod' as const, label: `COD Reconciliation (${payCenterData?.codOrders.length || 0})` },
                    { id: 'audit' as const, label: `Audit Trail (${payCenterData?.auditLogs.length || 0})` },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setPaySubTab(st.id)}
                      className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                        paySubTab === st.id
                          ? 'bg-[#0B1F3A] text-white'
                          : 'bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 text-[#475467] dark:text-slate-300'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                {/* SUB-TAB 1: MANUAL SUBMISSIONS */}
                {paySubTab === 'submissions' && (
                  <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-hidden">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        loadPaymentCenter(false);
                      }}
                      className="p-4 border-b border-[#E4E7EC] dark:border-slate-800 flex flex-wrap items-center gap-3 text-xs"
                    >
                      <select
                        aria-label="Filter submissions by status"
                        value={payStatusFilter}
                        onChange={(e) => setPayStatusFilter(e.target.value as typeof payStatusFilter)}
                        className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                      >
                        <option value="all">All Statuses</option>
                        <option value="pending">Pending Verification</option>
                        <option value="under_review">Under Review</option>
                        <option value="verified">Verified</option>
                        <option value="rejected">Rejected</option>
                        <option value="refund_pending">Refund Pending</option>
                        <option value="refunded">Refunded</option>
                      </select>
                      <select
                        aria-label="Filter submissions by method"
                        value={payMethodFilter}
                        onChange={(e) => setPayMethodFilter(e.target.value as typeof payMethodFilter)}
                        className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                      >
                        <option value="all">All Manual Methods</option>
                        <option value="bkash">bKash Personal</option>
                        <option value="nagad">Nagad Personal</option>
                        <option value="rocket">Rocket Personal</option>
                        <option value="bank">Bank Transfer</option>
                      </select>
                      <input
                        type="date"
                        aria-label="Filter from date"
                        value={payDateFrom}
                        onChange={(e) => setPayDateFrom(e.target.value)}
                        className="px-2.5 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                      <input
                        type="date"
                        aria-label="Filter to date"
                        value={payDateTo}
                        onChange={(e) => setPayDateTo(e.target.value)}
                        className="px-2.5 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                      <input
                        value={paySearch}
                        onChange={(e) => setPaySearch(e.target.value)}
                        placeholder="Search Order #, TrxID, Sender, or Phone..."
                        className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                      {(payDateFrom || payDateTo || paySearch || payStatusFilter !== 'all' || payMethodFilter !== 'all') && (
                        <button
                          type="button"
                          onClick={() => {
                            setPayStatusFilter('all');
                            setPayMethodFilter('all');
                            setPayDateFrom('');
                            setPayDateTo('');
                            setPaySearch('');
                          }}
                          className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 font-semibold cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer"
                      >
                        Search
                      </button>
                    </form>

                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                          <tr>
                            <th className="p-3.5">Order / Customer</th>
                            <th className="p-3.5">Method</th>
                            <th className="p-3.5">TrxID &amp; Sender</th>
                            <th className="p-3.5 text-right">Amount</th>
                            <th className="p-3.5">Receipt</th>
                            <th className="p-3.5">Status</th>
                            <th className="p-3.5 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                          {payCenterLoading && !payCenterData ? (
                            <tr>
                              <td colSpan={7} className="p-8 text-center text-[#667085] dark:text-slate-400">
                                Loading payment submissions...
                              </td>
                            </tr>
                          ) : !payCenterData || payCenterData.submissions.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="p-8 text-center text-[#667085] dark:text-slate-400">
                                No manual payment submissions match these filters.
                              </td>
                            </tr>
                          ) : (
                            payCenterData.submissions.map((sub) => {
                              let snapshotInfo: {
                                displayName?: string;
                                accountType?: string;
                                merchantAccount?: string;
                                bankDetails?: string;
                              } | null = null;
                              if (sub.payment_account_snapshot) {
                                try {
                                  snapshotInfo = JSON.parse(sub.payment_account_snapshot);
                                } catch {
                                  snapshotInfo = null;
                                }
                              }
                              const statusBadgeCls =
                                sub.status === 'verified'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                                  : sub.status === 'under_review'
                                    ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800'
                                    : sub.status === 'rejected'
                                      ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                                      : sub.status === 'refund_pending'
                                        ? 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800'
                                        : sub.status === 'refunded'
                                          ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800'
                                          : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800';
                              return (
                                <tr key={sub.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40 align-top">
                                  <td className="p-3.5">
                                    <p className="font-mono font-bold text-[#1746A2] dark:text-blue-400">{sub.order_number}</p>
                                    <p className="font-semibold text-[#101828] dark:text-white mt-0.5">{sub.customer_name || 'Customer'}</p>
                                    <p className="text-[11px] text-[#667085] dark:text-slate-400">{sub.customer_phone}</p>
                                    <p className="text-[10px] text-[#667085] dark:text-slate-500 mt-0.5">{sub.created_at}</p>
                                  </td>
                                  <td className="p-3.5">
                                    <span className="inline-flex px-2 py-0.5 rounded bg-[#EFF6FF] dark:bg-blue-950/50 text-[#1746A2] dark:text-blue-300 font-bold uppercase text-[11px]">
                                      {sub.payment_method}
                                    </span>
                                    {sub.sender_bank_name && (
                                      <p className="text-[11px] text-[#475467] dark:text-slate-300 mt-1">{sub.sender_bank_name}</p>
                                    )}
                                    {snapshotInfo && (snapshotInfo.merchantAccount || snapshotInfo.bankDetails) && (
                                      <p
                                        className="text-[10px] text-[#667085] dark:text-slate-400 mt-1 font-mono max-w-[190px] truncate"
                                        title={`Snapshot at checkout: ${snapshotInfo.displayName || sub.payment_method} · ${snapshotInfo.merchantAccount || ''} ${snapshotInfo.bankDetails || ''}`.trim()}
                                      >
                                        To: {snapshotInfo.merchantAccount || snapshotInfo.bankDetails}
                                      </p>
                                    )}
                                  </td>
                                  <td className="p-3.5">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-mono font-bold text-[#0B1F3A] dark:text-white">{sub.trx_id || '—'}</span>
                                      {sub.trx_id && (
                                        <button
                                          type="button"
                                          title="Copy TrxID"
                                          onClick={() => {
                                            navigator.clipboard?.writeText(sub.trx_id);
                                            notify(`Copied TrxID ${sub.trx_id}`);
                                          }}
                                          className="text-[#667085] hover:text-[#1746A2] cursor-pointer"
                                        >
                                          <Copy className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                    {sub.sender_number && (
                                      <p className="text-[11px] text-[#475467] dark:text-slate-300 font-mono mt-0.5">
                                        From: {sub.sender_number}
                                      </p>
                                    )}
                                    {(sub.duplicate_count || 0) > 1 && (
                                      <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[10px] font-bold">
                                        <ShieldAlert className="w-3 h-3" />
                                        Duplicate TrxID ({sub.duplicate_count}×)
                                      </span>
                                    )}
                                    {sub.note && (
                                      <p className="text-[11px] text-[#667085] dark:text-slate-400 mt-1 max-w-[220px] truncate" title={sub.note}>
                                        Note: {sub.note}
                                      </p>
                                    )}
                                  </td>
                                  <td className="p-3.5 text-right tabular-nums">
                                    <p className="font-bold text-[#0B1F3A] dark:text-white">{formatBDT(sub.expected_amount)}</p>
                                    <p className="text-[11px] text-[#667085] dark:text-slate-400">
                                      Sent: {formatBDT(sub.submitted_amount || sub.expected_amount)}
                                    </p>
                                    {sub.status === 'verified' && (
                                      <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                                        Recd: {formatBDT(sub.received_amount)}
                                      </p>
                                    )}
                                  </td>
                                  <td className="p-3.5">
                                    {sub.receipt_url ? (
                                      <button
                                        type="button"
                                        onClick={() => openReceiptPreview(`Receipt · ${sub.order_number} (${sub.trx_id})`, sub.receipt_url)}
                                        className="px-2.5 py-1.5 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/40 text-[#1746A2] dark:text-blue-300 font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <Eye className="w-3.5 h-3.5" /> View
                                      </button>
                                    ) : (
                                      <span className="text-[11px] text-[#667085] dark:text-slate-500">TrxID only</span>
                                    )}
                                  </td>
                                  <td className="p-3.5">
                                    <span className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold capitalize ${statusBadgeCls}`}>
                                      {localizeStatus(sub.status, lang)}
                                    </span>
                                    {sub.rejection_reason && (
                                      <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 max-w-[180px]">{sub.rejection_reason}</p>
                                    )}
                                    {sub.verified_by && (
                                      <p className="text-[10px] text-[#667085] dark:text-slate-400 mt-0.5">By {sub.verified_by}</p>
                                    )}
                                  </td>
                                  <td className="p-3.5 text-right">
                                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                                      {sub.status === 'pending' && (
                                        <button
                                          type="button"
                                          disabled={payActionBusy}
                                          onClick={async () => {
                                            setPayActionBusy(true);
                                            try {
                                              await apiFetch(`/admin/payments/${sub.id}/review`, { method: 'POST', body: JSON.stringify({}) });
                                              notify(`${sub.order_number} marked Under Review.`);
                                              await Promise.all([loadPaymentCenter(true), loadAdmin(true)]);
                                            } catch (err) {
                                              notify(err instanceof Error ? err.message : 'Unable to mark under review.');
                                            } finally {
                                              setPayActionBusy(false);
                                            }
                                          }}
                                          className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                        >
                                          Review
                                        </button>
                                      )}
                                      {(sub.status === 'pending' || sub.status === 'under_review') && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setVerifyModal({
                                                sub,
                                                receivedAmount: String(sub.expected_amount),
                                                allowMismatch: false,
                                                note: '',
                                              })
                                            }
                                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                          >
                                            <CheckCircle2 className="w-3.5 h-3.5" /> Verify
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setRejectModal({ sub, reason: '' })}
                                            className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                          >
                                            <XCircle className="w-3.5 h-3.5" /> Reject
                                          </button>
                                        </>
                                      )}
                                      {(sub.status === 'verified' || sub.status === 'pending' || sub.status === 'under_review') && (
                                        <button
                                          type="button"
                                          onClick={() => setRefundModal({ sub, reason: '', mode: 'refund_pending' })}
                                          className="px-2.5 py-1.5 rounded-lg border border-orange-300 dark:border-orange-700 text-orange-700 dark:text-orange-300 hover:bg-orange-50 dark:hover:bg-orange-950/30 text-[11px] font-semibold cursor-pointer"
                                        >
                                          Refund Pending
                                        </button>
                                      )}
                                      {(sub.status === 'verified' || sub.status === 'pending' || sub.status === 'under_review' || sub.status === 'refund_pending') && (
                                        <button
                                          type="button"
                                          onClick={() => setRefundModal({ sub, reason: sub.note || '', mode: 'refunded' })}
                                          className="px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 hover:bg-[#F8FAFC] dark:hover:bg-slate-800 text-[11px] font-semibold cursor-pointer"
                                        >
                                          Refund
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* SUB-TAB 2: COD RECONCILIATION */}
                {paySubTab === 'cod' && (
                  <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                        <tr>
                          <th className="p-3.5">Order #</th>
                          <th className="p-3.5">Customer &amp; Area</th>
                          <th className="p-3.5 text-right">Expected COD</th>
                          <th className="p-3.5 text-right">Collected</th>
                          <th className="p-3.5">COD Lifecycle</th>
                          <th className="p-3.5">Order Status</th>
                          <th className="p-3.5 text-right">Reconcile</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                        {!payCenterData || payCenterData.codOrders.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="p-8 text-center text-[#667085] dark:text-slate-400">
                              No Cash on Delivery orders found.
                            </td>
                          </tr>
                        ) : (
                          payCenterData.codOrders.map((ord) => {
                            const codSt = ord.cod_status || 'pending';
                            const isLocked = ord.order_status === 'cancelled' || ord.order_status === 'returned' || ord.payment_status === 'refunded';
                            return (
                              <tr key={ord.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                                <td className="p-3.5">
                                  <p className="font-mono font-bold text-[#1746A2] dark:text-blue-400">{ord.order_number}</p>
                                  <p className="text-[10px] text-[#667085] dark:text-slate-400">{ord.created_at}</p>
                                </td>
                                <td className="p-3.5">
                                  <p className="font-semibold text-[#101828] dark:text-white">{ord.customer_name}</p>
                                  <p className="text-[11px] text-[#667085] dark:text-slate-400">
                                    {ord.phone} · {ord.division}{ord.district ? `, ${ord.district}` : ''}
                                  </p>
                                </td>
                                <td className="p-3.5 text-right font-bold tabular-nums">{formatBDT(ord.total_amount)}</td>
                                <td className="p-3.5 text-right tabular-nums">
                                  <p className="font-bold text-emerald-700 dark:text-emerald-400">
                                    {ord.cod_collected_amount ? formatBDT(ord.cod_collected_amount) : '—'}
                                  </p>
                                  {ord.cod_collected_by && (
                                    <p className="text-[10px] text-[#667085] dark:text-slate-400">By {ord.cod_collected_by}</p>
                                  )}
                                </td>
                                <td className="p-3.5">
                                  <span
                                    className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold capitalize ${
                                      codSt === 'reconciled'
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                                        : codSt === 'collected'
                                          ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800'
                                          : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                                    }`}
                                  >
                                    {localizeStatus(codSt, lang)}
                                  </span>
                                  {ord.cod_note && <p className="text-[10px] text-[#667085] mt-0.5">{ord.cod_note}</p>}
                                </td>
                                <td className="p-3.5 capitalize">{localizeStatus(ord.order_status, lang)}</td>
                                <td className="p-3.5 text-right">
                                  {!isLocked && codSt !== 'reconciled' && (
                                    <div className="inline-flex gap-1.5">
                                      {codSt === 'pending' && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setCodModal({
                                              order: ord,
                                              codStatus: 'collected',
                                              collectedAmount: String(ord.total_amount),
                                              allowMismatch: false,
                                              codNote: '',
                                            })
                                          }
                                          className="px-2.5 py-1.5 rounded-lg bg-[#1746A2] text-white text-[11px] font-semibold cursor-pointer"
                                        >
                                          Mark Collected
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setCodModal({
                                            order: ord,
                                            codStatus: 'reconciled',
                                            collectedAmount: String(ord.cod_collected_amount || ord.total_amount),
                                            allowMismatch: false,
                                            codNote: ord.cod_note || '',
                                          })
                                        }
                                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer"
                                      >
                                        Reconcile Cash
                                      </button>
                                    </div>
                                  )}
                                  {codSt === 'reconciled' && (
                                    <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">Settled</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                )}



                {/* SUB-TAB 4: PAYMENT AUDIT TRAIL */}
                {paySubTab === 'audit' && (
                  <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                        <tr>
                          <th className="p-3.5">Time</th>
                          <th className="p-3.5">Order #</th>
                          <th className="p-3.5">Actor</th>
                          <th className="p-3.5">Action</th>
                          <th className="p-3.5">Transition</th>
                          <th className="p-3.5 text-right">Amount</th>
                          <th className="p-3.5">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                        {!payCenterData || payCenterData.auditLogs.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="p-8 text-center text-[#667085] dark:text-slate-400">
                              No payment audit log entries recorded yet.
                            </td>
                          </tr>
                        ) : (
                          payCenterData.auditLogs.map((log) => (
                            <tr key={log.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                              <td className="p-3.5 text-[#667085] dark:text-slate-400 tabular-nums whitespace-nowrap">{log.created_at}</td>
                              <td className="p-3.5 font-mono font-bold text-[#1746A2] dark:text-blue-400">{log.order_number}</td>
                              <td className="p-3.5">
                                <span className="font-semibold">{log.actor_name}</span>{' '}
                                <span className="text-[10px] uppercase text-[#667085]">({log.actor_role})</span>
                              </td>
                              <td className="p-3.5 font-mono font-semibold text-[#0B1F3A] dark:text-slate-200">{log.action}</td>
                              <td className="p-3.5 text-[11px]">
                                {log.previous_status || '—'} → <span className="font-semibold">{log.new_status || '—'}</span>
                              </td>
                              <td className="p-3.5 text-right font-bold tabular-nums">{log.amount ? formatBDT(log.amount) : '—'}</td>
                              <td className="p-3.5 text-[#475467] dark:text-slate-300 max-w-[320px]">{log.details}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* 7B. FRAUD MONITORING */}
            {(tab === 'fraud' || (tab === 'commissions' && revenueSubTab === 'fraud')) && (
              <div className="space-y-5">
                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-rose-600" />
                      <span>Marketplace Fraud Monitoring &amp; Risk Controls</span>
                    </h2>
                    <p className="text-xs text-[#667085] dark:text-slate-400 mt-0.5">
                      Automated order velocity, high-value COD, duplicate TrxID, and suspicious customer signals.
                    </p>
                  </div>
                  <div className="flex gap-3 text-xs tabular-nums">
                    <div className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 font-bold text-rose-700 dark:text-rose-300">
                      Open Alerts: {(data.fraudAlerts || []).filter((f) => f.status === 'open').length}
                    </div>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                      <tr>
                        <th className="p-3.5">Severity &amp; Score</th>
                        <th className="p-3.5">Order / Customer</th>
                        <th className="p-3.5">Risk Reason</th>
                        <th className="p-3.5">Status</th>
                        <th className="p-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                      {(!data.fraudAlerts || data.fraudAlerts.length === 0) ? (
                        <tr>
                          <td colSpan={5} className="p-8 text-center text-[#667085] dark:text-slate-400">
                            No fraud alerts flagged across marketplace orders.
                          </td>
                        </tr>
                      ) : (
                        data.fraudAlerts.map((fa) => (
                          <tr key={fa.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                            <td className="p-3.5">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded font-bold uppercase text-[10px] ${
                                  fa.severity === 'critical' || fa.severity === 'high'
                                    ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                    : 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                }`}
                              >
                                {fa.severity}
                              </span>
                              <p className="font-mono font-bold mt-1 tabular-nums">Score: {fa.risk_score}</p>
                            </td>
                            <td className="p-3.5">
                              <p className="font-mono font-bold text-[#1746A2] dark:text-blue-400">{fa.order_number || `User #${fa.user_id}`}</p>
                              <p className="text-[#475467] dark:text-slate-300">{fa.customer_name || 'Guest'}</p>
                              {fa.total_amount ? <p className="tabular-nums text-[11px]">{formatBDT(fa.total_amount)}</p> : null}
                            </td>
                            <td className="p-3.5 max-w-xs">{fa.reason}</td>
                            <td className="p-3.5">
                              <span className="capitalize font-semibold">{localizeStatus(fa.status, lang)}</span>
                              {fa.resolved_by && <p className="text-[10px] text-[#667085]">By {fa.resolved_by}</p>}
                            </td>
                            <td className="p-3.5 text-right space-x-1.5 whitespace-nowrap">
                              {fa.status === 'open' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={fraudBusyId === fa.id}
                                    onClick={async () => {
                                      setFraudBusyId(fa.id);
                                      try {
                                        await apiFetch(`/admin/fraud/${fa.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'resolve' }) });
                                        notify('Fraud alert resolved.');
                                        await loadAdmin(true);
                                      } catch (err) {
                                        notify(err instanceof Error ? err.message : 'Unable to resolve alert.');
                                      } finally {
                                        setFraudBusyId(null);
                                      }
                                    }}
                                    className="px-2 py-1 rounded bg-emerald-600 text-white font-semibold cursor-pointer"
                                  >
                                    Resolve
                                  </button>
                                  {fa.order_id && (
                                    <button
                                      type="button"
                                      disabled={fraudBusyId === fa.id}
                                      onClick={async () => {
                                        setFraudBusyId(fa.id);
                                        try {
                                          await apiFetch(`/admin/fraud/${fa.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'block_order' }) });
                                          notify('Order cancelled and fraud alert blocked.');
                                          await loadAdmin(true);
                                        } catch (err) {
                                          notify(err instanceof Error ? err.message : 'Unable to block order.');
                                        } finally {
                                          setFraudBusyId(null);
                                        }
                                      }}
                                      className="px-2 py-1 rounded bg-rose-600 text-white font-semibold cursor-pointer"
                                    >
                                      Block Order
                                    </button>
                                  )}
                                  {fa.user_id && (
                                    <button
                                      type="button"
                                      disabled={fraudBusyId === fa.id}
                                      onClick={async () => {
                                        setFraudBusyId(fa.id);
                                        try {
                                          await apiFetch(`/admin/fraud/${fa.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'suspend_customer' }) });
                                          notify('Customer suspended and alert blocked.');
                                          await loadAdmin(true);
                                        } catch (err) {
                                          notify(err instanceof Error ? err.message : 'Unable to suspend customer.');
                                        } finally {
                                          setFraudBusyId(null);
                                        }
                                      }}
                                      className="px-2 py-1 rounded border border-rose-300 text-rose-700 font-semibold cursor-pointer"
                                    >
                                      Suspend User
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={fraudBusyId === fa.id}
                                    onClick={async () => {
                                      setFraudBusyId(fa.id);
                                      try {
                                        await apiFetch(`/admin/fraud/${fa.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'dismiss' }) });
                                        notify('Fraud alert dismissed.');
                                        await loadAdmin(true);
                                      } catch (err) {
                                        notify(err instanceof Error ? err.message : 'Unable to dismiss alert.');
                                      } finally {
                                        setFraudBusyId(null);
                                      }
                                    }}
                                    className="px-2 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 font-semibold cursor-pointer"
                                  >
                                    Dismiss
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 8. COMMISSIONS & PLATFORM COMMISSION CONTROL */}
            {tab === 'commissions' && revenueSubTab === 'commissions' && (() => {
              const totalGrossComm = data.commissions.reduce((acc, c) => acc + Number(c.line_total || 0), 0);
              const totalPlatformCut = data.commissions.reduce((acc, c) => acc + Number(c.commission_amount || 0), 0);
              const totalSellerNet = data.commissions.reduce((acc, c) => acc + Number(c.seller_earning || 0), 0);
              return (
              <div className="space-y-5">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const pct = Number(commissionRateInput);
                      if (!Number.isFinite(pct) || pct < 1 || pct > 50) {
                        notify('Commission rate must be between 1% and 50%.');
                        return;
                      }
                      setCommissionSaving(true);
                      try {
                        await apiFetch('/admin/commission-rate', {
                          method: 'PATCH',
                          body: JSON.stringify({ rate: pct }),
                        });
                        notify(`Global platform commission rate updated to ${pct}%.`);
                        await Promise.all([loadAdmin(true), loadAnalytics(analyticsRange, customDateFrom, customDateTo, true)]);
                        onRefreshBootstrap();
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Unable to update commission rate.');
                      } finally {
                        setCommissionSaving(false);
                      }
                    }}
                    className="lg:col-span-5 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4 text-xs"
                  >
                    <div>
                      <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white flex items-center gap-2">
                        <Percent className="w-4 h-4 text-[#38BDF8]" />
                        <span>Platform Commission Rate Control</span>
                      </h3>
                      <p className="text-[#667085] dark:text-slate-400 mt-1">
                        Set the marketplace commission percentage (1%–50%) deducted from seller line sales at checkout.
                      </p>
                    </div>
                    <div className="flex items-end gap-3">
                      <div className="flex-1">
                        <label className="block font-semibold mb-1">Global Rate (%)</label>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          step="0.5"
                          required
                          value={commissionRateInput}
                          onChange={(e) => setCommissionRateInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold tabular-nums"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={commissionSaving}
                        className="px-4 py-2.5 rounded-xl bg-[#0066FF] hover:bg-[#0875FF] text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {commissionSaving ? 'Saving...' : 'Update Rate'}
                      </button>
                    </div>
                  </form>

                  <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5">
                      <p className="text-xs text-[#667085] dark:text-slate-400">Gross Item Volume</p>
                      <p className="font-display font-extrabold text-xl text-[#0B1F3A] dark:text-white mt-1.5 tabular-nums">{formatBDT(totalGrossComm)}</p>
                      <p className="text-[11px] text-slate-400 mt-1">{data.commissions.length} settled line items</p>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5">
                      <p className="text-xs text-[#667085] dark:text-slate-400">Platform Commission Earned</p>
                      <p className="font-display font-extrabold text-xl text-[#38BDF8] mt-1.5 tabular-nums">{formatBDT(totalPlatformCut)}</p>
                      <p className="text-[11px] text-slate-400 mt-1">
                        Current rate: {Math.round(Number(data.settings.platform_commission_rate ?? 0.1) * 100)}%
                      </p>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5">
                      <p className="text-xs text-[#667085] dark:text-slate-400">Net Seller Earnings</p>
                      <p className="font-display font-extrabold text-xl text-emerald-400 mt-1.5 tabular-nums">{formatBDT(totalSellerNet)}</p>
                      <p className="text-[11px] text-slate-400 mt-1">Payable across vendor stores</p>
                    </div>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                      <tr>
                        <th className="p-3.5">Order #</th>
                        <th className="p-3.5">Store</th>
                        <th className="p-3.5">Product</th>
                        <th className="p-3.5 text-right">Line Total</th>
                        <th className="p-3.5 text-right">Commission</th>
                        <th className="p-3.5 text-right">Seller Earning</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                      {data.commissions.length === 0 ? (
                        <tr><td colSpan={6} className="p-6 text-center text-[#667085] dark:text-slate-400">No commission records yet.</td></tr>
                      ) : (
                        data.commissions.map((c) => (
                          <tr key={c.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                            <td className="p-3.5 font-mono text-[#1746A2] dark:text-blue-400">{c.order_number}</td>
                            <td className="p-3.5 font-medium">{c.store_name}</td>
                            <td className="p-3.5">{c.product_name} × {c.quantity}</td>
                            <td className="p-3.5 text-right tabular-nums">{formatBDT(c.line_total)}</td>
                            <td className="p-3.5 text-right tabular-nums font-bold text-[#1746A2] dark:text-blue-400">{formatBDT(c.commission_amount)}</td>
                            <td className="p-3.5 text-right tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">{formatBDT(c.seller_earning)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              );
            })()}

            {/* 9. PAYOUTS */}
            {(tab === 'payouts' || (tab === 'commissions' && revenueSubTab === 'payouts')) && (
              <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                    <tr>
                      <th className="p-3.5">Store / Seller</th>
                      <th className="p-3.5">Method & Account</th>
                      <th className="p-3.5 text-right">Amount</th>
                      <th className="p-3.5">Status</th>
                      <th className="p-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                    {data.payouts.length === 0 ? (
                      <tr><td colSpan={5} className="p-6 text-center text-[#667085] dark:text-slate-400">No seller payout requests yet.</td></tr>
                    ) : (
                      data.payouts.map((py) => (
                        <tr key={py.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                          <td className="p-3.5 font-semibold">{py.store_name}</td>
                          <td className="p-3.5">{py.method.toUpperCase()} · {py.account_details}</td>
                          <td className="p-3.5 text-right font-bold tabular-nums">{formatBDT(py.amount)}</td>
                          <td className="p-3.5 font-semibold">{localizeStatus(py.status || '', lang)}</td>
                          <td className="p-3.5 text-right space-x-2">
                            {py.status !== 'paid' && py.status !== 'rejected' && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/admin/payouts/${py.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'paid' }) });
                                    notify('Payout marked paid.');
                                    await loadAdmin();
                                  } catch (err) {
                                    notify(err instanceof Error ? err.message : 'Unable to update payout.');
                                  }
                                }}
                                className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold cursor-pointer"
                              >
                                Mark Paid
                              </button>
                            )}
                            {py.status === 'pending' && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/admin/payouts/${py.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'rejected' }) });
                                    notify('Payout rejected.');
                                    await loadAdmin();
                                  } catch (err) {
                                    notify(err instanceof Error ? err.message : 'Unable to reject payout.');
                                  }
                                }}
                                className="px-2.5 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 text-red-600 dark:text-red-400 cursor-pointer"
                              >
                                Reject
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {/* 10. MANUAL COURIER & SHIPMENT MANAGEMENT */}
            {tab === 'delivery' && (
              <div className="space-y-5">
                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
                        <Truck className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
                        <span>Manual Courier &amp; Shipment Management</span>
                      </h3>
                      <p className="text-[#667085] dark:text-slate-400 mt-0.5">
                        Manage parcel shipments, enter tracking numbers, delivery charges, and update dispatch statuses manually.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={manualCourierBusy}
                      onClick={() => loadManualShipments(false)}
                      className="px-3.5 py-2 rounded-xl bg-[#1746A2] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${manualCourierBusy ? 'animate-spin' : ''}`} />
                      <span>Refresh Shipments</span>
                    </button>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                  <div className="p-4 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between">
                    <h4 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                      All Shipments ({manualShipments.length})
                    </h4>
                  </div>
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                      <tr>
                        <th className="p-3.5">Order #</th>
                        <th className="p-3.5">Courier &amp; Tracking</th>
                        <th className="p-3.5">Recipient</th>
                        <th className="p-3.5 text-right">COD / Total</th>
                        <th className="p-3.5">Status</th>
                        <th className="p-3.5 text-right">Update Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                      {manualShipments.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="p-6 text-center text-[#667085] dark:text-slate-400">
                            No shipments recorded yet. Orders with tracking info will appear here.
                          </td>
                        </tr>
                      ) : (
                        manualShipments.map((sh) => (
                          <tr key={sh.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                            <td className="p-3.5 font-mono font-bold text-[#1746A2] dark:text-blue-400">{sh.order_number}</td>
                            <td className="p-3.5 font-mono">
                              <p className="font-bold">{sh.courier_name || 'Manual Courier'}</p>
                              <p className="text-[11px] text-[#667085] dark:text-slate-400">{sh.tracking_code || sh.tracking_number || 'No tracking #'}</p>
                            </td>
                            <td className="p-3.5">
                              <p className="font-semibold">{sh.recipient_name}</p>
                              <p className="text-[11px] text-[#667085] dark:text-slate-400">{sh.recipient_phone}</p>
                            </td>
                            <td className="p-3.5 text-right font-bold tabular-nums">{formatBDT(sh.cod_amount)}</td>
                            <td className="p-3.5 capitalize font-semibold">{sh.courier_status}</td>
                            <td className="p-3.5 text-right">
                              <select
                                aria-label={`Update shipment status for ${sh.order_number}`}
                                value={sh.courier_status}
                                onChange={async (e) => {
                                  const newStatus = e.target.value;
                                  try {
                                    await apiFetch(`/admin/courier/shipments/${sh.id}/status`, {
                                      method: 'PATCH',
                                      body: JSON.stringify({ shipmentStatus: newStatus }),
                                    });
                                    notify(`Shipment status updated for ${sh.order_number}`);
                                    await loadManualShipments(true);
                                  } catch (err) {
                                    notify(err instanceof Error ? err.message : 'Unable to update status.');
                                  }
                                }}
                                className="px-2 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                              >
                                <option value="pending">Pending</option>
                                <option value="packed">Packed</option>
                                <option value="picked_up">Picked Up</option>
                                <option value="in_transit">In Transit</option>
                                <option value="out_for_delivery">Out for Delivery</option>
                                <option value="delivered">Delivered</option>
                                <option value="returned">Returned</option>
                                <option value="cancelled">Cancelled</option>
                                <option value="failed">Failed</option>
                              </select>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {editingZoneId !== null && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await apiFetch(`/admin/delivery/${editingZoneId}`, {
                          method: 'PUT',
                          body: JSON.stringify({
                            standardCharge: Number(zoneStd),
                            expressCharge: Number(zoneExp),
                            freeThreshold: Number(zoneThr),
                            estimatedDays: zoneDays,
                          }),
                        });
                        setEditingZoneId(null);
                        notify('Delivery zone updated.');
                        await loadAdmin();
                        onRefreshBootstrap();
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Unable to update delivery zone.');
                      }
                    }}
                    className="bg-white dark:bg-slate-900 border border-[#1746A2] rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
                  >
                    <div>
                      <label className="block text-[11px] font-medium mb-1">Standard (৳)</label>
                      <input type="number" min={0} required value={zoneStd} onChange={(e) => setZoneStd(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium mb-1">Express (৳)</label>
                      <input type="number" min={0} required value={zoneExp} onChange={(e) => setZoneExp(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium mb-1">Free Threshold (৳)</label>
                      <input type="number" min={0} required value={zoneThr} onChange={(e) => setZoneThr(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium mb-1">Estimated Days</label>
                      <input required value={zoneDays} onChange={(e) => setZoneDays(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                    </div>
                    <div className="flex gap-2">
                      <button type="submit" className="flex-1 py-2 px-3 rounded-lg bg-[#1746A2] text-white text-xs font-semibold cursor-pointer">
                        Save
                      </button>
                      <button type="button" onClick={() => setEditingZoneId(null)} className="py-2 px-3 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs cursor-pointer">
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                      <tr>
                        <th className="p-3.5">Bangladesh Division</th>
                        <th className="p-3.5">Standard Charge (৳)</th>
                        <th className="p-3.5">Express Charge (৳)</th>
                        <th className="p-3.5">Free Threshold (৳)</th>
                        <th className="p-3.5">Estimated Window</th>
                        <th className="p-3.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                      {data.deliveryZones.map((dz) => (
                        <tr key={dz.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                          <td className="p-3.5 font-semibold text-[#101828] dark:text-white">{dz.division}</td>
                          <td className="p-3.5 tabular-nums">{formatBDT(dz.standard_charge)}</td>
                          <td className="p-3.5 tabular-nums">{formatBDT(dz.express_charge)}</td>
                          <td className="p-3.5 tabular-nums">{formatBDT(dz.free_threshold)}</td>
                          <td className="p-3.5">{dz.estimated_days}</td>
                          <td className="p-3.5 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingZoneId(dz.id);
                                setZoneStd(String(dz.standard_charge));
                                setZoneExp(String(dz.express_charge));
                                setZoneThr(String(dz.free_threshold));
                                setZoneDays(dz.estimated_days);
                              }}
                              className="text-[#1746A2] dark:text-blue-400 font-semibold hover:underline cursor-pointer"
                            >
                              Edit
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 11. COUPONS */}
            {tab === 'coupons' && (
              <div className="space-y-5">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiFetch('/admin/coupons', {
                        method: 'POST',
                        body: JSON.stringify({
                          code: cpCode,
                          discountType: cpType,
                          discountValue: Number(cpVal),
                          minOrderAmount: Number(cpMin),
                          maxUses: Number(cpMaxUses) || 0,
                          perUserLimit: Number(cpPerUserLimit) || 0,
                          expiresAt: cpExpiresAt,
                        }),
                      });
                      setCpCode('');
                      setCpMaxUses('0');
                      setCpPerUserLimit('0');
                      setCpExpiresAt('');
                      notify('Coupon created.');
                      await loadAdmin();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Unable to create coupon.');
                    }
                  }}
                  className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 flex flex-wrap gap-3 items-end"
                >
                  <div>
                    <label className="block text-xs font-medium mb-1">Coupon Code</label>
                    <input required value={cpCode} onChange={(e) => setCpCode(e.target.value)} placeholder="EID20" className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs uppercase" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Type</label>
                    <select value={cpType} onChange={(e) => setCpType(e.target.value as 'percent' | 'fixed')} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs bg-white dark:bg-slate-800">
                      <option value="percent">Percent (%)</option>
                      <option value="fixed">Fixed (৳)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Value</label>
                    <input type="number" min={1} max={cpType === 'percent' ? 95 : undefined} required value={cpVal} onChange={(e) => setCpVal(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs w-20" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Min Order (৳)</label>
                    <input type="number" min={0} required value={cpMin} onChange={(e) => setCpMin(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs w-24" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Max Uses (0=∞)</label>
                    <input type="number" min={0} value={cpMaxUses} onChange={(e) => setCpMaxUses(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs w-24 tabular-nums" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Per User (0=∞)</label>
                    <input type="number" min={0} value={cpPerUserLimit} onChange={(e) => setCpPerUserLimit(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs w-24 tabular-nums" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Expires (Optional)</label>
                    <input type="date" value={cpExpiresAt} onChange={(e) => setCpExpiresAt(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                  </div>
                  <button type="submit" className="px-4 py-2 rounded-lg bg-[#1746A2] text-white text-xs font-semibold cursor-pointer">
                    Create Coupon
                  </button>
                </form>

                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl divide-y divide-[#E4E7EC] dark:divide-slate-800">
                  {data.coupons.map((c) => (
                    <div key={c.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-sm text-[#1746A2] dark:text-blue-400">{c.code}</span>
                        <span className="text-[#667085] dark:text-slate-400">
                          {c.discount_type === 'percent' ? `${c.discount_value}% off` : `${formatBDT(c.discount_value)} off`} · Min {formatBDT(c.min_order_amount)}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-[#1746A2] dark:text-blue-300 font-medium tabular-nums">
                          Used: {c.used_count ?? 0}{c.max_uses ? ` / ${c.max_uses}` : ' (unlimited)'}
                          {c.per_user_limit ? ` · Max ${c.per_user_limit}/user` : ''}
                        </span>
                        {c.expires_at && (
                          <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#475467] dark:text-slate-300">
                            Expires: {c.expires_at}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiFetch(`/admin/coupons/${c.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ isActive: c.is_active !== 1 }),
                              });
                              notify(c.is_active === 1 ? 'Coupon paused.' : 'Coupon activated.');
                              await loadAdmin();
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Unable to update coupon.');
                            }
                          }}
                          className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                            c.is_active === 1 ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300' : 'bg-slate-100 dark:bg-slate-800 text-[#667085] dark:text-slate-400'
                          }`}
                        >
                          {c.is_active === 1 ? 'Active' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete coupon ${c.code}`}
                          onClick={async () => {
                            try {
                              await apiFetch(`/admin/coupons/${c.id}`, { method: 'DELETE' });
                              await loadAdmin();
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Unable to delete coupon.');
                            }
                          }}
                          className="text-red-600 dark:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 12. REVIEWS */}
            {/* UNIFIED MARKETING & CAMPAIGNS HUB */}
            {(tab === 'marketing' || tab === 'banners' || tab === 'reviews' || tab === 'homepage') && (
              <div className="flex flex-wrap items-center gap-2 p-1.5 rounded-2xl bg-[#0B1739]/80 border border-white/10 w-fit">
                {[
                  { id: 'banners' as const, label: `Hero Banners (${data.banners.length})`, active: tab === 'banners' || (tab === 'marketing' && marketingSubTab === 'banners') },
                  { id: 'campaigns' as const, label: `Campaigns (${(data.campaigns || []).length})`, active: tab === 'marketing' && marketingSubTab === 'campaigns' },
                  { id: 'reviews' as const, label: `Product Reviews (${data.reviews.length})`, active: tab === 'reviews' || (tab === 'marketing' && marketingSubTab === 'reviews') },
                  { id: 'homepage' as const, label: 'Homepage Sections', active: tab === 'homepage' || (tab === 'marketing' && marketingSubTab === 'homepage') },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setTab('marketing');
                      setMarketingSubTab(sub.id);
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-all ${
                      sub.active
                        ? 'bg-[#0066FF] text-white shadow-[0_6px_18px_rgba(0,102,255,0.4)]'
                        : 'text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
            )}

            {/* CAMPAIGNS SUB-TAB */}
            {tab === 'marketing' && marketingSubTab === 'campaigns' && (
              <div className="space-y-5">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiFetch('/admin/campaigns', {
                        method: 'POST',
                        body: JSON.stringify({
                          title: campTitle,
                          subtitle: campSub,
                          badgeText: campBadge,
                          discountLabel: campDiscount,
                          targetFlag: campFlag,
                          isActive: true,
                        }),
                      });
                      setCampTitle('');
                      setCampSub('');
                      setCampBadge('');
                      setCampDiscount('');
                      notify('Promotional campaign created and published live.');
                      await loadAdmin(true);
                      onRefreshBootstrap();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Unable to create campaign.');
                    }
                  }}
                  className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs"
                >
                  <div>
                    <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white flex items-center gap-2">
                      <Megaphone className="w-4 h-4 text-[#38BDF8]" />
                      <span>Create Marketplace Campaign</span>
                    </h3>
                    <p className="text-[#667085] dark:text-slate-400 mt-0.5">
                      Launch flash sales, Eid specials, or seasonal storefront promotions synced live to shoppers.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <input
                      required
                      value={campTitle}
                      onChange={(e) => setCampTitle(e.target.value)}
                      placeholder="Campaign title *"
                      className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <input
                      value={campSub}
                      onChange={(e) => setCampSub(e.target.value)}
                      placeholder="Subtitle / tagline"
                      className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <input
                      value={campBadge}
                      onChange={(e) => setCampBadge(e.target.value)}
                      placeholder="Badge (e.g. HOT DEAL)"
                      className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <input
                      value={campDiscount}
                      onChange={(e) => setCampDiscount(e.target.value)}
                      placeholder="Discount (e.g. Up to 40% Off)"
                      className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <select
                      aria-label="Target product flag"
                      value={campFlag}
                      onChange={(e) => setCampFlag(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="flash">Flash Sale Items</option>
                      <option value="featured">Featured Items</option>
                      <option value="trending">Trending Items</option>
                      <option value="bestseller">Best Sellers</option>
                    </select>
                  </div>
                  <div className="flex justify-end">
                    <button type="submit" className="px-4 py-2 rounded-xl bg-[#0066FF] text-white font-semibold cursor-pointer">
                      + Launch Campaign
                    </button>
                  </div>
                </form>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(data.campaigns || []).length === 0 ? (
                    <div className="col-span-full bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-6 text-xs text-[#667085] dark:text-slate-400">
                      No promotional campaigns created yet.
                    </div>
                  ) : (
                    (data.campaigns || []).map((c) => (
                      <div key={c.id} className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-4 text-xs">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm text-[#0B1F3A] dark:text-white">{c.title}</span>
                            {c.badge_text && (
                              <span className="px-2 py-0.5 rounded bg-blue-500/15 text-[#38BDF8] font-bold text-[10px]">
                                {c.badge_text}
                              </span>
                            )}
                            {c.discount_label && (
                              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-bold text-[10px]">
                                {c.discount_label}
                              </span>
                            )}
                          </div>
                          <p className="text-[#667085] dark:text-slate-400 mt-1 truncate">{c.subtitle || `Target: ${c.target_flag}`}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiFetch(`/admin/campaigns/${c.id}`, {
                                  method: 'PUT',
                                  body: JSON.stringify({ isActive: Number(c.is_active) === 0 }),
                                });
                                await loadAdmin(true);
                                onRefreshBootstrap();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Unable to update campaign.');
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 text-[#1746A2] dark:text-blue-300 font-semibold cursor-pointer"
                          >
                            {Number(c.is_active) ? 'Active' : 'Paused'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiFetch(`/admin/campaigns/${c.id}`, { method: 'DELETE' });
                                notify('Campaign deleted.');
                                await loadAdmin(true);
                                onRefreshBootstrap();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Unable to delete campaign.');
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-red-500 font-semibold cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {(tab === 'reviews' || (tab === 'marketing' && marketingSubTab === 'reviews')) && (
              <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-3">
                {data.reviews.length === 0 ? (
                  <p className="text-xs text-[#667085] dark:text-slate-400">No customer reviews submitted yet.</p>
                ) : (
                  data.reviews.map((r) => (
                    <div key={r.id} className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div>
                        <p className="font-semibold text-[#101828] dark:text-white">{r.product_name} · {r.rating}/5 by {r.user_name}</p>
                        <p className="text-[#667085] dark:text-slate-400 mt-0.5">"{r.comment}"</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiFetch(`/admin/reviews/${r.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ status: r.status === 'approved' ? 'hidden' : 'approved' }),
                              });
                              await loadAdmin();
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Unable to update review.');
                            }
                          }}
                          className="px-3 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 font-semibold cursor-pointer"
                        >
                          {r.status === 'approved' ? 'Hide' : 'Approve'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiFetch(`/admin/reviews/${r.id}`, { method: 'DELETE' });
                              notify('Review deleted.');
                              await loadAdmin();
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Unable to delete review.');
                            }
                          }}
                          className="px-3 py-1 rounded border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 font-semibold cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* 13. BANNERS */}
            {(tab === 'banners' || (tab === 'marketing' && marketingSubTab === 'banners')) && (
              <div className="space-y-5">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (bnUploading) {
                      notify('Please wait for the banner image upload to finish.');
                      return;
                    }
                    if (!bnImg.trim()) {
                      notify('Please upload a banner image before publishing.');
                      return;
                    }
                    try {
                      await apiFetch('/admin/banners', {
                        method: 'POST',
                        body: JSON.stringify({ title: bnTitle, subtitle: bnSub, imageUrl: bnImg.trim() }),
                      });
                      setBnTitle('');
                      setBnSub('');
                      setBnImg('');
                      setBnUseUrl(false);
                      notify('Hero banner added.');
                      await loadAdmin();
                      onRefreshBootstrap();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Unable to add banner.');
                    }
                  }}
                  className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">Add Hero Banner</h3>
                      <p className="text-[11px] text-[#475467] dark:text-slate-400">
                        Upload a banner image directly (JPG, PNG, WEBP, or AVIF) — optimized automatically for fast delivery.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setBnUseUrl((v) => !v)}
                      className="text-[11px] font-semibold text-[#1746A2] dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {bnUseUrl ? 'Upload File Instead' : 'Use External Image URL Instead'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Banner Headline *</label>
                      <input required value={bnTitle} onChange={(e) => setBnTitle(e.target.value)} placeholder="Banner title" className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Subtitle *</label>
                      <input required value={bnSub} onChange={(e) => setBnSub(e.target.value)} placeholder="Banner subtitle" className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                    </div>
                  </div>

                  {bnUseUrl ? (
                    <div>
                      <label className="block text-xs font-medium mb-1">Banner Image URL *</label>
                      <input
                        type="url"
                        value={bnImg}
                        onChange={(e) => setBnImg(e.target.value)}
                        placeholder="https://example.com/banner.webp"
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <label className="block text-xs font-medium">Banner Image Upload *</label>
                      <div className="flex flex-wrap items-center gap-4">
                        <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-dashed border-[#1746A2]/50 bg-[#F5F9FF] dark:bg-slate-800 text-xs font-semibold text-[#1746A2] dark:text-blue-400 hover:bg-[#EFF6FF] dark:hover:bg-slate-800/80 cursor-pointer min-h-[42px]">
                          <UploadCloud className="w-4 h-4 shrink-0" />
                          <span>{bnUploading ? 'Optimizing & Uploading...' : bnImg ? 'Replace Banner Image' : 'Choose Banner Image'}</span>
                          <input
                            type="file"
                            accept="image/jpeg,image/jpg,image/png,image/webp,image/avif"
                            className="sr-only"
                            disabled={bnUploading}
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              setBnUploading(true);
                              try {
                                const dataUrl = await optimizeBannerImage(file);
                                const res = await apiFetch<{ url: string }>('/admin/upload-asset', {
                                  method: 'POST',
                                  body: JSON.stringify({ filename: file.name, dataUrl }),
                                });
                                setBnImg(res.url);
                                notify('Banner image uploaded and ready.');
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Banner image upload failed.');
                              } finally {
                                setBnUploading(false);
                              }
                            }}
                          />
                        </label>

                        {bnImg && (
                          <div className="flex items-center gap-3">
                            <img
                              src={bnImg}
                              alt="Uploaded banner preview"
                              width={112}
                              height={56}
                              className="h-14 w-28 object-cover rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800"
                            />
                            <button
                              type="button"
                              onClick={() => setBnImg('')}
                              className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={bnUploading || !bnImg.trim()}
                      className="px-5 py-2.5 rounded-lg bg-[#1746A2] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      {bnUploading ? 'Uploading Image...' : '+ Add Banner'}
                    </button>
                  </div>
                </form>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {data.banners.map((b) => (
                    <div key={b.id} className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        {b.image_url && (
                          <img
                            src={b.image_url}
                            alt={b.title}
                            width={64}
                            height={48}
                            loading="lazy"
                            decoding="async"
                            className="w-16 h-12 rounded-lg object-cover border border-[#E4E7EC] dark:border-slate-700 shrink-0 bg-[#F8FAFC] dark:bg-slate-800"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="font-bold text-sm text-[#0B1F3A] dark:text-white truncate">{b.title}</p>
                          <p className="text-xs text-[#667085] dark:text-slate-400 truncate">{b.subtitle}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiFetch(`/admin/banners/${b.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: b.is_active === 0 }) });
                              await loadAdmin();
                              onRefreshBootstrap();
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Unable to update banner.');
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 text-[#1746A2] dark:text-blue-300 text-xs font-semibold cursor-pointer"
                        >
                          {b.is_active ? 'Active' : 'Inactive'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiFetch(`/admin/banners/${b.id}`, { method: 'DELETE' });
                              notify('Banner deleted.');
                              await loadAdmin();
                              onRefreshBootstrap();
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Unable to delete banner.');
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-xs font-semibold cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 14. HOMEPAGE MANAGEMENT */}
            {(tab === 'homepage' || (tab === 'marketing' && marketingSubTab === 'homepage')) && (
              <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-6 space-y-5 max-w-2xl">
                <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">Live Homepage Configuration</h2>
                <div>
                  <label className="block text-xs font-semibold mb-1">Announcement Bar Messages (one per line)</label>
                  <textarea
                    rows={3}
                    value={announcementsText}
                    onChange={(e) => setAnnouncementsText(e.target.value)}
                    className="w-full p-3 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Deals Hot of the Day Product Slug</label>
                  <input value={dealSlug} onChange={(e) => setDealSlug(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono" />
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-semibold">Homepage Sections Visibility</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {sectionsConfig.map((sec, idx) => (
                      <label key={sec.key} className="flex items-center gap-2 text-xs p-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sec.enabled}
                          onChange={(e) => {
                            const next = [...sectionsConfig];
                            next[idx] = { ...sec, enabled: e.target.checked };
                            setSectionsConfig(next);
                          }}
                        />
                        <span>{sec.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await apiFetch('/admin/settings', {
                        method: 'PUT',
                        body: JSON.stringify({
                          announcements: announcementsText.split('\n').map((s) => s.trim()).filter(Boolean),
                          hero_deal_product_slug: dealSlug,
                          homepage_sections: sectionsConfig,
                        }),
                      });
                      notify('Homepage layout saved and published live.');
                      onRefreshBootstrap();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Unable to save homepage layout.');
                    }
                  }}
                  className="px-5 py-2.5 rounded-xl bg-[#1746A2] text-white text-xs font-semibold cursor-pointer"
                >
                  Publish Homepage Changes
                </button>
              </div>
            )}

            {/* 15. FINANCIAL REPORTS */}
            {tab === 'reports' && (
              <div className="space-y-5">
                <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-end justify-between gap-4 text-xs">
                  <div>
                    <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">Financial &amp; Marketplace Revenue Reports</h2>
                    <p className="text-[#667085] dark:text-slate-400 mt-0.5">
                      Real-time GMV, verified revenue, platform commission, store net earnings, and CSV export.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">From Date</label>
                      <input type="date" value={repFrom} onChange={(e) => setRepFrom(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">To Date</label>
                      <input type="date" value={repTo} onChange={(e) => setRepTo(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800" />
                    </div>
                    <button
                      type="button"
                      disabled={repLoading}
                      onClick={() => loadFinancialReport(false)}
                      className="px-4 py-2 rounded-xl bg-[#0B1F3A] text-white font-semibold cursor-pointer"
                    >
                      {repLoading ? 'Loading...' : 'Apply Filter'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadReportCsv}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1746A2] text-white font-semibold cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Orders CSV</span>
                    </button>
                  </div>
                </div>

                {repData && (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                      {[
                        { label: 'Active Orders', val: String(repData.summary.orderCount) },
                        { label: 'Gross GMV', val: formatBDT(repData.summary.grossGmv) },
                        { label: 'Verified Revenue', val: formatBDT(repData.summary.verifiedRevenue) },
                        { label: 'Platform Commission', val: formatBDT(repData.summary.totalCommission) },
                        { label: 'Seller Net Earnings', val: formatBDT(repData.summary.totalSellerNet) },
                        { label: 'Refunds Issued', val: formatBDT(repData.summary.refundedTotal) },
                        { label: 'Discounts + Loyalty', val: formatBDT(repData.summary.totalDiscounts) },
                        { label: 'Payouts Paid', val: formatBDT(repData.summary.paidPayouts) },
                        { label: 'Payouts Pending', val: formatBDT(repData.summary.pendingPayouts) },
                      ].map((kpi) => (
                        <div key={kpi.label} className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4">
                          <p className="text-[11px] text-[#667085] dark:text-slate-400">{kpi.label}</p>
                          <p className="font-display font-bold text-lg text-[#0B1F3A] dark:text-white mt-1 tabular-nums">{kpi.val}</p>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                        <div className="p-4 border-b border-[#E4E7EC] dark:border-slate-800 font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                          By Payment Method
                        </div>
                        <table className="w-full text-xs text-left">
                          <thead className="bg-[#F8FAFC] dark:bg-slate-800 text-[#667085] dark:text-slate-400">
                            <tr>
                              <th className="p-3">Method</th>
                              <th className="p-3 text-right">Orders</th>
                              <th className="p-3 text-right">Total BDT</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                            {repData.byPaymentMethod.map((pm) => (
                              <tr key={pm.method}>
                                <td className="p-3 uppercase font-semibold">{pm.method}</td>
                                <td className="p-3 text-right tabular-nums">{pm.orders}</td>
                                <td className="p-3 text-right font-bold tabular-nums">{formatBDT(pm.total)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
                        <div className="p-4 border-b border-[#E4E7EC] dark:border-slate-800 font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                          Store Revenue &amp; Commission Share
                        </div>
                        <table className="w-full text-xs text-left">
                          <thead className="bg-[#F8FAFC] dark:bg-slate-800 text-[#667085] dark:text-slate-400">
                            <tr>
                              <th className="p-3">Store</th>
                              <th className="p-3 text-right">Gross</th>
                              <th className="p-3 text-right">Commission</th>
                              <th className="p-3 text-right">Net</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                            {repData.byStore.map((st) => (
                              <tr key={st.store_id}>
                                <td className="p-3 font-semibold">{st.store_name}</td>
                                <td className="p-3 text-right tabular-nums">{formatBDT(st.gross_sales)}</td>
                                <td className="p-3 text-right tabular-nums text-[#1746A2] dark:text-blue-400">{formatBDT(st.commission_amount)}</td>
                                <td className="p-3 text-right tabular-nums font-bold text-emerald-700 dark:text-emerald-400">{formatBDT(st.seller_earning)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* 16. UNIFIED MESSAGES, SUPPORT TICKETS & NOTIFICATIONS HUB */}
            {(tab === 'messages' || tab === 'notifications') && (
              <div className="flex flex-wrap items-center gap-2 p-1.5 rounded-2xl bg-[#0B1739]/80 border border-white/10 w-fit">
                {[
                  {
                    id: 'tickets' as const,
                    label: `Support Tickets (${(data.supportTickets || []).filter((t) => t.status === 'open' || t.status === 'in_progress').length} open)`,
                    active: tab === 'messages' && messagesSubTab === 'tickets',
                  },
                  {
                    id: 'notifications' as const,
                    label: `System Notifications (${data.notifications.length})`,
                    active: tab === 'notifications' || (tab === 'messages' && messagesSubTab === 'notifications'),
                  },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setTab('messages');
                      setMessagesSubTab(sub.id);
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-all ${
                      sub.active
                        ? 'bg-[#0066FF] text-white shadow-[0_6px_18px_rgba(0,102,255,0.4)]'
                        : 'text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
            )}

            {(tab === 'support' || (tab === 'messages' && messagesSubTab === 'tickets')) && (
              <Suspense fallback={<div className="p-6 text-xs text-slate-400">Loading Customer &amp; Seller Support Center...</div>}>
                <AdminSupportTicketsPanel
                  onNotify={notify}
                  onReloadAdmin={() => loadAdmin(true)}
                />
              </Suspense>
            )}

            {(tab === 'notifications' || (tab === 'messages' && messagesSubTab === 'notifications')) && (
              <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-6 space-y-2.5">
                {data.notifications.length === 0 ? (
                  <p className="text-xs text-[#667085] dark:text-slate-400">No system notifications yet.</p>
                ) : (
                  data.notifications.map((n) => (
                    <div key={n.id} className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 text-xs">
                      <p className="font-semibold text-[#101828] dark:text-white">{n.title}</p>
                      <p className="text-[#667085] dark:text-slate-400 mt-0.5">{n.message}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* 17. NEXORA AI SUPPORT CONTROL CENTER */}
            {tab === 'ai_pro' && (
              <Suspense fallback={<div className="p-6 text-xs text-[#475467] dark:text-slate-400">Loading NEXORA AI Support Control Center...</div>}>
                <AdminAiControlCenter
                  aiOverview={aiOverview}
                  aiAnalytics={aiAnalytics}
                  aiLoading={aiLoading}
                  aiSettingsBusy={aiSettingsBusy}
                  supportTickets={data.supportTickets || []}
                  onLoadOverview={loadAiOverview}
                  onUpdateSettings={updateAiGovernance}
                  onReloadAdmin={loadAdmin}
                  onRefreshBootstrap={onRefreshBootstrap}
                  onNotify={notify}
                />
              </Suspense>
            )}

            {/* 17B. PERFORMANCE MONITORING DASHBOARD */}
            {tab === 'performance' && (
              <Suspense fallback={<div className="p-6 text-xs text-slate-300">Loading performance monitoring metrics...</div>}>
                <AdminPerformanceMonitor lang={lang} onNotify={notify} />
              </Suspense>
            )}

            {/* 18. WEBSITE SETTINGS & CONTROL CENTER */}
            {tab === 'settings' && (
              <Suspense fallback={<div className="p-6 text-xs text-[#475467] dark:text-slate-400">Loading website settings center...</div>}>
                <AdminSettingsCenter
                  currentUser={user}
                  settings={data.settings}
                  paymentMethods={data.paymentMethods || []}
                  deliveryZones={data.deliveryZones || []}
                  faqs={data.faqs || []}
                  supportTickets={data.supportTickets || []}
                  campaigns={data.campaigns || []}
                  settingsHistory={data.settingsHistory || []}
                  admins={data.admins || []}
                  categories={data.categories || []}
                  activityLogs={data.activityLogs || []}
                  sysHealth={sysHealth}
                  onReloadHealth={loadSysHealth}
                  onReload={loadAdmin}
                  onRefreshBootstrap={onRefreshBootstrap}
                  onUserUpdated={onUserUpdated}
                  onNotify={notify}
                  onBack={() => openAdminTab('overview')}
                  onJumpTab={(nextTab) => openAdminTab(nextTab)}
                />
              </Suspense>
            )}
            </div>
          </>
        )}
      </main>

      {/* Root-mounted Order Details & Payment Action Modals */}
      {selectedOrderForModal && (
        <AdminOrderDetailModal
          order={selectedOrderForModal}
          lang={lang}
          canManageOrders={hasPerm('orders')}
          onClose={() => setSelectedOrderForModal(null)}
          onReload={async (silent) => {
            await loadAdmin(silent);
            await loadAnalytics(analyticsRange, customDateFrom, customDateTo, true);
          }}
          onNotify={notify}
          onViewReceipt={(title, url) => openReceiptPreview(title, url)}
        />
      )}

      {receiptViewer && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="nx-admin-card border border-white/15 rounded-2xl max-w-2xl w-full overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
              <span className="text-xs font-bold text-white">{receiptViewer.title}</span>
              <button type="button" onClick={closeReceiptPreview} className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 bg-[#040A1E] flex items-center justify-center min-h-[280px]">
              {receiptViewer.loading ? (
                <p className="text-xs text-slate-400">Loading protected receipt image...</p>
              ) : receiptViewer.error ? (
                <p className="text-xs text-rose-400">{receiptViewer.error}</p>
              ) : (
                <img src={receiptViewer.blobUrl} alt={receiptViewer.title} className="max-h-[70vh] w-auto rounded-lg shadow" />
              )}
            </div>
          </div>
        </div>
      )}

      {verifyModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPayActionBusy(true);
              try {
                await apiFetch(`/admin/payments/${verifyModal.sub.id}/verify`, {
                  method: 'POST',
                  body: JSON.stringify({
                    receivedAmount: Number(verifyModal.receivedAmount),
                    allowMismatch: verifyModal.allowMismatch,
                    note: verifyModal.note,
                  }),
                });
                notify(`Verified ${verifyModal.sub.payment_method.toUpperCase()} payment for ${verifyModal.sub.order_number}.`);
                setVerifyModal(null);
                await Promise.all([loadPaymentCenter(true), loadAdmin(true)]);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Unable to verify payment.');
              } finally {
                setPayActionBusy(false);
              }
            }}
            className="nx-admin-card border border-white/15 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs text-slate-200"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-white flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span>Verify Payment · {verifyModal.sub.order_number}</span>
              </h3>
              <button type="button" onClick={() => setVerifyModal(null)} className="p-1 rounded hover:bg-white/10 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10 space-y-1">
              <p>
                Method: <strong className="uppercase">{verifyModal.sub.payment_method}</strong> · TrxID:{' '}
                <strong className="font-mono text-[#38BDF8]">{verifyModal.sub.trx_id}</strong>
              </p>
              <p>
                Expected Order Amount: <strong className="tabular-nums text-white">{formatBDT(verifyModal.sub.expected_amount)}</strong>
              </p>
            </div>
            <div>
              <label className="block font-semibold mb-1 text-slate-300">Actual Amount Received (BDT)</label>
              <input
                type="number"
                min={1}
                required
                value={verifyModal.receivedAmount}
                onChange={(e) => setVerifyModal({ ...verifyModal, receivedAmount: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-white/15 bg-white/5 text-white font-bold tabular-nums"
              />
            </div>
            {Number(verifyModal.receivedAmount) !== Math.round(Number(verifyModal.sub.expected_amount)) && (
              <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-400/30 space-y-2 text-amber-200">
                <p className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Amount mismatch detected (Expected {formatBDT(verifyModal.sub.expected_amount)})</span>
                </p>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={verifyModal.allowMismatch}
                    onChange={(e) => setVerifyModal({ ...verifyModal, allowMismatch: e.target.checked })}
                  />
                  <span>Override mismatch and approve with audit note</span>
                </label>
              </div>
            )}
            <div>
              <label className="block font-semibold mb-1 text-slate-300">Admin Verification Note</label>
              <textarea
                rows={2}
                value={verifyModal.note}
                onChange={(e) => setVerifyModal({ ...verifyModal, note: e.target.value })}
                placeholder="Optional audit note (required if overriding an amount mismatch)"
                className="w-full px-3 py-2 rounded-lg border border-white/15 bg-white/5 text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setVerifyModal(null)} className="px-4 py-2 rounded-xl border border-white/15 font-semibold cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={payActionBusy} className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-semibold cursor-pointer disabled:opacity-50">
                {payActionBusy ? 'Verifying...' : 'Confirm & Credit Seller'}
              </button>
            </div>
          </form>
        </div>
      )}

      {rejectModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPayActionBusy(true);
              try {
                await apiFetch(`/admin/payments/${rejectModal.sub.id}/reject`, {
                  method: 'POST',
                  body: JSON.stringify({ reason: rejectModal.reason }),
                });
                notify(`Rejected payment for ${rejectModal.sub.order_number}. Customer notified to resubmit.`);
                setRejectModal(null);
                await Promise.all([loadPaymentCenter(true), loadAdmin(true)]);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Unable to reject payment.');
              } finally {
                setPayActionBusy(false);
              }
            }}
            className="nx-admin-card border border-white/15 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs text-slate-200"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-white flex items-center gap-2">
                <XCircle className="w-4 h-4 text-rose-400" />
                <span>Reject Submission · {rejectModal.sub.order_number}</span>
              </h3>
              <button type="button" onClick={() => setRejectModal(null)} className="p-1 rounded hover:bg-white/10 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-400">
              Enter a clear reason shown to the customer so they can resubmit a valid Transaction ID or receipt from My Orders.
            </p>
            <div>
              <label className="block font-semibold mb-1 text-slate-300">Rejection Reason (min 4 characters)</label>
              <textarea
                rows={3}
                required
                minLength={4}
                value={rejectModal.reason}
                onChange={(e) => setRejectModal({ ...rejectModal, reason: e.target.value })}
                placeholder="e.g. TrxID not found in bKash personal statement / incorrect amount sent."
                className="w-full px-3 py-2 rounded-lg border border-white/15 bg-white/5 text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRejectModal(null)} className="px-4 py-2 rounded-xl border border-white/15 font-semibold cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={payActionBusy} className="px-4 py-2 rounded-xl bg-rose-600 text-white font-semibold cursor-pointer disabled:opacity-50">
                {payActionBusy ? 'Rejecting...' : 'Reject Submission'}
              </button>
            </div>
          </form>
        </div>
      )}

      {refundModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPayActionBusy(true);
              try {
                const endpoint =
                  refundModal.mode === 'refund_pending'
                    ? `/admin/payments/${refundModal.sub.id}/refund-pending`
                    : `/admin/payments/${refundModal.sub.id}/refund`;
                await apiFetch(endpoint, {
                  method: 'POST',
                  body: JSON.stringify({ reason: refundModal.reason }),
                });
                notify(
                  refundModal.mode === 'refund_pending'
                    ? `${refundModal.sub.order_number} marked Refund Pending.`
                    : `Refund recorded for ${refundModal.sub.order_number}. Stock and seller ledger reversed.`
                );
                setRefundModal(null);
                await Promise.all([loadPaymentCenter(true), loadAdmin(true)]);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Unable to process refund action.');
              } finally {
                setPayActionBusy(false);
              }
            }}
            className="nx-admin-card border border-white/15 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs text-slate-200"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-white">
                {refundModal.mode === 'refund_pending'
                  ? `Mark Refund Pending · ${refundModal.sub.order_number}`
                  : `Complete Refund · ${refundModal.sub.order_number}`}
              </h3>
              <button type="button" onClick={() => setRefundModal(null)} className="p-1 rounded hover:bg-white/10 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-400">
              {refundModal.mode === 'refund_pending'
                ? 'Queue this payment for payout to the customer while finance sends the manual refund transfer.'
                : 'This completes the refund, restores item inventory, reverses loyalty points, and records a seller ledger refund debit.'}
            </p>
            <div>
              <label className="block font-semibold mb-1 text-slate-300">Refund Reason / Reference (min 4 characters)</label>
              <textarea
                rows={3}
                required
                minLength={4}
                value={refundModal.reason}
                onChange={(e) => setRefundModal({ ...refundModal, reason: e.target.value })}
                placeholder="e.g. Returned to bKash 017XXXXXXXX per customer request."
                className="w-full px-3 py-2 rounded-lg border border-white/15 bg-white/5 text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRefundModal(null)} className="px-4 py-2 rounded-xl border border-white/15 font-semibold cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={payActionBusy}
                className={`px-4 py-2 rounded-xl text-white font-semibold cursor-pointer disabled:opacity-50 ${
                  refundModal.mode === 'refund_pending' ? 'bg-orange-600' : 'bg-purple-700'
                }`}
              >
                {payActionBusy
                  ? 'Processing...'
                  : refundModal.mode === 'refund_pending'
                    ? 'Queue Refund Pending'
                    : 'Confirm Refund'}
              </button>
            </div>
          </form>
        </div>
      )}

      {codModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPayActionBusy(true);
              try {
                await apiFetch(`/admin/orders/${codModal.order.id}/cod-reconcile`, {
                  method: 'POST',
                  body: JSON.stringify({
                    codStatus: codModal.codStatus,
                    collectedAmount: Number(codModal.collectedAmount),
                    allowMismatch: codModal.allowMismatch,
                    codNote: codModal.codNote,
                  }),
                });
                notify(`COD ${codModal.codStatus} saved for ${codModal.order.order_number}.`);
                setCodModal(null);
                await Promise.all([loadPaymentCenter(true), loadAdmin(true)]);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Unable to reconcile COD order.');
              } finally {
                setPayActionBusy(false);
              }
            }}
            className="nx-admin-card border border-white/15 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs text-slate-200"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-white">
                {codModal.codStatus === 'collected' ? 'Mark COD Cash Collected' : 'Reconcile COD Cash'} · {codModal.order.order_number}
              </h3>
              <button type="button" onClick={() => setCodModal(null)} className="p-1 rounded hover:bg-white/10 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-400">
              Expected Order Total: <strong className="tabular-nums text-white">{formatBDT(codModal.order.total_amount)}</strong>
            </p>
            <div>
              <label className="block font-semibold mb-1 text-slate-300">Collected Cash Amount (BDT)</label>
              <input
                type="number"
                min={1}
                required
                value={codModal.collectedAmount}
                onChange={(e) => setCodModal({ ...codModal, collectedAmount: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-white/15 bg-white/5 text-white font-bold tabular-nums"
              />
            </div>
            {Number(codModal.collectedAmount) !== Math.round(Number(codModal.order.total_amount)) && (
              <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-400/30 space-y-2 text-amber-200">
                <p className="font-bold">COD cash amount differs from order total.</p>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={codModal.allowMismatch}
                    onChange={(e) => setCodModal({ ...codModal, allowMismatch: e.target.checked })}
                  />
                  <span>Allow cash variance with explanatory note</span>
                </label>
              </div>
            )}
            <div>
              <label className="block font-semibold mb-1 text-slate-300">Courier / Reconciliation Note</label>
              <textarea
                rows={2}
                value={codModal.codNote}
                onChange={(e) => setCodModal({ ...codModal, codNote: e.target.value })}
                placeholder="Courier rider name, cash batch slip, or adjustment note"
                className="w-full px-3 py-2 rounded-lg border border-white/15 bg-white/5 text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCodModal(null)} className="px-4 py-2 rounded-xl border border-white/15 font-semibold cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={payActionBusy} className="px-4 py-2 rounded-xl bg-[#0066FF] text-white font-semibold cursor-pointer disabled:opacity-50">
                {payActionBusy ? 'Saving...' : codModal.codStatus === 'collected' ? 'Confirm Collected' : 'Confirm Reconciliation'}
              </button>
            </div>
          </form>
        </div>
      )}
      </div>
    </div>
  );
}
