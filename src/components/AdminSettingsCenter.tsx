import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bell,
  Bot,
  CheckCircle2,
  CreditCard,
  Database,
  Download,
  Eye,
  EyeOff,
  FolderTree,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  KeyRound,
  LayoutTemplate,
  Link2,
  Lock,
  MessageSquare,
  Palette,
  Percent,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  ShieldCheck,
  ShoppingBag,
  Store as StoreIcon,
  Trash2,
  Truck,
  Upload,
  User as UserIcon,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  ADMIN_PERMISSION_KEYS,
  ADMIN_ROLE_PRESETS,
  type AdminSecuritySummary,
  type AdminUserSummary,
  type Campaign,
  type Category,
  type DeliveryZone,
  type FaqItem,
  type FooterConfig,
  type HeaderConfig,
  type HomepageSectionConfig,
  type NavLinkConfig,
  type PaymentMethodConfig,
  type SettingsHistoryEntry,
  type SiteSettings,
  type SupportTicket,
  type User,
} from '../types.ts';
import { apiFetch, BD_DIVISIONS, fetchAuthorizedBlobUrl, isManualPaymentConfigured, setAuthToken } from '../lib/api.ts';

type SettingsSectionId =
  | 'general'
  | 'branding'
  | 'logo_favicon'
  | 'seo'
  | 'domain_canonical'
  | 'homepage'
  | 'products'
  | 'categories'
  | 'sellers'
  | 'commissions'
  | 'orders'
  | 'payments'
  | 'delivery'
  | 'customers'
  | 'ai_support'
  | 'notifications'
  | 'security'
  | 'database_backup'
  | 'activity_logs'
  | 'system_health';

interface AdminSettingsCenterProps {
  currentUser?: User;
  settings: SiteSettings;
  paymentMethods: PaymentMethodConfig[];
  deliveryZones: DeliveryZone[];
  faqs: FaqItem[];
  supportTickets: SupportTicket[];
  campaigns: Campaign[];
  settingsHistory: SettingsHistoryEntry[];
  admins: AdminUserSummary[];
  categories?: Category[];
  activityLogs?: Array<{
    id: number;
    actor_name: string;
    actor_role: string;
    action: string;
    target_type: string;
    target_id: string;
    details: string;
    created_at: string;
  }>;
  sysHealth?: {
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
  } | null;
  onReloadHealth?: () => void;
  onReload: (silent?: boolean) => Promise<void>;
  onRefreshBootstrap: () => void;
  onUserUpdated?: (user: User) => void;
  onNotify: (msg: string) => void;
  onBack: () => void;
  onJumpTab?: (tab: 'banners' | 'coupons' | 'overview') => void;
}

const SECTION_META: Array<{
  id: SettingsSectionId;
  label: string;
  description: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'general',
    label: '1. General Settings',
    description: 'Marketplace name, tagline, currency, default language, timezone & maintenance mode',
    keywords: 'general name tagline description bdt currency language bangla english timezone maintenance announcements',
    icon: Globe,
  },
  {
    id: 'branding',
    label: '2. Website Branding',
    description: 'Theme mode (light/dark), brand palette colors, font family, header & footer copy',
    keywords: 'branding theme dark light color primary secondary accent font header footer',
    icon: Palette,
  },
  {
    id: 'logo_favicon',
    label: '3. Logo & Favicon',
    description: 'Upload and preview custom marketplace header logo and browser tab favicon',
    keywords: 'logo favicon icon brand image upload',
    icon: ImageIcon,
  },
  {
    id: 'seo',
    label: '4. SEO & Search Engine Settings',
    description: 'Meta title, meta description, keywords, OpenGraph share image & search indexing rules',
    keywords: 'seo meta title description keywords og image social card robots index noindex google',
    icon: Search,
  },
  {
    id: 'domain_canonical',
    label: '5. Domain & Canonical Settings',
    description: 'Primary domain, canonical base URL, dynamic sitemap.xml & robots.txt configuration',
    keywords: 'domain canonical url vercel custom domain sitemap robots ssl https',
    icon: Link2,
  },
  {
    id: 'homepage',
    label: '6. Homepage Management',
    description: 'Hero deal banner, CTA buttons, section visibility/ordering, nav menu & campaigns',
    keywords: 'homepage hero deal cta sections reorder navigation links banners campaigns',
    icon: LayoutTemplate,
  },
  {
    id: 'products',
    label: '7. Product Settings',
    description: 'Seller upload toggle, mandatory admin approval, max gallery images & low-stock alerts',
    keywords: 'product upload approval images low stock inventory threshold',
    icon: ShoppingBag,
  },
  {
    id: 'categories',
    label: '8. Category Management',
    description: 'Create, edit, sort, toggle visibility/featured flags, and remove storefront categories',
    keywords: 'category categories tree parent slug sort visible featured',
    icon: FolderTree,
  },
  {
    id: 'sellers',
    label: '9. Seller Management',
    description: 'Vendor onboarding, auto-approval, verification badge, store limits & payout policies',
    keywords: 'seller vendor registration approval verification badge withdrawal max products terms policy',
    icon: StoreIcon,
  },
  {
    id: 'commissions',
    label: '10. Commission Settings',
    description: 'Global marketplace commission rate (%) and net/gross calculation method',
    keywords: 'commission rate percentage platform fee calculation deduction seller earnings',
    icon: Percent,
  },
  {
    id: 'orders',
    label: '11. Order Management Settings',
    description: 'Customer cancellation rules, min/max BDT order limits, return window & invoice notes',
    keywords: 'order cancel min max amount return refund window invoice header footer tax vat',
    icon: Receipt,
  },
  {
    id: 'payments',
    label: '12. Payment Settings',
    description: 'Manual bKash, Nagad, Rocket, Bank Transfer, COD & transaction proof workflow',
    keywords: 'payment bkash nagad rocket bank cod manual transaction trxid verification receipt',
    icon: CreditCard,
  },
  {
    id: 'delivery',
    label: '13. Delivery Settings',
    description: '64-district Bangladesh zones, standard/express charges, courier partners & free shipping',
    keywords: 'delivery shipping division zone charge express courier tracking free threshold',
    icon: Truck,
  },
  {
    id: 'customers',
    label: '14. Customer Account Settings',
    description: 'Customer signups, guest checkout, loyalty points earning/redemption & referral bonus',
    keywords: 'customer registration guest checkout loyalty points referral bonus redeem',
    icon: Users,
  },
  {
    id: 'ai_support',
    label: '15. AI Support Settings',
    description: 'NEXORA AI assistant flags, Bangla/Banglish welcome, voice, support channels & FAQs',
    keywords: 'ai support assistant bangla english banglish voice contact whatsapp hotline faq tickets',
    icon: Bot,
  },
  {
    id: 'notifications',
    label: '16. Notification Settings',
    description: 'In-app admin/seller alert triggers and optional external email/SMS flags',
    keywords: 'notifications alerts order seller bkash ticket low stock email sms smtp',
    icon: Bell,
  },
  {
    id: 'security',
    label: '17. Security Settings',
    description: '3-factor Admin email/password/passcode rotation, session expiry, revocation & RBAC',
    keywords: 'security session hours passcode password email revoke rbac admin roles team',
    icon: Lock,
  },
  {
    id: 'database_backup',
    label: '18. Database & Backup Settings',
    description: 'JSON database snapshot export/restore, factory default reset & config change history',
    keywords: 'database backup export restore json snapshot reset history',
    icon: Database,
  },
  {
    id: 'activity_logs',
    label: '19. Activity Logs',
    description: 'Real-time audit trail of admin, seller, order, payment & security actions',
    keywords: 'activity audit logs security trail actor action details',
    icon: Activity,
  },
  {
    id: 'system_health',
    label: '20. System Health',
    description: 'Live database latency, migration status, storage mode, runtime & diagnostics',
    keywords: 'system health status postgres database latency migration storage gemini runtime',
    icon: Server,
  },
];

const SECTION_KEYS: Record<SettingsSectionId, Array<keyof SiteSettings>> = {
  general: [
    'site_name',
    'site_tagline',
    'site_description',
    'currency_code',
    'currency_symbol',
    'default_language',
    'timezone',
    'maintenance_mode',
    'maintenance_message',
    'announcements',
    'promo_banner_text',
  ],
  branding: [
    'theme_mode',
    'primary_color',
    'secondary_color',
    'accent_color',
    'bg_color',
    'font_family',
    'header_config',
    'footer_config',
  ],
  logo_favicon: ['site_logo_url', 'site_favicon_url'],
  seo: ['seo_meta_title', 'seo_meta_description', 'seo_keywords', 'seo_og_image_url', 'seo_robots_index'],
  domain_canonical: ['site_domain', 'canonical_base_url'],
  homepage: [
    'hero_deal_product_slug',
    'hero_cta_primary_label',
    'hero_cta_secondary_label',
    'hero_show_featured_deal',
    'homepage_sections',
    'popular_categories_enabled',
    'popular_categories_auto_rank',
    'popular_categories_limit',
    'nav_links',
  ],
  products: [
    'seller_product_upload_enabled',
    'product_require_admin_approval',
    'product_max_images',
    'product_low_stock_threshold',
  ],
  categories: ['popular_categories_enabled', 'popular_categories_auto_rank', 'popular_categories_limit'],
  sellers: [
    'seller_registration_enabled',
    'seller_auto_approve',
    'seller_require_verification_badge',
    'seller_min_withdrawal',
    'seller_max_products',
    'seller_payout_rules',
    'seller_store_policy',
    'seller_terms',
  ],
  commissions: ['platform_commission_rate', 'commission_calculation_mode'],
  orders: [
    'order_allow_customer_cancel',
    'order_min_amount',
    'order_max_amount',
    'order_return_window_days',
    'order_return_policy',
    'invoice_header_note',
    'invoice_footer_note',
    'invoice_show_tax',
  ],
  payments: ['bkash_merchant_number', 'payment_receipt_upload_enabled'],
  delivery: ['return_shipping_policy', 'free_shipping_promo_enabled', 'free_shipping_promo_min'],
  customers: [
    'allow_customer_registration',
    'allow_guest_checkout',
    'loyalty_enabled',
    'loyalty_points_per_100_bdt',
    'loyalty_point_value_bdt',
    'loyalty_max_redeem_percent',
    'referral_bonus_points',
  ],
  ai_support: [
    'ai_assistant_enabled',
    'ai_text_enabled',
    'ai_voice_enabled',
    'ai_default_language',
    'ai_reasoning_mode',
    'ai_cache_enabled',
    'ai_voice_auto_read_default',
    'ai_response_tone',
    'ai_auto_escalate_disputes',
    'ai_welcome_message_en',
    'ai_welcome_message_bn',
    'support_phone',
    'support_email',
    'whatsapp_number',
    'facebook_page',
    'messenger_link',
    'telegram_link',
    'site_address',
    'business_hours',
    'live_support_enabled',
    'contact_page_intro',
  ],
  notifications: [
    'notify_new_order',
    'notify_new_seller',
    'notify_payment_submitted',
    'notify_support_ticket',
    'notify_low_stock',
    'notify_seller_approval',
    'external_email_enabled',
    'external_sms_enabled',
  ],
  security: ['admin_session_hours', 'admin_require_confirm_critical'],
  database_backup: [],
  activity_logs: [],
  system_health: [],
};

export function AdminSettingsCenter({
  currentUser,
  settings,
  paymentMethods,
  deliveryZones,
  faqs,
  supportTickets,
  campaigns,
  settingsHistory,
  admins,
  categories = [],
  activityLogs = [],
  sysHealth,
  onReloadHealth,
  onReload,
  onRefreshBootstrap,
  onUserUpdated,
  onNotify,
  onBack,
  onJumpTab,
}: AdminSettingsCenterProps) {
  const [activeSection, setActiveSection] = useState<SettingsSectionId>('general');
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState<SiteSettings>(() => ({ ...settings }));
  const [saving, setSaving] = useState(false);
  const [uploadingAsset, setUploadingAsset] = useState<'logo' | 'favicon' | null>(null);
  const [lastSavedState, setLastSavedState] = useState<'synced' | 'saved' | 'published'>('synced');
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [pendingSwitchSection, setPendingSwitchSection] = useState<SettingsSectionId | null>(null);
  const [resetConfirmKeys, setResetConfirmKeys] = useState<string[] | 'all' | null>(null);

  // Payment Methods local edit state
  const [pmEdits, setPmEdits] = useState<Record<number, PaymentMethodConfig>>({});
  const [savingPmId, setSavingPmId] = useState<number | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreConfirm, setRestoreConfirm] = useState<{ fileName: string; snapshot: unknown } | null>(null);

  // Delivery Zone edit / add state
  const [dzEdits, setDzEdits] = useState<Record<number, DeliveryZone>>({});
  const [savingDzId, setSavingDzId] = useState<number | null>(null);
  const [newZoneDiv, setNewZoneDiv] = useState('');
  const [newZoneStd, setNewZoneStd] = useState('120');
  const [newZoneExp, setNewZoneExp] = useState('200');
  const [newZoneThr, setNewZoneThr] = useState('5000');
  const [newZoneDays, setNewZoneDays] = useState('2-4 business days');
  const [newZoneCourier, setNewZoneCourier] = useState('Steadfast Courier');

  // FAQ form state
  const [faqCategory, setFaqCategory] = useState('Orders & Delivery');
  const [faqQuestion, setFaqQuestion] = useState('');
  const [faqAnswer, setFaqAnswer] = useState('');

  // Support ticket reply state
  const [ticketReplies, setTicketReplies] = useState<Record<number, { status: SupportTicket['status']; reply: string }>>({});

  // Campaign form state
  const [campTitle, setCampTitle] = useState('');
  const [campSubtitle, setCampSubtitle] = useState('');
  const [campBadge, setCampBadge] = useState('LIMITED DEAL');
  const [campDiscount, setCampDiscount] = useState('Up to 25% Off');
  const [campFlag, setCampFlag] = useState('flash');
  const [campStart, setCampStart] = useState('');
  const [campEnd, setCampEnd] = useState('');

  // New Admin form state
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPass, setNewAdminPass] = useState('');
  const [newAdminPasscode, setNewAdminPasscode] = useState('');
  const [newAdminLabel, setNewAdminLabel] = useState('Operations Admin');
  const [newAdminPerms, setNewAdminPerms] = useState<string[]>(() => [...ADMIN_ROLE_PRESETS['Operations Admin']]);
  const [roleEdits, setRoleEdits] = useState<Record<number, string>>({});
  const [permEdits, setPermEdits] = useState<Record<number, string[]>>({});

  // Self-service Admin Account & Security state
  const [securityInfo, setSecurityInfo] = useState<AdminSecuritySummary | null>(null);
  const [secName, setSecName] = useState(() => currentUser?.name || '');
  const [secEmail, setSecEmail] = useState(() => currentUser?.email || '');
  const [secPhone, setSecPhone] = useState(() => currentUser?.phone || '');
  const [secDivision, setSecDivision] = useState(() => currentUser?.division || 'Dhaka');
  const [secProfilePw, setSecProfilePw] = useState('');
  const [secProfileBusy, setSecProfileBusy] = useState(false);

  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confPw, setConfPw] = useState('');
  const [showSecPw, setShowSecPw] = useState(false);
  const [secPwBusy, setSecPwBusy] = useState(false);

  const [passcodeCurPw, setPasscodeCurPw] = useState('');
  const [newPasscodeVal, setNewPasscodeVal] = useState('');
  const [confPasscodeVal, setConfPasscodeVal] = useState('');
  const [showNewPasscodeVal, setShowNewPasscodeVal] = useState(false);
  const [secPasscodeBusy, setSecPasscodeBusy] = useState(false);
  const [revokeBusy, setRevokeBusy] = useState(false);

  // Category Management module state
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [newCatParentId, setNewCatParentId] = useState('');
  const [editingCatId, setEditingCatId] = useState<number | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatDesc, setEditCatDesc] = useState('');
  const [editCatSortOrder, setEditCatSortOrder] = useState('0');
  const [editCatIconName, setEditCatIconName] = useState('Package');
  const [editCatImageUrl, setEditCatImageUrl] = useState('');
  const [catBusy, setCatBusy] = useState(false);

  // Activity Logs filter state
  const [logSearch, setLogSearch] = useState('');
  const [logRoleFilter, setLogRoleFilter] = useState<'all' | 'admin' | 'seller' | 'customer' | 'system'>('all');

  useEffect(() => {
    setDraft({ ...settings });
  }, [settings]);

  useEffect(() => {
    if (currentUser) {
      setSecName(currentUser.name || '');
      setSecEmail(currentUser.email || '');
      setSecPhone(currentUser.phone || '');
      setSecDivision(currentUser.division || 'Dhaka');
    }
  }, [currentUser]);

  useEffect(() => {
    if (activeSection !== 'security') return;
    let active = true;
    apiFetch<{ user: User; security: AdminSecuritySummary }>('/admin/security/me')
      .then((res) => {
        if (!active) return;
        setSecurityInfo(res.security);
      })
      .catch(() => {
        // ignore transient fetch errors
      });
    return () => {
      active = false;
    };
  }, [activeSection]);

  useEffect(() => {
    const pmMap: Record<number, PaymentMethodConfig> = {};
    for (const pm of paymentMethods) pmMap[pm.id] = { ...pm };
    setPmEdits(pmMap);
  }, [paymentMethods]);

  useEffect(() => {
    const dzMap: Record<number, DeliveryZone> = {};
    for (const dz of deliveryZones) dzMap[dz.id] = { ...dz };
    setDzEdits(dzMap);
  }, [deliveryZones]);

  useEffect(() => {
    const tMap: Record<number, { status: SupportTicket['status']; reply: string }> = {};
    for (const t of supportTickets) {
      tMap[t.id] = { status: t.status, reply: t.admin_reply || '' };
    }
    setTicketReplies(tMap);
  }, [supportTickets]);

  useEffect(() => {
    const rMap: Record<number, string> = {};
    const pMap: Record<number, string[]> = {};
    for (const a of admins) {
      rMap[a.id] = a.admin_label || 'Admin';
      pMap[a.id] = Array.isArray(a.admin_permissions) && a.admin_permissions.length > 0
        ? [...a.admin_permissions]
        : [...(ADMIN_ROLE_PRESETS[a.admin_label] || ['orders'])];
    }
    setRoleEdits(rMap);
    setPermEdits(pMap);
  }, [admins]);

  const dirtyKeys = useMemo(() => {
    const keys = new Set([...Object.keys(settings), ...Object.keys(draft)]) as Set<keyof SiteSettings>;
    const changed: Array<keyof SiteSettings> = [];
    for (const k of keys) {
      if (JSON.stringify(draft[k]) !== JSON.stringify(settings[k])) {
        changed.push(k);
      }
    }
    return changed;
  }, [draft, settings]);

  const hasUnsavedChanges = dirtyKeys.length > 0;

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasUnsavedChanges]);

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return SECTION_META;
    return SECTION_META.filter(
      (s) =>
        s.label.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.keywords.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const setField = <K extends keyof SiteSettings>(key: K, val: SiteSettings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: val }));
  };

  const saveKeys = async (keysToSave: Array<keyof SiteSettings>, label = 'Settings saved and published live.') => {
    const payload: Record<string, unknown> = {};
    for (const k of keysToSave) {
      if (draft[k] !== undefined) {
        payload[k] = draft[k];
      }
    }
    if (Object.keys(payload).length === 0) {
      onNotify('No changes to save in this section.');
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setLastSavedState('published');
      onNotify(label);
      await onReload(true);
      onRefreshBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAll = async () => {
    const keys = dirtyKeys.length > 0 ? dirtyKeys : SECTION_KEYS[activeSection];
    await saveKeys(keys, 'All website changes saved and published live.');
  };

  const handleRequestSectionChange = (nextId: SettingsSectionId) => {
    if (nextId === activeSection) return;
    const currentKeys = SECTION_KEYS[activeSection];
    const hasCurrentDirty = dirtyKeys.some((k) => currentKeys.includes(k));
    if (hasCurrentDirty) {
      setPendingSwitchSection(nextId);
      return;
    }
    setActiveSection(nextId);
  };

  const handleAssetUpload = async (file: File | undefined, target: 'logo' | 'favicon') => {
    if (!file) return;
    if (file.size > 500 * 1024) {
      onNotify('Image file must be under 500 KB.');
      return;
    }
    setUploadingAsset(target);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read file.'));
        reader.readAsDataURL(file);
      });
      const res = await apiFetch<{ url: string }>('/admin/upload-asset', {
        method: 'POST',
        body: JSON.stringify({ filename: file.name, dataUrl }),
      });
      if (target === 'logo') setField('site_logo_url', res.url);
      else setField('site_favicon_url', res.url);
      onNotify(`${target === 'logo' ? 'Logo' : 'Favicon'} uploaded. Click Save Changes to publish.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Asset upload failed.');
    } finally {
      setUploadingAsset(null);
    }
  };

  const handleResetConfirm = async () => {
    if (!resetConfirmKeys) return;
    setSaving(true);
    try {
      await apiFetch('/admin/settings/reset', {
        method: 'POST',
        body: JSON.stringify(resetConfirmKeys === 'all' ? {} : { keys: resetConfirmKeys }),
      });
      setResetConfirmKeys(null);
      setLastSavedState('saved');
      onNotify(resetConfirmKeys === 'all' ? 'All settings restored to NEXORA defaults.' : 'Section restored to defaults.');
      await onReload(true);
      onRefreshBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to reset settings.');
    } finally {
      setSaving(false);
    }
  };

  const headerCfg: HeaderConfig = draft.header_config || {
    show_announcements: true,
    show_category_bar: true,
    show_seller_cta: true,
    sticky_header: true,
  };
  const footerCfg: FooterConfig = draft.footer_config || {
    about_text: '',
    copyright_text: '',
    show_social_links: true,
    show_payment_badges: true,
  };
  const homepageSections: HomepageSectionConfig[] = draft.homepage_sections || [];
  const navLinks: NavLinkConfig[] = draft.nav_links || [];

  const moveHomepageSection = (index: number, dir: -1 | 1) => {
    const nextIdx = index + dir;
    if (nextIdx < 0 || nextIdx >= homepageSections.length) return;
    const copy = [...homepageSections];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, item);
    setField('homepage_sections', copy);
  };

  const moveNavLink = (index: number, dir: -1 | 1) => {
    const nextIdx = index + dir;
    if (nextIdx < 0 || nextIdx >= navLinks.length) return;
    const copy = [...navLinks];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, item);
    setField('nav_links', copy);
  };

  const activeMeta = SECTION_META.find((s) => s.id === activeSection)!;

  return (
    <div className="space-y-5">
      {/* Top Control Bar */}
      <div className="bg-white border border-[#E4E7EC] rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-2 rounded-xl border border-[#E4E7EC] text-xs font-semibold text-[#101828] hover:border-[#1746A2] hover:text-[#1746A2] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="font-display font-bold text-lg text-[#0B1F3A] truncate">Website Settings & Control Center</h2>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#475467]">
                <span
                  className={`w-2 h-2 rounded-full ${
                    hasUnsavedChanges ? 'bg-amber-500' : lastSavedState === 'published' ? 'bg-emerald-600' : 'bg-[#1746A2]'
                  }`}
                />
                {hasUnsavedChanges ? `Unsaved (${dirtyKeys.length})` : lastSavedState === 'published' ? 'Published Live' : 'Saved'}
              </span>
            </div>
            <p className="text-xs text-[#667085] truncate">
              Manage branding, appearance, payments, shipping, support, seller rules, and security directly from the database.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPreviewModal(true)}
            className="px-3.5 py-2 rounded-xl border border-[#E4E7EC] text-xs font-semibold text-[#101828] hover:border-[#1746A2] hover:text-[#1746A2] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview Live</span>
          </button>
          <button
            type="button"
            onClick={() => setResetConfirmKeys('all')}
            disabled={saving}
            className="px-3.5 py-2 rounded-xl border border-[#E4E7EC] text-xs font-semibold text-red-600 hover:bg-red-50 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset All</span>
          </button>
          <button
            type="button"
            onClick={handleSaveAll}
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-[#1746A2] text-white text-xs font-semibold hover:bg-[#0B1F3A] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save & Publish All'}</span>
          </button>
        </div>
      </div>

      {/* Unsaved Changes Banner */}
      {hasUnsavedChanges && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-amber-900 font-medium">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              You have {dirtyKeys.length} unsaved setting change{dirtyKeys.length > 1 ? 's' : ''} ({dirtyKeys.slice(0, 3).join(', ')}
              {dirtyKeys.length > 3 ? '...' : ''}). Save to publish updates to the live storefront.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDraft({ ...settings })}
              className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-900 font-semibold cursor-pointer"
            >
              Discard Draft
            </button>
            <button
              type="button"
              onClick={handleSaveAll}
              disabled={saving}
              className="px-3.5 py-1.5 rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer"
            >
              Save & Publish
            </button>
          </div>
        </div>
      )}

      {/* Unsaved Section Switch Confirmation */}
      {pendingSwitchSection && (
        <div className="bg-[#EFF6FF] border border-[#1746A2]/30 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="font-semibold text-[#0B1F3A]">
            Save changes in "{activeMeta.label}" before switching to "{SECTION_META.find((s) => s.id === pendingSwitchSection)?.label}"?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                await saveKeys(SECTION_KEYS[activeSection]);
                setActiveSection(pendingSwitchSection);
                setPendingSwitchSection(null);
              }}
              className="px-3 py-1.5 rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer"
            >
              Save & Switch
            </button>
            <button
              type="button"
              onClick={() => {
                const copy = { ...draft };
                for (const k of SECTION_KEYS[activeSection]) copy[k] = settings[k] as never;
                setDraft(copy);
                setActiveSection(pendingSwitchSection);
                setPendingSwitchSection(null);
              }}
              className="px-3 py-1.5 rounded-lg border border-[#E4E7EC] bg-white text-[#101828] font-semibold cursor-pointer"
            >
              Discard & Switch
            </button>
            <button
              type="button"
              onClick={() => setPendingSwitchSection(null)}
              className="px-2.5 py-1.5 text-[#667085] font-medium cursor-pointer"
            >
              Stay
            </button>
          </div>
        </div>
      )}

      {/* Split Layout: Searchable Settings Sidebar + Content Area */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Settings Sidebar */}
        <aside className="lg:col-span-3 bg-white border border-[#E4E7EC] rounded-2xl p-3 space-y-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#667085] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search settings..."
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#E4E7EC] text-xs focus:outline-none focus:border-[#1746A2]"
            />
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0">
            {filteredSections.map((sec) => {
              const isSelected = activeSection === sec.id;
              const secDirty = dirtyKeys.some((k) => SECTION_KEYS[sec.id].includes(k));
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => handleRequestSectionChange(sec.id)}
                  className={`px-3 py-2.5 rounded-xl text-left text-xs font-semibold flex items-center justify-between gap-2 whitespace-nowrap transition-colors cursor-pointer ${
                    isSelected ? 'bg-[#1746A2] text-white' : 'text-[#344054] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <sec.icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{sec.label}</span>
                  </span>
                  {secDirty && <span className={`w-2 h-2 rounded-full shrink-0 ${isSelected ? 'bg-amber-300' : 'bg-amber-500'}`} />}
                </button>
              );
            })}
            {filteredSections.length === 0 && (
              <p className="text-xs text-[#667085] px-3 py-4 text-center">No matching settings module found.</p>
            )}
          </nav>
        </aside>

        {/* Active Module Workspace */}
        <div className="lg:col-span-9 space-y-5">
          {/* Section Header Card */}
          <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-bold text-base text-[#0B1F3A]">{activeMeta.label}</h3>
              <p className="text-xs text-[#667085] mt-0.5">{activeMeta.description}</p>
            </div>
            {SECTION_KEYS[activeSection].length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setResetConfirmKeys(SECTION_KEYS[activeSection] as string[])}
                  className="px-3 py-1.5 rounded-lg border border-[#E4E7EC] text-xs font-semibold text-[#667085] hover:text-red-600 cursor-pointer"
                >
                  Reset Section
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => saveKeys(SECTION_KEYS[activeSection], `${activeMeta.label} saved and published live.`)}
                  className="px-4 py-1.5 rounded-lg bg-[#1746A2] text-white text-xs font-semibold hover:bg-[#0B1F3A] cursor-pointer disabled:opacity-50"
                >
                  Save Section
                </button>
              </div>
            )}
          </div>

          {/* 1. GENERAL SETTINGS */}
          {activeSection === 'general' && (
            <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#344054] mb-1">Website Name</label>
                  <input
                    value={String(draft.site_name || '')}
                    onChange={(e) => setField('site_name', e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#344054] mb-1">Website Tagline</label>
                  <input
                    value={String(draft.site_tagline || '')}
                    onChange={(e) => setField('site_tagline', e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-sm"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-[#344054] mb-1">Storefront Overview Copy</label>
                  <textarea
                    rows={2}
                    value={String(draft.site_description || '')}
                    onChange={(e) => setField('site_description', e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#344054] mb-1">Currency Code</label>
                    <input
                      value={String(draft.currency_code || 'BDT')}
                      onChange={(e) => setField('currency_code', e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#344054] mb-1">Symbol</label>
                    <input
                      value={String(draft.currency_symbol || '৳')}
                      onChange={(e) => setField('currency_symbol', e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#344054] mb-1">Default Storefront Language</label>
                    <select
                      value={draft.default_language || 'en'}
                      onChange={(e) => setField('default_language', e.target.value as 'en' | 'bn')}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs bg-white"
                    >
                      <option value="en">English (International)</option>
                      <option value="bn">বাংলা / Bangla + English</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#344054] mb-1">Timezone</label>
                    <select
                      value={String(draft.timezone || 'Asia/Dhaka')}
                      onChange={(e) => setField('timezone', e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs bg-white"
                    >
                      <option value="Asia/Dhaka">Asia/Dhaka (BST, UTC+6)</option>
                      <option value="UTC">UTC</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#344054] mb-1">Homepage Promo Strip Text</label>
                  <input
                    value={String(draft.promo_banner_text || '')}
                    onChange={(e) => setField('promo_banner_text', e.target.value)}
                    placeholder="e.g. Eid Super Sale Live Nationwide"
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#344054] mb-1">Top Announcement Ticker (one per line)</label>
                  <textarea
                    rows={2}
                    value={(draft.announcements || []).join('\n')}
                    onChange={(e) => setField('announcements', e.target.value.split('\n'))}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs"
                  />
                </div>
              </div>

              {/* Maintenance Mode */}
              <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] space-y-3">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <p className="text-xs font-bold text-[#0B1F3A]">Maintenance Mode</p>
                    <p className="text-[11px] text-[#667085]">
                      Temporarily shows a maintenance screen to public visitors while Admins remain able to sign in and manage settings.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(draft.maintenance_mode)}
                    onChange={(e) => setField('maintenance_mode', e.target.checked)}
                    className="w-4 h-4 accent-[#1746A2]"
                  />
                </label>
                <div>
                  <label className="block text-[11px] font-semibold text-[#344054] mb-1">Maintenance Message</label>
                  <input
                    value={String(draft.maintenance_message || '')}
                    onChange={(e) => setField('maintenance_message', e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs bg-white"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 2. WEBSITE BRANDING */}
          {activeSection === 'branding' && (
            <div className="space-y-5">
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#344054] mb-1">Theme Mode</label>
                    <select
                      value={draft.theme_mode || 'light'}
                      onChange={(e) => setField('theme_mode', e.target.value as 'light' | 'dark')}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs bg-white"
                    >
                      <option value="light">Light Marketplace</option>
                      <option value="dark">Dark Slate Mode</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#344054] mb-1">Font Family</label>
                    <select
                      value={String(draft.font_family || 'Plus Jakarta Sans')}
                      onChange={(e) => setField('font_family', e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs bg-white"
                    >
                      <option value="Plus Jakarta Sans">Plus Jakarta Sans + Hind Siliguri</option>
                      <option value="Inter">Inter + Hind Siliguri</option>
                      <option value="DM Sans">DM Sans + Noto Sans Bengali</option>
                    </select>
                  </div>
                </div>

                {/* Color Palette Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {(
                    [
                      ['primary_color', 'Primary Brand Color', '#0755E9'],
                      ['secondary_color', 'Secondary Navy Blue', '#071B42'],
                      ['accent_color', 'Accent / Promo Orange', '#F97316'],
                      ['bg_color', 'Light Canvas Background', '#F7F9FD'],
                    ] as const
                  ).map(([key, label, def]) => (
                    <div key={key} className="p-3 rounded-xl border border-[#E4E7EC] bg-[#F8FAFC]">
                      <label className="block text-[11px] font-semibold text-[#344054] mb-2">{label}</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={String(draft[key] || def)}
                          onChange={(e) => setField(key, e.target.value)}
                          className="w-8 h-8 rounded border border-[#E4E7EC] cursor-pointer"
                        />
                        <input
                          value={String(draft[key] || def)}
                          onChange={(e) => setField(key, e.target.value)}
                          className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] bg-white text-xs font-mono"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t border-[#E4E7EC] space-y-4">
                  <h4 className="font-display font-bold text-sm text-[#0B1F3A]">Header &amp; Footer Branding Controls</h4>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    {[
                      ['show_announcements', 'Announcement Bar'],
                      ['show_category_bar', 'Category Strip'],
                      ['show_seller_cta', 'Become a Seller Button'],
                      ['sticky_header', 'Sticky Top Header'],
                    ].map(([k, lbl]) => (
                      <label key={k} className="flex items-center gap-2 p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E4E7EC] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(headerCfg[k as keyof HeaderConfig])}
                          onChange={(e) => setField('header_config', { ...headerCfg, [k]: e.target.checked })}
                          className="accent-[#1746A2]"
                        />
                        <span>{lbl}</span>
                      </label>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-[#344054] mb-1">Footer Brand Summary</label>
                      <textarea
                        rows={2}
                        value={footerCfg.about_text}
                        onChange={(e) => setField('footer_config', { ...footerCfg, about_text: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs"
                      />
                    </div>
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#344054] mb-1">Copyright Line</label>
                        <input
                          value={footerCfg.copyright_text}
                          onChange={(e) => setField('footer_config', { ...footerCfg, copyright_text: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs"
                        />
                      </div>
                      <div className="flex gap-4 text-xs">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={footerCfg.show_social_links !== false}
                            onChange={(e) => setField('footer_config', { ...footerCfg, show_social_links: e.target.checked })}
                            className="accent-[#1746A2]"
                          />
                          <span>Show Social Links</span>
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={footerCfg.show_payment_badges !== false}
                            onChange={(e) => setField('footer_config', { ...footerCfg, show_payment_badges: e.target.checked })}
                            className="accent-[#1746A2]"
                          />
                          <span>Show Payment Badges</span>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 3. LOGO & FAVICON */}
          {activeSection === 'logo_favicon' && (
            <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-5 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="font-bold text-[#0B1F3A]">Marketplace Header Logo</p>
                    {draft.site_logo_url && (
                      <button
                        type="button"
                        onClick={() => setField('site_logo_url', '')}
                        className="text-rose-600 hover:underline cursor-pointer"
                      >
                        Reset to Wordmark
                      </button>
                    )}
                  </div>
                  <div className="h-20 rounded-xl bg-white border border-[#E4E7EC] flex items-center justify-center p-3">
                    {draft.site_logo_url ? (
                      <img src={String(draft.site_logo_url)} alt="Site Logo Preview" className="max-h-14 object-contain" />
                    ) : (
                      <span style={{ color: String(draft.primary_color || '#0755E9') }} className="font-display font-extrabold text-2xl tracking-tight">
                        {draft.site_name || 'NEXORA'}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={String(draft.site_logo_url || '')}
                      onChange={(e) => setField('site_logo_url', e.target.value)}
                      placeholder="/uploads/... or https://... (blank = NEXORA wordmark)"
                      className="flex-1 px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white"
                    />
                    <label className="px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:border-[#1746A2] shrink-0">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingAsset === 'logo' ? '...' : 'Upload'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => handleAssetUpload(e.target.files?.[0], 'logo')}
                      />
                    </label>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="font-bold text-[#0B1F3A]">Browser Favicon Icon</p>
                    <button
                      type="button"
                      onClick={() => setField('site_favicon_url', '/favicon.ico')}
                      className="text-[#1746A2] hover:underline cursor-pointer"
                    >
                      Use Default /favicon.ico
                    </button>
                  </div>
                  <div className="h-20 rounded-xl bg-white border border-[#E4E7EC] flex items-center justify-center gap-3 p-3">
                    <img
                      src={String(draft.site_favicon_url || '/favicon.ico')}
                      alt="Favicon Preview"
                      className="w-10 h-10 rounded-lg border border-[#E4E7EC] object-contain p-1"
                    />
                    <div className="text-left">
                      <p className="font-semibold text-[#0B1F3A]">{draft.seo_meta_title || `${draft.site_name || 'NEXORA'} – Storefront`}</p>
                      <p className="text-[11px] text-[#667085] font-mono">{draft.site_favicon_url || '/favicon.ico'}</p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={String(draft.site_favicon_url || '')}
                      onChange={(e) => setField('site_favicon_url', e.target.value)}
                      placeholder="/favicon.ico or /uploads/..."
                      className="flex-1 px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white"
                    />
                    <label className="px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:border-[#1746A2] shrink-0">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingAsset === 'favicon' ? '...' : 'Upload'}</span>
                      <input
                        type="file"
                        accept="image/png,image/x-icon,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => handleAssetUpload(e.target.files?.[0], 'favicon')}
                      />
                    </label>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 4. SEO & SEARCH ENGINE SETTINGS */}
          {activeSection === 'seo' && (
            <div className="space-y-5 text-xs">
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="md:col-span-2">
                    <label className="block font-semibold text-[#344054] mb-1">Homepage Meta Title (leave empty for NEXORA default)</label>
                    <input
                      value={String(draft.seo_meta_title || '')}
                      onChange={(e) => setField('seo_meta_title', e.target.value)}
                      placeholder="NEXORA – Bangladesh Multi-Vendor Marketplace"
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block font-semibold text-[#344054] mb-1">Homepage Meta Description (up to 165 chars recommended)</label>
                    <textarea
                      rows={2}
                      value={String(draft.seo_meta_description || '')}
                      onChange={(e) => setField('seo_meta_description', e.target.value)}
                      placeholder="Shop verified electronics, fashion, and lifestyle products in Bangladesh with NEXORA..."
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">Meta Keywords</label>
                    <input
                      value={String(draft.seo_keywords || '')}
                      onChange={(e) => setField('seo_keywords', e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">Default OpenGraph Social Share Image URL</label>
                    <input
                      value={String(draft.seo_og_image_url || '')}
                      onChange={(e) => setField('seo_og_image_url', e.target.value)}
                      placeholder="/nexora-icon-512.png or https://..."
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]"
                    />
                  </div>
                </div>

                <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] cursor-pointer">
                  <div>
                    <p className="font-bold text-[#0B1F3A]">Allow Search Engine Indexing (robots: index, follow)</p>
                    <p className="text-[11px] text-[#667085]">
                      Turn off only when staging/privatizing the entire storefront; private routes (/admin, /seller, /checkout) are always noindex.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.seo_robots_index !== false}
                    onChange={(e) => setField('seo_robots_index', e.target.checked)}
                    className="w-4 h-4 accent-[#1746A2]"
                  />
                </label>

                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#667085]">Google SERP Preview</p>
                  <p className="text-[11px] text-emerald-700 font-mono">
                    {(String(draft.canonical_base_url || '').trim() || `https://${draft.site_domain || 'nexora-multi-vendor-marketplace-1-1.vercel.app'}`).replace(/\/+$/, '')}/
                  </p>
                  <p className="text-sm font-bold text-[#1746A2]">
                    {String(draft.seo_meta_title || '').trim() || `${draft.site_name || 'NEXORA'} – Bangladesh Multi-Vendor Marketplace`}
                  </p>
                  <p className="text-xs text-[#475467]">
                    {String(draft.seo_meta_description || '').trim() ||
                      'Shop verified electronics, fashion, and lifestyle products in Bangladesh with NEXORA. Discover trusted sellers, competitive prices, and convenient payment options.'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* 5. DOMAIN & CANONICAL SETTINGS */}
          {activeSection === 'domain_canonical' && (
            <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Primary Display Domain</label>
                  <input
                    value={String(draft.site_domain || '')}
                    onChange={(e) => setField('site_domain', e.target.value)}
                    placeholder="nexora-multi-vendor-marketplace-1-1.vercel.app"
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Canonical Base URL (HTTPS custom domain override, optional)</label>
                  <input
                    value={String(draft.canonical_base_url || '')}
                    onChange={(e) => setField('canonical_base_url', e.target.value)}
                    placeholder="https://nexora-multi-vendor-marketplace-1-1.vercel.app"
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] font-mono"
                  />
                </div>
              </div>
              <div className="p-4 rounded-xl bg-[#EFF6FF] border border-[#1746A2]/20 space-y-2 text-[#0B1F3A]">
                <p className="font-bold">Live Crawler Endpoints &amp; Domain Protection</p>
                <p className="text-[#475467]">
                  Localhost, preview branches, and HTTP origins are automatically rejected to prevent canonical URL poisoning.
                </p>
                <div className="flex flex-wrap gap-3 pt-1">
                  <a href="/sitemap.xml" target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-lg bg-white border border-[#DCE5F5] text-[#1746A2] font-semibold hover:underline">
                    Inspect /sitemap.xml
                  </a>
                  <a href="/robots.txt" target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-lg bg-white border border-[#DCE5F5] text-[#1746A2] font-semibold hover:underline">
                    Inspect /robots.txt
                  </a>
                </div>
              </div>
            </div>
          )}

          {/* 6. HOMEPAGE MANAGEMENT */}
          {activeSection === 'homepage' && (
            <div className="space-y-5 text-xs">
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">Deal of the Day Product Slug</label>
                    <input
                      value={String(draft.hero_deal_product_slug || '')}
                      onChange={(e) => setField('hero_deal_product_slug', e.target.value)}
                      placeholder="auto-pick highest discount if empty"
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">Hero Primary CTA Text</label>
                    <input
                      value={String(draft.hero_cta_primary_label || 'Shop Now')}
                      onChange={(e) => setField('hero_cta_primary_label', e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">Hero Secondary CTA Text</label>
                    <input
                      value={String(draft.hero_cta_secondary_label || 'Explore Categories')}
                      onChange={(e) => setField('hero_cta_secondary_label', e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]"
                    />
                  </div>
                  <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer self-end">
                    <input
                      type="checkbox"
                      checked={draft.hero_show_featured_deal !== false}
                      onChange={(e) => setField('hero_show_featured_deal', e.target.checked)}
                      className="accent-[#1746A2]"
                    />
                    <span>Show Deals Box</span>
                  </label>
                </div>

                {onJumpTab && (
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E4E7EC]">
                    <button type="button" onClick={() => onJumpTab('banners')} className="px-3 py-1.5 rounded-lg border border-[#E4E7EC] text-[#1746A2] font-semibold cursor-pointer">
                      Manage Hero Banners
                    </button>
                    <button type="button" onClick={() => onJumpTab('coupons')} className="px-3 py-1.5 rounded-lg border border-[#E4E7EC] text-[#1746A2] font-semibold cursor-pointer">
                      Manage Discount Coupons
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 space-y-3">
                  <h4 className="font-display font-bold text-sm text-[#0B1F3A]">Homepage Sections Order &amp; Visibility</h4>
                  <div className="space-y-2">
                    {homepageSections.map((sec, idx) => (
                      <div key={sec.key} className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2 font-semibold text-[#101828] cursor-pointer flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={sec.enabled}
                            onChange={(e) => {
                              const next = [...homepageSections];
                              next[idx] = { ...sec, enabled: e.target.checked };
                              setField('homepage_sections', next);
                            }}
                            className="accent-[#1746A2]"
                          />
                          <input
                            value={sec.label}
                            onChange={(e) => {
                              const next = [...homepageSections];
                              next[idx] = { ...sec, label: e.target.value };
                              setField('homepage_sections', next);
                            }}
                            className="w-full px-2 py-1 rounded border border-[#E4E7EC] bg-white font-semibold"
                          />
                        </label>
                        <div className="flex items-center gap-1">
                          <button type="button" onClick={() => moveHomepageSection(idx, -1)} disabled={idx === 0} className="p-1.5 rounded border border-[#E4E7EC] bg-white disabled:opacity-40 cursor-pointer">
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button type="button" onClick={() => moveHomepageSection(idx, 1)} disabled={idx === homepageSections.length - 1} className="p-1.5 rounded border border-[#E4E7EC] bg-white disabled:opacity-40 cursor-pointer">
                            <ArrowDown className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 space-y-3">
                  <h4 className="font-display font-bold text-sm text-[#0B1F3A]">Header Navigation Links</h4>
                  <div className="space-y-2">
                    {navLinks.map((lnk, idx) => (
                      <div key={lnk.id} className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] flex items-center justify-between gap-2">
                        <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={lnk.enabled}
                            onChange={(e) => {
                              const next = [...navLinks];
                              next[idx] = { ...lnk, enabled: e.target.checked };
                              setField('nav_links', next);
                            }}
                            className="accent-[#1746A2]"
                          />
                          <input
                            value={lnk.label}
                            onChange={(e) => {
                              const next = [...navLinks];
                              next[idx] = { ...lnk, label: e.target.value };
                              setField('nav_links', next);
                            }}
                            className="w-full px-2 py-1 rounded border border-[#E4E7EC] bg-white font-medium"
                          />
                        </label>
                        <div className="flex items-center gap-1 shrink-0">
                          <button type="button" onClick={() => moveNavLink(idx, -1)} disabled={idx === 0} className="p-1 rounded border border-[#E4E7EC] bg-white disabled:opacity-40 cursor-pointer">
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button type="button" onClick={() => moveNavLink(idx, 1)} disabled={idx === navLinks.length - 1} className="p-1 rounded border border-[#E4E7EC] bg-white disabled:opacity-40 cursor-pointer">
                            <ArrowDown className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Scheduled Campaigns CRUD */}
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 space-y-4">
                <h4 className="font-display font-bold text-sm text-[#0B1F3A]">Scheduled Flash Sale &amp; Promotional Campaigns</h4>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiFetch('/admin/campaigns', {
                        method: 'POST',
                        body: JSON.stringify({
                          title: campTitle,
                          subtitle: campSubtitle,
                          badgeText: campBadge,
                          discountLabel: campDiscount,
                          targetFlag: campFlag,
                          startAt: campStart,
                          endAt: campEnd,
                        }),
                      });
                      setCampTitle('');
                      setCampSubtitle('');
                      onNotify('Campaign created.');
                      await onReload(true);
                      onRefreshBootstrap();
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Unable to create campaign.');
                    }
                  }}
                  className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
                >
                  <div className="sm:col-span-2">
                    <label className="block font-semibold mb-1">Campaign Title *</label>
                    <input required value={campTitle} onChange={(e) => setCampTitle(e.target.value)} placeholder="Winter Tech Fest" className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold mb-1">Subtitle</label>
                    <input value={campSubtitle} onChange={(e) => setCampSubtitle(e.target.value)} placeholder="Verified gadgets & lifestyle deals" className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Discount Label</label>
                    <input value={campDiscount} onChange={(e) => setCampDiscount(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Target Flag</label>
                    <select value={campFlag} onChange={(e) => setCampFlag(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white">
                      <option value="flash">Flash Sale</option>
                      <option value="special">Special Offers</option>
                      <option value="featured">Featured</option>
                      <option value="new">New Arrivals</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold mb-1">Start Date/Time</label>
                    <input type="datetime-local" value={campStart} onChange={(e) => setCampStart(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold mb-1">End Date/Time</label>
                    <input type="datetime-local" value={campEnd} onChange={(e) => setCampEnd(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                  </div>
                  <button type="submit" className="sm:col-span-2 py-2 px-4 rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer">
                    + Launch Campaign
                  </button>
                </form>

                <div className="space-y-2">
                  {campaigns.map((cp) => (
                    <div key={cp.id} className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-[#0B1F3A]">{cp.title} · <span className="text-[#1746A2]">{cp.discount_label}</span></p>
                        <p className="text-[#667085]">{cp.subtitle || `Targets ${cp.target_flag} catalog`}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/admin/campaigns/${cp.id}`, {
                              method: 'PUT',
                              body: JSON.stringify({ isActive: cp.is_active === 0 }),
                            });
                            await onReload(true);
                            onRefreshBootstrap();
                          }}
                          className="px-3 py-1 rounded border border-[#E4E7EC] bg-white font-semibold cursor-pointer"
                        >
                          {cp.is_active ? 'Active' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/admin/campaigns/${cp.id}`, { method: 'DELETE' });
                            onNotify('Campaign deleted.');
                            await onReload(true);
                            onRefreshBootstrap();
                          }}
                          className="text-red-600 hover:underline cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 7. PRODUCT SETTINGS */}
          {activeSection === 'products' && (
            <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-center gap-2.5 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.seller_product_upload_enabled !== false}
                    onChange={(e) => setField('seller_product_upload_enabled', e.target.checked)}
                    className="accent-[#1746A2]"
                  />
                  <span>Allow Authorized Sellers to Upload Products</span>
                </label>
                <label className="flex items-center gap-2.5 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.product_require_admin_approval !== false}
                    onChange={(e) => setField('product_require_admin_approval', e.target.checked)}
                    className="accent-[#1746A2]"
                  />
                  <span>Require Mandatory Admin Approval Before Publishing</span>
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Max Gallery Images Per Product</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={Number(draft.product_max_images ?? 6)}
                    onChange={(e) => setField('product_max_images', Math.min(12, Math.max(1, Number(e.target.value) || 6)))}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Low Stock Alert Threshold (Units)</label>
                  <input
                    type="number"
                    min={0}
                    value={Number(draft.product_low_stock_threshold ?? 5)}
                    onChange={(e) => setField('product_low_stock_threshold', Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 8. CATEGORY MANAGEMENT */}
          {activeSection === 'categories' && (
            <div className="space-y-5 text-xs">
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="font-bold text-[#0B1F3A]">Homepage Popular Categories (Top 10)</p>
                  <p className="text-[#667085] mt-0.5">
                    Dynamically ranks visible categories by active, approved &amp; published products descending.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 font-semibold text-[#101828] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.popular_categories_enabled !== false}
                      onChange={(e) => setField('popular_categories_enabled', e.target.checked)}
                      className="accent-[#1746A2]"
                    />
                    <span>Enable Section</span>
                  </label>
                  <label className="inline-flex items-center gap-2 font-semibold text-[#101828] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.popular_categories_auto_rank !== false}
                      disabled={draft.popular_categories_enabled === false}
                      onChange={(e) => setField('popular_categories_auto_rank', e.target.checked)}
                      className="accent-[#1746A2]"
                    />
                    <span>Automatic Ranking</span>
                  </label>
                </div>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setCatBusy(true);
                  try {
                    await apiFetch('/admin/categories', {
                      method: 'POST',
                      body: JSON.stringify({
                        name: newCatName.trim(),
                        description: newCatDesc.trim(),
                        parentId: newCatParentId ? Number(newCatParentId) : null,
                      }),
                    });
                    setNewCatName('');
                    setNewCatDesc('');
                    setNewCatParentId('');
                    onNotify('Storefront category added.');
                    await onReload(true);
                    onRefreshBootstrap();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Unable to create category.');
                  } finally {
                    setCatBusy(false);
                  }
                }}
                className="bg-white border border-[#E4E7EC] rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
              >
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">Category Name *</label>
                  <input required value={newCatName} onChange={(e) => setNewCatName(e.target.value)} placeholder="e.g. Smart Home Devices" className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">Description</label>
                  <input value={newCatDesc} onChange={(e) => setNewCatDesc(e.target.value)} placeholder="SEO & catalog description" className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Parent Category</label>
                  <select value={newCatParentId} onChange={(e) => setNewCatParentId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white">
                    <option value="">Top Level</option>
                    {categories.filter((c) => !c.parent_id).map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <button type="submit" disabled={catBusy} className="py-2 px-3 rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer disabled:opacity-50">
                  + Add Category
                </button>
              </form>

              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 space-y-2.5">
                <p className="font-bold text-[#0B1F3A]">Marketplace Categories ({categories.length})</p>
                {categories.length === 0 ? (
                  <p className="text-[#667085] py-4">No categories available.</p>
                ) : (
                  <div className="divide-y divide-[#E4E7EC]">
                    {categories.map((c) => (
                      <div key={c.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                        {editingCatId === c.id ? (
                          <div className="flex-1 flex flex-wrap items-center gap-2">
                            <input value={editCatName} onChange={(e) => setEditCatName(e.target.value)} className="px-2.5 py-1.5 rounded border border-[#E4E7EC] font-semibold" />
                            <input value={editCatDesc} onChange={(e) => setEditCatDesc(e.target.value)} placeholder="Description" className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded border border-[#E4E7EC]" />
                            <input value={editCatIconName} onChange={(e) => setEditCatIconName(e.target.value)} placeholder="Icon (e.g. Cpu)" className="w-28 px-2.5 py-1.5 rounded border border-[#E4E7EC]" />
                            <input value={editCatImageUrl} onChange={(e) => setEditCatImageUrl(e.target.value)} placeholder="Image URL (optional)" className="w-44 px-2.5 py-1.5 rounded border border-[#E4E7EC]" />
                            <input type="number" value={editCatSortOrder} onChange={(e) => setEditCatSortOrder(e.target.value)} className="w-16 px-2 py-1.5 rounded border border-[#E4E7EC]" />
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await apiFetch(`/admin/categories/${c.id}`, {
                                    method: 'PUT',
                                    body: JSON.stringify({
                                      name: editCatName.trim(),
                                      description: editCatDesc.trim(),
                                      iconName: editCatIconName.trim() || 'Package',
                                      imageUrl: editCatImageUrl.trim(),
                                      sortOrder: Number(editCatSortOrder) || 0,
                                    }),
                                  });
                                  setEditingCatId(null);
                                  onNotify('Category updated.');
                                  await onReload(true);
                                  onRefreshBootstrap();
                                } catch (err) {
                                  onNotify(err instanceof Error ? err.message : 'Unable to update category.');
                                }
                              }}
                              className="px-3 py-1.5 rounded bg-[#1746A2] text-white font-semibold cursor-pointer"
                            >
                              Save
                            </button>
                            <button type="button" onClick={() => setEditingCatId(null)} className="px-2.5 py-1.5 rounded border border-[#E4E7EC] cursor-pointer">
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="min-w-0">
                              <p className="font-bold text-[#0B1F3A]">
                                {c.name} <span className="font-mono font-normal text-[#667085]">/{c.slug}</span>
                              </p>
                              <p className="text-[#667085] truncate">
                                {c.description || 'No description'} · Icon: {c.icon_name || 'Package'} · Active: {c.active_product_count ?? c.product_count} · Sort #{c.sort_order}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/admin/categories/${c.id}`, {
                                      method: 'PUT',
                                      body: JSON.stringify({ isVisible: c.is_visible === 0 }),
                                    });
                                    onNotify(c.is_visible === 0 ? `"${c.name}" activated.` : `"${c.name}" hidden.`);
                                    await onReload(true);
                                    onRefreshBootstrap();
                                  } catch (err) {
                                    onNotify(err instanceof Error ? err.message : 'Unable to update category visibility.');
                                  }
                                }}
                                className={`px-2.5 py-1 rounded border font-semibold cursor-pointer ${
                                  c.is_visible !== 0 ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-slate-50 border-slate-200 text-slate-500'
                                }`}
                              >
                                {c.is_visible !== 0 ? 'Visible' : 'Hidden'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCatId(c.id);
                                  setEditCatName(c.name);
                                  setEditCatDesc(c.description || '');
                                  setEditCatSortOrder(String(c.sort_order ?? 0));
                                  setEditCatIconName(c.icon_name || 'Package');
                                  setEditCatImageUrl(c.image_url || '');
                                }}
                                className="px-2.5 py-1 rounded border border-[#E4E7EC] text-[#1746A2] font-semibold cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/admin/categories/${c.id}`, { method: 'DELETE' });
                                    onNotify(`Category "${c.name}" deleted.`);
                                    await onReload(true);
                                    onRefreshBootstrap();
                                  } catch (err) {
                                    onNotify(err instanceof Error ? err.message : 'Cannot delete category with assigned products.');
                                  }
                                }}
                                className="text-red-600 hover:underline cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3. PAYMENT METHODS */}
          {activeSection === 'payments' && (
            <div className="space-y-4">
              <div className="bg-[#EFF6FF] border border-[#1746A2]/20 rounded-2xl p-4 text-xs text-[#0B1F3A] space-y-2.5">
                <p>
                  Configure NEXORA&apos;s 5 primary payment methods: <strong>bKash Personal</strong>, <strong>Nagad Personal</strong>, <strong>Rocket Personal</strong>, <strong>Bank Transfer</strong> (all manual verification), and <strong>Cash on Delivery (COD)</strong>. Historical orders keep an immutable snapshot of the receiving account used at checkout.
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1746A2]/15">
                  <div>
                    <p className="font-semibold text-[#0B1F3A]">Customer Payment Proof Mode</p>
                    <p className="text-[11px] text-[#475467]">
                      Default: <strong>Transaction ID only</strong> (screenshot uploads disabled). Enable only if you configure persistent private storage.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const next = !(draft.payment_receipt_upload_enabled === true);
                      setField('payment_receipt_upload_enabled', next);
                      try {
                        await apiFetch('/admin/settings', {
                          method: 'PUT',
                          body: JSON.stringify({ payment_receipt_upload_enabled: next }),
                        });
                        onNotify(next ? 'Payment screenshot uploads enabled.' : 'Transaction ID only mode active (screenshot uploads disabled).');
                        onRefreshBootstrap();
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Unable to update proof mode setting.');
                      }
                    }}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                      draft.payment_receipt_upload_enabled === true
                        ? 'bg-[#1746A2] text-white'
                        : 'bg-white border border-[#1746A2]/30 text-[#1746A2]'
                    }`}
                  >
                    {draft.payment_receipt_upload_enabled === true ? 'Screenshot Upload: ON' : 'Transaction ID Only (Upload OFF)'}
                  </button>
                </div>
              </div>
              {paymentMethods.map((pm) => {
                const edit = pmEdits[pm.id] || pm;
                const isAccountComplete = isManualPaymentConfigured(edit);
                const isBankMethod = pm.code === 'bank';
                const parsedBank = (() => {
                  try {
                    const obj = JSON.parse(edit.bank_details || '{}') as Record<string, string>;
                    return {
                      bankName: obj.bankName || '',
                      branchName: obj.branchName || '',
                      accountTitle: obj.accountTitle || '',
                      accountNumber: obj.accountNumber || '',
                      routingNumber: obj.routingNumber || '',
                    };
                  } catch {
                    return { bankName: '', branchName: '', accountTitle: '', accountNumber: '', routingNumber: '' };
                  }
                })();
                const updateBankField = (field: keyof typeof parsedBank, value: string) => {
                  const next = { ...parsedBank, [field]: value };
                  setPmEdits((prev) => ({ ...prev, [pm.id]: { ...edit, bank_details: JSON.stringify(next) } }));
                };
                return (
                  <div key={pm.id} className="bg-white border border-[#E4E7EC] rounded-2xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono font-bold text-xs uppercase px-2.5 py-1 rounded bg-[#F8FAFC] border border-[#E4E7EC] text-[#1746A2]">
                          {pm.code}
                        </span>
                        <input
                          value={edit.display_name}
                          onChange={(e) =>
                            setPmEdits((prev) => ({ ...prev, [pm.id]: { ...edit, display_name: e.target.value } }))
                          }
                          className="px-3 py-1.5 rounded-lg border border-[#E4E7EC] text-sm font-bold text-[#0B1F3A]"
                        />
                        {edit.payment_type === 'manual' && (
                          <span
                            className={`text-[11px] font-semibold px-2.5 py-1 rounded-md border ${
                              isAccountComplete
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {isAccountComplete ? 'Receiving Account Ready' : 'Incomplete Account — Blocked at Checkout'}
                          </span>
                        )}
                      </div>
                      <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(edit.is_enabled)}
                          onChange={(e) =>
                            setPmEdits((prev) => ({ ...prev, [pm.id]: { ...edit, is_enabled: e.target.checked ? 1 : 0 } }))
                          }
                          className="w-4 h-4 accent-[#1746A2]"
                        />
                        <span>{edit.is_enabled ? 'Enabled at Checkout' : 'Disabled'}</span>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                      <div>
                        <label className="block font-semibold text-[#344054] mb-1">Mode</label>
                        <select
                          value={edit.payment_type}
                          onChange={(e) =>
                            setPmEdits((prev) => ({
                              ...prev,
                              [pm.id]: { ...edit, payment_type: e.target.value as PaymentMethodConfig['payment_type'] },
                            }))
                          }
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white"
                        >
                          <option value="cod">Cash on Delivery</option>
                          <option value="manual">Manual Verification (Personal / Bank)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold text-[#344054] mb-1">
                          {pm.code === 'cod'
                            ? 'Account Number (Not Required)'
                            : isBankMethod
                              ? 'Bank Account Summary / Number'
                              : `${pm.code.toUpperCase()} Personal / Wallet Number`}
                        </label>
                        <input
                          value={edit.merchant_account}
                          onChange={(e) =>
                            setPmEdits((prev) => ({ ...prev, [pm.id]: { ...edit, merchant_account: e.target.value } }))
                          }
                          placeholder={
                            pm.code === 'cod'
                              ? 'Not required for COD'
                              : isBankMethod
                                ? 'e.g. City Bank · A/C 123456789'
                                : 'e.g. 017XXXXXXXX'
                          }
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#344054] mb-1">Account Label & Display Order</label>
                        <div className="flex gap-2">
                          <input
                            value={edit.account_type}
                            onChange={(e) =>
                              setPmEdits((prev) => ({ ...prev, [pm.id]: { ...edit, account_type: e.target.value } }))
                            }
                            className="flex-1 px-3 py-2 rounded-lg border border-[#E4E7EC]"
                          />
                          <input
                            type="number"
                            min={1}
                            value={edit.sort_order}
                            onChange={(e) =>
                              setPmEdits((prev) => ({ ...prev, [pm.id]: { ...edit, sort_order: Number(e.target.value) || 1 } }))
                            }
                            className="w-16 px-2.5 py-2 rounded-lg border border-[#E4E7EC] text-center tabular-nums"
                          />
                        </div>
                      </div>

                      {isBankMethod && (
                        <div className="md:col-span-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC]">
                          <div>
                            <label className="block text-[11px] font-semibold text-[#475467] mb-1">Bank Name</label>
                            <input
                              value={parsedBank.bankName}
                              onChange={(e) => updateBankField('bankName', e.target.value)}
                              placeholder="e.g. City Bank PLC"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#475467] mb-1">Branch Name</label>
                            <input
                              value={parsedBank.branchName}
                              onChange={(e) => updateBankField('branchName', e.target.value)}
                              placeholder="e.g. Gulshan Branch"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#475467] mb-1">Account Title</label>
                            <input
                              value={parsedBank.accountTitle}
                              onChange={(e) => updateBankField('accountTitle', e.target.value)}
                              placeholder="Account Holder Name"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#475467] mb-1">Account Number</label>
                            <input
                              value={parsedBank.accountNumber}
                              onChange={(e) => updateBankField('accountNumber', e.target.value)}
                              placeholder="Account Number"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] bg-white font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#475467] mb-1">Routing Number</label>
                            <input
                              value={parsedBank.routingNumber}
                              onChange={(e) => updateBankField('routingNumber', e.target.value)}
                              placeholder="9-digit Routing"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] bg-white font-mono"
                            />
                          </div>
                        </div>
                      )}

                      <div className="md:col-span-2">
                        <label className="block font-semibold text-[#344054] mb-1">Checkout Instructions Shown to Customers</label>
                        <input
                          value={edit.instructions}
                          onChange={(e) =>
                            setPmEdits((prev) => ({ ...prev, [pm.id]: { ...edit, instructions: e.target.value } }))
                          }
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#344054] mb-1">Verification Rules</label>
                        <input
                          value={edit.verification_rules}
                          onChange={(e) =>
                            setPmEdits((prev) => ({ ...prev, [pm.id]: { ...edit, verification_rules: e.target.value } }))
                          }
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={savingPmId === pm.id}
                        onClick={async () => {
                          setSavingPmId(pm.id);
                          try {
                            await apiFetch(`/admin/payment-methods/${pm.id}`, {
                              method: 'PUT',
                              body: JSON.stringify({
                                displayName: edit.display_name,
                                paymentType: edit.payment_type,
                                isEnabled: Boolean(edit.is_enabled),
                                sortOrder: edit.sort_order,
                                merchantAccount: edit.merchant_account,
                                accountType: edit.account_type,
                                bankDetails: isBankMethod ? parsedBank : undefined,
                                instructions: edit.instructions,
                                verificationRules: edit.verification_rules,
                              }),
                            });
                            onNotify(`${edit.display_name} settings saved and synced.`);
                            await onReload(true);
                            onRefreshBootstrap();
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : 'Unable to save payment method.');
                          } finally {
                            setSavingPmId(null);
                          }
                        }}
                        className="px-4 py-2 rounded-lg bg-[#1746A2] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {savingPmId === pm.id ? 'Saving...' : `Save ${edit.display_name}`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 13. DELIVERY SETTINGS */}
          {activeSection === 'delivery' && (
            <div className="space-y-5">
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                  <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.free_shipping_promo_enabled)}
                      onChange={(e) => setField('free_shipping_promo_enabled', e.target.checked)}
                      className="accent-[#1746A2]"
                    />
                    <span>Global Free Shipping Promo</span>
                  </label>
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">Global Free Shipping Minimum Subtotal (৳)</label>
                    <input
                      type="number"
                      min={0}
                      value={Number(draft.free_shipping_promo_min ?? 3000)}
                      onChange={(e) => setField('free_shipping_promo_min', Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#344054] mb-1">Global Return &amp; Shipping Policy</label>
                  <textarea
                    rows={2}
                    value={String(draft.return_shipping_policy || '')}
                    onChange={(e) => setField('return_shipping_policy', e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] text-xs"
                  />
                </div>
              </div>

              {/* Add Delivery Zone */}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiFetch('/admin/delivery', {
                      method: 'POST',
                      body: JSON.stringify({
                        division: newZoneDiv,
                        standardCharge: Number(newZoneStd),
                        expressCharge: Number(newZoneExp),
                        freeThreshold: Number(newZoneThr),
                        estimatedDays: newZoneDays,
                        courierName: newZoneCourier,
                      }),
                    });
                    setNewZoneDiv('');
                    onNotify('Delivery zone added.');
                    await onReload(true);
                    onRefreshBootstrap();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Unable to add zone.');
                  }
                }}
                className="bg-white border border-[#E4E7EC] rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end text-xs"
              >
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">Add New Zone / District</label>
                  <input required value={newZoneDiv} onChange={(e) => setNewZoneDiv(e.target.value)} placeholder="e.g. Dhaka Suburbs" className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Standard (৳)</label>
                  <input type="number" min={0} required value={newZoneStd} onChange={(e) => setNewZoneStd(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Express (৳)</label>
                  <input type="number" min={0} required value={newZoneExp} onChange={(e) => setNewZoneExp(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Free Above (৳)</label>
                  <input type="number" min={0} required value={newZoneThr} onChange={(e) => setNewZoneThr(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums" />
                </div>
                <button type="submit" className="py-2 px-3 rounded-lg bg-[#1746A2] text-white font-semibold inline-flex items-center justify-center gap-1 cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> Add Zone
                </button>
              </form>

              <div className="space-y-3">
                {deliveryZones.map((dz) => {
                  const edit = dzEdits[dz.id] || dz;
                  return (
                    <div key={dz.id} className="bg-white border border-[#E4E7EC] rounded-2xl p-4 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <span className="font-display font-bold text-sm text-[#0B1F3A]">{edit.division}</span>
                          <label className="flex items-center gap-1.5 font-semibold text-[#475467] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={edit.is_enabled !== 0}
                              onChange={(e) =>
                                setDzEdits((prev) => ({ ...prev, [dz.id]: { ...edit, is_enabled: e.target.checked ? 1 : 0 } }))
                              }
                              className="accent-[#1746A2]"
                            />
                            <span>{edit.is_enabled !== 0 ? 'Active' : 'Paused'}</span>
                          </label>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={savingDzId === dz.id}
                            onClick={async () => {
                              setSavingDzId(dz.id);
                              try {
                                await apiFetch(`/admin/delivery/${dz.id}`, {
                                  method: 'PUT',
                                  body: JSON.stringify({
                                    division: edit.division,
                                    standardCharge: edit.standard_charge,
                                    expressCharge: edit.express_charge,
                                    freeThreshold: edit.free_threshold,
                                    estimatedDays: edit.estimated_days,
                                    isEnabled: edit.is_enabled !== 0,
                                    courierName: edit.courier_name || 'Steadfast Courier',
                                    courierPhone: edit.courier_phone || '',
                                    cityAreaRules: edit.city_area_rules || '',
                                  }),
                                });
                                onNotify(`Zone "${edit.division}" saved.`);
                                await onReload(true);
                                onRefreshBootstrap();
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Unable to save zone.');
                              } finally {
                                setSavingDzId(null);
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer"
                          >
                            {savingDzId === dz.id ? 'Saving...' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiFetch(`/admin/delivery/${dz.id}`, { method: 'DELETE' });
                                onNotify(`Zone "${edit.division}" deleted.`);
                                await onReload(true);
                                onRefreshBootstrap();
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Unable to delete zone.');
                              }
                            }}
                            className="p-1.5 rounded-lg border border-red-200 text-red-600 cursor-pointer"
                            title="Delete zone"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Standard (৳)</label>
                          <input
                            type="number"
                            min={0}
                            value={edit.standard_charge}
                            onChange={(e) =>
                              setDzEdits((prev) => ({ ...prev, [dz.id]: { ...edit, standard_charge: Number(e.target.value) || 0 } }))
                            }
                            className="w-full px-2.5 py-1.5 rounded border border-[#E4E7EC] tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Express (৳)</label>
                          <input
                            type="number"
                            min={0}
                            value={edit.express_charge}
                            onChange={(e) =>
                              setDzEdits((prev) => ({ ...prev, [dz.id]: { ...edit, express_charge: Number(e.target.value) || 0 } }))
                            }
                            className="w-full px-2.5 py-1.5 rounded border border-[#E4E7EC] tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Free Above (৳)</label>
                          <input
                            type="number"
                            min={0}
                            value={edit.free_threshold}
                            onChange={(e) =>
                              setDzEdits((prev) => ({ ...prev, [dz.id]: { ...edit, free_threshold: Number(e.target.value) || 0 } }))
                            }
                            className="w-full px-2.5 py-1.5 rounded border border-[#E4E7EC] tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Est. Delivery</label>
                          <input
                            value={edit.estimated_days}
                            onChange={(e) => setDzEdits((prev) => ({ ...prev, [dz.id]: { ...edit, estimated_days: e.target.value } }))}
                            className="w-full px-2.5 py-1.5 rounded border border-[#E4E7EC]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Courier Partner</label>
                          <input
                            value={edit.courier_name || ''}
                            onChange={(e) => setDzEdits((prev) => ({ ...prev, [dz.id]: { ...edit, courier_name: e.target.value } }))}
                            className="w-full px-2.5 py-1.5 rounded border border-[#E4E7EC]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Area Notes</label>
                          <input
                            value={edit.city_area_rules || ''}
                            onChange={(e) => setDzEdits((prev) => ({ ...prev, [dz.id]: { ...edit, city_area_rules: e.target.value } }))}
                            placeholder="Metro / Upazila"
                            className="w-full px-2.5 py-1.5 rounded border border-[#E4E7EC]"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 14. CUSTOMER ACCOUNT SETTINGS */}
          {activeSection === 'customers' && (
            <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="flex items-center gap-2.5 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.allow_customer_registration !== false}
                    onChange={(e) => setField('allow_customer_registration', e.target.checked)}
                    className="accent-[#1746A2]"
                  />
                  <span>Allow Customer Registration</span>
                </label>
                <label className="flex items-center gap-2.5 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.allow_guest_checkout !== false}
                    onChange={(e) => setField('allow_guest_checkout', e.target.checked)}
                    className="accent-[#1746A2]"
                  />
                  <span>Allow Guest Checkout</span>
                </label>
                <label className="flex items-center gap-2.5 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.loyalty_enabled !== false}
                    onChange={(e) => setField('loyalty_enabled', e.target.checked)}
                    className="accent-[#1746A2]"
                  />
                  <span>Enable Loyalty Rewards Program</span>
                </label>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Points Earned / ৳100 Spent</label>
                  <input type="number" min={0} value={Number(draft.loyalty_points_per_100_bdt ?? 2)} onChange={(e) => setField('loyalty_points_per_100_bdt', Math.max(0, Number(e.target.value) || 0))} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums" />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">1 Point Value (৳ BDT)</label>
                  <input type="number" min={0.1} step={0.5} value={Number(draft.loyalty_point_value_bdt ?? 1)} onChange={(e) => setField('loyalty_point_value_bdt', Math.max(0.1, Number(e.target.value) || 1))} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums" />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Max Redeemable (% of Order)</label>
                  <input type="number" min={0} max={100} value={Number(draft.loyalty_max_redeem_percent ?? 25)} onChange={(e) => setField('loyalty_max_redeem_percent', Math.min(100, Math.max(0, Number(e.target.value) || 0)))} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums" />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Referral Bonus Points</label>
                  <input type="number" min={0} value={Number(draft.referral_bonus_points ?? 50)} onChange={(e) => setField('referral_bonus_points', Math.max(0, Number(e.target.value) || 0))} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums" />
                </div>
              </div>
            </div>
          )}

          {/* 15. AI SUPPORT SETTINGS & HELPDESK */}
          {activeSection === 'ai_support' && (
            <div className="space-y-5 text-xs">
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-4">
                <h4 className="font-display font-bold text-sm text-[#0B1F3A] flex items-center gap-2">
                  <Bot className="w-4 h-4 text-[#1746A2]" />
                  <span>NEXORA AI Assistant Configuration</span>
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    ['ai_assistant_enabled', 'Enable Website AI Support Widget'],
                    ['ai_text_enabled', 'Enable Text Chat & Product Match'],
                    ['ai_voice_enabled', 'Enable Voice / Bangla TTS Support'],
                    ['ai_cache_enabled', 'Enable Semantic Response Cache'],
                    ['ai_voice_auto_read_default', 'Auto-Read Replies by Default'],
                    ['ai_auto_escalate_disputes', 'Auto-Escalate Order/Payment Disputes'],
                  ].map(([k, lbl]) => (
                    <label key={k} className="flex items-center gap-2 p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(draft[k as keyof SiteSettings])}
                        onChange={(e) => setField(k as keyof SiteSettings, e.target.checked as never)}
                        className="accent-[#1746A2]"
                      />
                      <span>{lbl}</span>
                    </label>
                  ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">Default AI Language</label>
                    <select value={String(draft.ai_default_language || 'en')} onChange={(e) => setField('ai_default_language', e.target.value as 'en' | 'bn')} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white">
                      <option value="en">English</option>
                      <option value="bn">বাংলা (Bangla)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">AI Reasoning Mode</label>
                    <select value={String(draft.ai_reasoning_mode || 'advanced')} onChange={(e) => setField('ai_reasoning_mode', e.target.value as 'fast' | 'balanced' | 'advanced')} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white">
                      <option value="fast">Fast Deterministic</option>
                      <option value="balanced">Balanced Commerce</option>
                      <option value="advanced">Advanced Multi-Turn</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">Response Tone</label>
                    <select value={String(draft.ai_response_tone || 'friendly')} onChange={(e) => setField('ai_response_tone', e.target.value as 'friendly' | 'concise' | 'detailed')} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white">
                      <option value="friendly">Friendly &amp; Helpful</option>
                      <option value="concise">Short &amp; Direct</option>
                      <option value="detailed">Detailed &amp; Informative</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">English Welcome Message</label>
                    <textarea rows={2} value={String(draft.ai_welcome_message_en || '')} onChange={(e) => setField('ai_welcome_message_en', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">Bangla Welcome Message</label>
                    <textarea rows={2} value={String(draft.ai_welcome_message_bn || '')} onChange={(e) => setField('ai_welcome_message_bn', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                  </div>
                </div>
              </div>

              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Support Phone</label>
                  <input value={String(draft.support_phone || '')} onChange={(e) => setField('support_phone', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Support Email</label>
                  <input value={String(draft.support_email || '')} onChange={(e) => setField('support_email', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">WhatsApp Number</label>
                  <input value={String(draft.whatsapp_number || '')} onChange={(e) => setField('whatsapp_number', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Business Hours</label>
                  <input value={String(draft.business_hours || '')} onChange={(e) => setField('business_hours', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Facebook Page URL</label>
                  <input value={String(draft.facebook_page || '')} onChange={(e) => setField('facebook_page', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Messenger Link</label>
                  <input value={String(draft.messenger_link || '')} onChange={(e) => setField('messenger_link', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Telegram Link</label>
                  <input value={String(draft.telegram_link || '')} onChange={(e) => setField('telegram_link', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Office Address</label>
                  <input value={String(draft.site_address || '')} onChange={(e) => setField('site_address', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-[#344054] mb-1">Contact &amp; Support Page Intro</label>
                  <textarea rows={2} value={String(draft.contact_page_intro || '')} onChange={(e) => setField('contact_page_intro', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <label className="md:col-span-2 flex items-center gap-2.5 p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] cursor-pointer">
                  <input type="checkbox" checked={draft.live_support_enabled !== false} onChange={(e) => setField('live_support_enabled', e.target.checked)} className="accent-[#1746A2]" />
                  <span className="font-semibold text-[#0B1F3A]">Enable Customer Support Center &amp; Ticket Submission</span>
                </label>
              </div>

              {/* FAQ Manager */}
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 space-y-4">
                <h4 className="font-display font-bold text-sm text-[#0B1F3A] flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-[#1746A2]" />
                  <span>Manage Storefront FAQs ({faqs.length})</span>
                </h4>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiFetch('/admin/faqs', {
                        method: 'POST',
                        body: JSON.stringify({ category: faqCategory, question: faqQuestion, answer: faqAnswer }),
                      });
                      setFaqQuestion('');
                      setFaqAnswer('');
                      onNotify('FAQ item published.');
                      await onReload(true);
                      onRefreshBootstrap();
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Unable to add FAQ.');
                    }
                  }}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                >
                  <div className="sm:col-span-3">
                    <label className="block font-semibold mb-1">Category</label>
                    <input value={faqCategory} onChange={(e) => setFaqCategory(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block font-semibold mb-1">Question</label>
                    <input required value={faqQuestion} onChange={(e) => setFaqQuestion(e.target.value)} placeholder="Customer question..." className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block font-semibold mb-1">Answer</label>
                    <input required value={faqAnswer} onChange={(e) => setFaqAnswer(e.target.value)} placeholder="Clear answer..." className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                  </div>
                  <button type="submit" className="sm:col-span-1 py-2 px-3 rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer">
                    Add
                  </button>
                </form>

                <div className="divide-y divide-[#E4E7EC]">
                  {faqs.map((f) => (
                    <div key={f.id} className="py-3 flex items-start justify-between gap-3">
                      <div>
                        <p className="font-bold text-[#0B1F3A]">[{f.category}] {f.question}</p>
                        <p className="text-[#667085] mt-0.5">{f.answer}</p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/admin/faqs/${f.id}`, { method: 'DELETE' });
                          onNotify('FAQ deleted.');
                          await onReload(true);
                          onRefreshBootstrap();
                        }}
                        className="text-red-600 hover:underline shrink-0 cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Customer Support Tickets Inbox */}
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 space-y-3">
                <h4 className="font-display font-bold text-sm text-[#0B1F3A]">Customer Support Tickets ({supportTickets.length})</h4>
                {supportTickets.length === 0 ? (
                  <p className="text-[#667085]">No customer support tickets opened yet.</p>
                ) : (
                  <div className="space-y-3">
                    {supportTickets.map((t) => {
                      const state = ticketReplies[t.id] || { status: t.status, reply: t.admin_reply || '' };
                      return (
                        <div key={t.id} className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-bold text-[#0B1F3A]">
                              #{t.id} · {t.subject} <span className="font-normal text-[#667085]">({t.category})</span>
                            </p>
                            <span className="text-[#667085]">{t.customer_name} · {t.customer_phone || t.customer_email || 'Guest'}</span>
                          </div>
                          <p className="text-[#344054]">{t.message}</p>
                          <div className="flex flex-wrap gap-2 items-center pt-1">
                            <select
                              value={state.status}
                              onChange={(e) =>
                                setTicketReplies((prev) => ({
                                  ...prev,
                                  [t.id]: { ...state, status: e.target.value as SupportTicket['status'] },
                                }))
                              }
                              className="px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] bg-white"
                            >
                              <option value="open">Open</option>
                              <option value="in_progress">In Progress</option>
                              <option value="resolved">Resolved</option>
                              <option value="closed">Closed</option>
                            </select>
                            <input
                              value={state.reply}
                              onChange={(e) =>
                                setTicketReplies((prev) => ({ ...prev, [t.id]: { ...state, reply: e.target.value } }))
                              }
                              placeholder="Type official admin reply..."
                              className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-[#E4E7EC] bg-white"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await apiFetch(`/admin/support/tickets/${t.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({ status: state.status, adminReply: state.reply }),
                                  });
                                  onNotify(`Ticket #${t.id} updated.`);
                                  await onReload(true);
                                } catch (err) {
                                  onNotify(err instanceof Error ? err.message : 'Unable to update ticket.');
                                }
                              }}
                              className="px-3.5 py-1.5 rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer"
                            >
                              Send Reply
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 9. SELLER MANAGEMENT */}
          {activeSection === 'sellers' && (
            <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  ['seller_registration_enabled', 'Allow Seller Registration'],
                  ['seller_auto_approve', 'Auto-Approve New Stores'],
                  ['seller_require_verification_badge', 'Require Verification Badge'],
                ].map(([k, lbl]) => (
                  <label key={k} className="flex items-center gap-2.5 p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft[k as keyof SiteSettings])}
                      onChange={(e) => setField(k as keyof SiteSettings, e.target.checked as never)}
                      className="accent-[#1746A2]"
                    />
                    <span>{lbl}</span>
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Minimum Payout Withdrawal (৳)</label>
                  <input
                    type="number"
                    min={50}
                    value={Number(draft.seller_min_withdrawal ?? 500)}
                    onChange={(e) => setField('seller_min_withdrawal', Math.max(50, Number(e.target.value) || 50))}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Max Products Per Seller Store</label>
                  <input
                    type="number"
                    min={1}
                    value={Number(draft.seller_max_products ?? 500)}
                    onChange={(e) => setField('seller_max_products', Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-[#344054] mb-1">Seller Payout Rules</label>
                <textarea rows={2} value={String(draft.seller_payout_rules || '')} onChange={(e) => setField('seller_payout_rules', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
              </div>
              <div>
                <label className="block font-semibold text-[#344054] mb-1">Seller Store Policy</label>
                <textarea rows={2} value={String(draft.seller_store_policy || '')} onChange={(e) => setField('seller_store_policy', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
              </div>
              <div>
                <label className="block font-semibold text-[#344054] mb-1">Marketplace Seller Terms</label>
                <textarea rows={2} value={String(draft.seller_terms || '')} onChange={(e) => setField('seller_terms', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
              </div>
            </div>
          )}

          {/* 10. COMMISSION SETTINGS */}
          {activeSection === 'commissions' && (
            <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Global Platform Commission Rate (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    value={Math.round(Number(draft.platform_commission_rate ?? 0.1) * 1000) / 10}
                    onChange={(e) => setField('platform_commission_rate', Math.max(0, Math.min(0.5, Number(e.target.value) / 100)))}
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Commission Calculation Basis</label>
                  <select
                    value={String(draft.commission_calculation_mode || 'per_order_item')}
                    onChange={(e) =>
                      setField('commission_calculation_mode', e.target.value as 'per_order_item' | 'net_after_discount')
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white"
                  >
                    <option value="per_order_item">Per Order Item Gross Subtotal (Default)</option>
                    <option value="net_after_discount">Net Item Total After Coupon Discounts</option>
                  </select>
                </div>
              </div>
              <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] space-y-1.5">
                <p className="font-bold text-[#0B1F3A]">Live Commission Example (৳1,000 Sale)</p>
                <p className="text-[#475467] tabular-nums">
                  Platform Fee: <strong>৳{Math.round(1000 * Number(draft.platform_commission_rate ?? 0.1))}</strong> ({Math.round(Number(draft.platform_commission_rate ?? 0.1) * 1000) / 10}%) · Seller Net Payout:{' '}
                  <strong>৳{1000 - Math.round(1000 * Number(draft.platform_commission_rate ?? 0.1))}</strong>
                </p>
              </div>
            </div>
          )}

          {/* 11. ORDER MANAGEMENT SETTINGS */}
          {activeSection === 'orders' && (
            <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.order_allow_customer_cancel !== false}
                    onChange={(e) => setField('order_allow_customer_cancel', e.target.checked)}
                    className="accent-[#1746A2]"
                  />
                  <span>Allow Customer Order Cancellation (Before Shipping)</span>
                </label>
                <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.invoice_show_tax)}
                    onChange={(e) => setField('invoice_show_tax', e.target.checked)}
                    className="accent-[#1746A2]"
                  />
                  <span>Show VAT/Tax Breakdown on Customer Invoices</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Min Order Amount (৳)</label>
                  <input type="number" min={0} value={Number(draft.order_min_amount ?? 0)} onChange={(e) => setField('order_min_amount', Math.max(0, Number(e.target.value) || 0))} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Max Order Amount (৳)</label>
                  <input type="number" min={0} value={Number(draft.order_max_amount ?? 500000)} onChange={(e) => setField('order_max_amount', Math.max(0, Number(e.target.value) || 0))} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Return Window (Days)</label>
                  <input type="number" min={0} value={Number(draft.order_return_window_days ?? 7)} onChange={(e) => setField('order_return_window_days', Math.max(0, Number(e.target.value) || 0))} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold mb-1">Invoice Header Note</label>
                  <input value={String(draft.invoice_header_note || '')} onChange={(e) => setField('invoice_header_note', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Invoice Footer Note</label>
                  <input value={String(draft.invoice_footer_note || '')} onChange={(e) => setField('invoice_footer_note', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">Order Return &amp; Refund Policy</label>
                  <textarea rows={2} value={String(draft.order_return_policy || '')} onChange={(e) => setField('order_return_policy', e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                </div>
              </div>
            </div>
          )}

          {/* 9. NOTIFICATIONS */}
          {activeSection === 'notifications' && (
            <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-5 text-xs">
              <div>
                <h4 className="font-display font-bold text-sm text-[#0B1F3A] mb-3">In-App Admin & Seller Alert Triggers</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    ['notify_new_order', 'New Customer Order Alert'],
                    ['notify_new_seller', 'New Seller Store Registration Alert'],
                    ['notify_payment_submitted', 'Manual Payment TrxID Submitted Alert'],
                    ['notify_support_ticket', 'Customer Support Ticket Opened Alert'],
                    ['notify_low_stock', 'Product Low Stock Alert'],
                    ['notify_seller_approval', 'Seller Store & Product Approval Alert'],
                  ].map(([k, lbl]) => (
                    <label key={k} className="flex items-center justify-between p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer">
                      <span>{lbl}</span>
                      <input
                        type="checkbox"
                        checked={draft[k as keyof SiteSettings] !== false}
                        onChange={(e) => setField(k as keyof SiteSettings, e.target.checked as never)}
                        className="w-4 h-4 accent-[#1746A2]"
                      />
                    </label>
                  ))}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] space-y-3">
                <p className="font-bold text-[#0B1F3A]">Optional External Notification Channels (Disabled Until Configured)</p>
                <p className="text-[11px] text-[#667085]">
                  In-app alerts work immediately with zero external paid services. External SMTP Email or Bangladesh SMS Gateway dispatch remains inactive unless server credentials are configured in `.env`.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex items-center gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.external_email_enabled)}
                      onChange={(e) => setField('external_email_enabled', e.target.checked)}
                      className="accent-[#1746A2]"
                    />
                    <span>Enable External Email Dispatch (requires SMTP env)</span>
                  </label>
                  <label className="flex items-center gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.external_sms_enabled)}
                      onChange={(e) => setField('external_sms_enabled', e.target.checked)}
                      className="accent-[#1746A2]"
                    />
                    <span>Enable External SMS Dispatch (requires SMS Gateway env)</span>
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* 10. SECURITY & ADMIN ROLES */}
          {activeSection === 'security' && (
            <div className="space-y-5 text-xs text-[#101828]">
              {/* Self-Service Admin Account, Email, Password, Passcode & Session Controls */}
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="font-display font-bold text-sm text-[#0B1F3A] flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#1746A2]" />
                      <span>My Admin Account &amp; 3-Factor Security</span>
                    </h4>
                    <p className="text-[#667085] mt-0.5">
                      Update your administrator email, password, or admin passcode, or revoke active sessions on other devices.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={revokeBusy}
                    onClick={async () => {
                      setRevokeBusy(true);
                      try {
                        const res = await apiFetch<{ ok: boolean; token: string; user: User }>('/admin/security/revoke-sessions', {
                          method: 'POST',
                        });
                        setAuthToken(res.token);
                        onUserUpdated?.(res.user);
                        onNotify('All other administrator sessions have been revoked.');
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Unable to revoke sessions.');
                      } finally {
                        setRevokeBusy(false);
                      }
                    }}
                    className="px-3.5 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${revokeBusy ? 'animate-spin' : ''}`} />
                    <span>{revokeBusy ? 'Revoking...' : 'Revoke Other Admin Sessions'}</span>
                  </button>
                </div>

                {securityInfo && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC]">
                    <div>
                      <p className="text-[11px] text-[#667085]">Passcode Status</p>
                      <p className="font-bold text-[#0B1F3A] mt-0.5">
                        {securityInfo.passcodeConfigured
                          ? `Active (${securityInfo.passcodeSource === 'rotated' ? 'Rotated Custom Hash' : securityInfo.passcodeSource === 'claim' ? 'Claimed Hash' : 'Server Environment'})`
                          : 'Not Configured'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#667085]">Last Security Rotation</p>
                      <p className="font-semibold text-[#0B1F3A] mt-0.5 tabular-nums">
                        {securityInfo.passcodeUpdatedAt
                          ? securityInfo.passcodeUpdatedAt.slice(0, 16).replace('T', ' ')
                          : securityInfo.passwordUpdatedAt
                            ? securityInfo.passwordUpdatedAt.slice(0, 16).replace('T', ' ')
                            : 'Initial setup'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#667085]">Last Verified Admin Sign-In</p>
                      <p className="font-semibold text-[#0B1F3A] mt-0.5 tabular-nums">
                        {securityInfo.lastLoginAt ? securityInfo.lastLoginAt.slice(0, 16).replace('T', ' ') : 'Current session'}
                      </p>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  {/* Update Profile & Admin Email */}
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setSecProfileBusy(true);
                      try {
                        const res = await apiFetch<{ ok: boolean; user: User }>('/admin/security/profile', {
                          method: 'PUT',
                          body: JSON.stringify({
                            name: secName.trim(),
                            email: secEmail.trim(),
                            phone: secPhone.trim(),
                            division: secDivision,
                            currentPassword: secProfilePw || undefined,
                          }),
                        });
                        setSecProfilePw('');
                        onUserUpdated?.(res.user);
                        onNotify('Administrator profile updated.');
                        await onReload(true);
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Unable to update admin profile.');
                      } finally {
                        setSecProfileBusy(false);
                      }
                    }}
                    className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] space-y-3"
                  >
                    <p className="font-bold text-[#0B1F3A] flex items-center gap-1.5">
                      <UserIcon className="w-3.5 h-3.5 text-[#1746A2]" />
                      <span>Profile &amp; Admin Email</span>
                    </p>
                    <div>
                      <label className="block font-semibold text-[#344054] mb-1">Full Name</label>
                      <input
                        required
                        value={secName}
                        onChange={(e) => setSecName(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white text-[#101828]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#344054] mb-1">Admin Email</label>
                      <input
                        required
                        type="email"
                        value={secEmail}
                        onChange={(e) => setSecEmail(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white text-[#101828]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block font-semibold text-[#344054] mb-1">Phone</label>
                        <input
                          value={secPhone}
                          onChange={(e) => setSecPhone(e.target.value)}
                          placeholder="017XXXXXXXX"
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white text-[#101828] tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#344054] mb-1">Division</label>
                        <select
                          value={secDivision}
                          onChange={(e) => setSecDivision(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white text-[#101828]"
                        >
                          {BD_DIVISIONS.map((d) => (
                            <option key={d} value={d}>{d}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    {currentUser && secEmail.trim().toLowerCase() !== currentUser.email.toLowerCase() && (
                      <div>
                        <label className="block font-semibold text-[#344054] mb-1">Current Password (required for email change)</label>
                        <input
                          required
                          type="password"
                          value={secProfilePw}
                          onChange={(e) => setSecProfilePw(e.target.value)}
                          placeholder="Confirm current password"
                          className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white text-[#101828]"
                        />
                      </div>
                    )}
                    <button
                      type="submit"
                      disabled={secProfileBusy}
                      className="w-full py-2 px-3 rounded-lg bg-[#1746A2] hover:bg-[#2563EB] text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {secProfileBusy ? 'Saving...' : 'Save Profile / Email'}
                    </button>
                  </form>

                  {/* Change Admin Password */}
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setSecPwBusy(true);
                      try {
                        const res = await apiFetch<{ ok: boolean; token: string; user: User; passwordUpdatedAt: string }>(
                          '/admin/security/password',
                          {
                            method: 'PUT',
                            body: JSON.stringify({
                              currentPassword: curPw,
                              newPassword: newPw,
                              confirmPassword: confPw,
                            }),
                          }
                        );
                        setAuthToken(res.token);
                        onUserUpdated?.(res.user);
                        setCurPw('');
                        setNewPw('');
                        setConfPw('');
                        setSecurityInfo((prev) =>
                          prev ? { ...prev, passwordUpdatedAt: res.passwordUpdatedAt } : prev
                        );
                        onNotify('Admin password updated and prior sessions invalidated.');
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Unable to change admin password.');
                      } finally {
                        setSecPwBusy(false);
                      }
                    }}
                    className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <p className="font-bold text-[#0B1F3A] flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-[#1746A2]" />
                        <span>Change Admin Password</span>
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowSecPw((v) => !v)}
                        className="text-[#667085] hover:text-[#0B1F3A] cursor-pointer"
                        aria-label={showSecPw ? 'Hide passwords' : 'Show passwords'}
                      >
                        {showSecPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <div>
                      <label className="block font-semibold text-[#344054] mb-1">Current Password</label>
                      <input
                        required
                        type={showSecPw ? 'text' : 'password'}
                        value={curPw}
                        onChange={(e) => setCurPw(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white text-[#101828]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#344054] mb-1">New Password (min 8 chars)</label>
                      <input
                        required
                        minLength={8}
                        type={showSecPw ? 'text' : 'password'}
                        value={newPw}
                        onChange={(e) => setNewPw(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white text-[#101828]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#344054] mb-1">Confirm New Password</label>
                      <input
                        required
                        minLength={8}
                        type={showSecPw ? 'text' : 'password'}
                        value={confPw}
                        onChange={(e) => setConfPw(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white text-[#101828]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={secPwBusy}
                      className="w-full py-2 px-3 rounded-lg bg-[#0B1F3A] hover:bg-[#1746A2] text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {secPwBusy ? 'Updating...' : 'Update Password'}
                    </button>
                  </form>

                  {/* Rotate Admin Passcode */}
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setSecPasscodeBusy(true);
                      try {
                        const res = await apiFetch<{ ok: boolean; token: string; user: User; passcodeUpdatedAt: string }>(
                          '/admin/security/passcode',
                          {
                            method: 'PUT',
                            body: JSON.stringify({
                              currentPassword: passcodeCurPw,
                              newPasscode: newPasscodeVal,
                              confirmPasscode: confPasscodeVal,
                            }),
                          }
                        );
                        setAuthToken(res.token);
                        onUserUpdated?.(res.user);
                        setPasscodeCurPw('');
                        setNewPasscodeVal('');
                        setConfPasscodeVal('');
                        setSecurityInfo((prev) =>
                          prev
                            ? {
                                ...prev,
                                passcodeConfigured: true,
                                passcodeSource: 'rotated',
                                passcodeUpdatedAt: res.passcodeUpdatedAt,
                              }
                            : prev
                        );
                        onNotify('Admin Passcode rotated and prior sessions revoked.');
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Unable to rotate Admin Passcode.');
                      } finally {
                        setSecPasscodeBusy(false);
                      }
                    }}
                    className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <p className="font-bold text-[#0B1F3A] flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-[#1746A2]" />
                        <span>Rotate Admin Passcode</span>
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowNewPasscodeVal((v) => !v)}
                        className="text-[#667085] hover:text-[#0B1F3A] cursor-pointer"
                        aria-label={showNewPasscodeVal ? 'Hide passcode fields' : 'Show passcode fields'}
                      >
                        {showNewPasscodeVal ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <div>
                      <label className="block font-semibold text-[#344054] mb-1">Current Password</label>
                      <input
                        required
                        type={showNewPasscodeVal ? 'text' : 'password'}
                        value={passcodeCurPw}
                        onChange={(e) => setPasscodeCurPw(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white text-[#101828]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#344054] mb-1">New Admin Passcode (min 8 chars)</label>
                      <input
                        required
                        minLength={8}
                        type={showNewPasscodeVal ? 'text' : 'password'}
                        value={newPasscodeVal}
                        onChange={(e) => setNewPasscodeVal(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white text-[#101828]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#344054] mb-1">Confirm New Passcode</label>
                      <input
                        required
                        minLength={8}
                        type={showNewPasscodeVal ? 'text' : 'password'}
                        value={confPasscodeVal}
                        onChange={(e) => setConfPasscodeVal(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white text-[#101828]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={secPasscodeBusy}
                      className="w-full py-2 px-3 rounded-lg bg-[#061B59] hover:bg-[#0645D9] text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {secPasscodeBusy ? 'Rotating...' : 'Rotate Admin Passcode'}
                    </button>
                  </form>
                </div>
              </div>

              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">Admin Session Lifetime (Hours, max 168)</label>
                    <input
                      type="number"
                      min={1}
                      max={168}
                      value={Number(draft.admin_session_hours ?? 168)}
                      onChange={(e) => setField('admin_session_hours', Math.min(168, Math.max(1, Number(e.target.value) || 24)))}
                      className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] tabular-nums"
                    />
                  </div>
                  <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] font-semibold cursor-pointer self-end">
                    <input
                      type="checkbox"
                      checked={draft.admin_require_confirm_critical !== false}
                      onChange={(e) => setField('admin_require_confirm_critical', e.target.checked)}
                      className="accent-[#1746A2]"
                    />
                    <span>Require Confirmation Before Critical Security / DB Actions</span>
                  </label>
                </div>
              </div>

              {/* Admin Team & Role-Based Permissions */}
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-4">
                <h4 className="font-display font-bold text-sm text-[#0B1F3A] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#1746A2]" />
                  <span>Admin Accounts & Role-Based Permissions ({admins.length})</span>
                </h4>
                <div className="space-y-3">
                  {admins.map((a) => {
                    const currentPerms = permEdits[a.id] || [];
                    const isWildcard = currentPerms.includes('*');
                    return (
                      <div key={a.id} className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <p className="font-bold text-[#0B1F3A]">{a.name}</p>
                            <p className="text-[#667085]">{a.email}</p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              aria-label={`Role preset for ${a.name}`}
                              value={Object.keys(ADMIN_ROLE_PRESETS).includes(roleEdits[a.id] ?? '') ? roleEdits[a.id] : ''}
                              onChange={(e) => {
                                const presetName = e.target.value;
                                if (!presetName) return;
                                setRoleEdits((prev) => ({ ...prev, [a.id]: presetName }));
                                setPermEdits((prev) => ({ ...prev, [a.id]: [...(ADMIN_ROLE_PRESETS[presetName] || ['orders'])] }));
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] bg-white"
                            >
                              <option value="">Custom Role</option>
                              {Object.keys(ADMIN_ROLE_PRESETS).map((preset) => (
                                <option key={preset} value={preset}>{preset}</option>
                              ))}
                            </select>
                            <input
                              value={roleEdits[a.id] ?? a.admin_label}
                              onChange={(e) => setRoleEdits((prev) => ({ ...prev, [a.id]: e.target.value }))}
                              placeholder="Role label"
                              className="px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] bg-white"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await apiFetch(`/admin/admins/${a.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({
                                      adminLabel: roleEdits[a.id],
                                      adminPermissions: permEdits[a.id] || ['orders'],
                                    }),
                                  });
                                  onNotify('Admin role and permissions updated.');
                                  await onReload(true);
                                } catch (err) {
                                  onNotify(err instanceof Error ? err.message : 'Unable to update role permissions.');
                                }
                              }}
                              className="px-3 py-1.5 rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer"
                            >
                              Save Role & Permissions
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E4E7EC]">
                          <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-white border border-[#E4E7EC] font-semibold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isWildcard}
                              onChange={(e) =>
                                setPermEdits((prev) => ({
                                  ...prev,
                                  [a.id]: e.target.checked ? ['*'] : ['orders'],
                                }))
                              }
                              className="accent-[#1746A2]"
                            />
                            <span>Full Super Admin (*)</span>
                          </label>
                          {!isWildcard &&
                            ADMIN_PERMISSION_KEYS.map((permKey) => (
                              <label key={permKey} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-[#E4E7EC] text-[11px] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={currentPerms.includes(permKey)}
                                  onChange={(e) =>
                                    setPermEdits((prev) => {
                                      const existing = prev[a.id] || [];
                                      const next = e.target.checked
                                        ? Array.from(new Set([...existing, permKey]))
                                        : existing.filter((k) => k !== permKey);
                                      return { ...prev, [a.id]: next };
                                    })
                                  }
                                  className="accent-[#1746A2]"
                                />
                                <span className="font-mono">{permKey}</span>
                              </label>
                            ))}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiFetch('/admin/admins', {
                        method: 'POST',
                        body: JSON.stringify({
                          name: newAdminName,
                          email: newAdminEmail,
                          password: newAdminPass,
                          passcode: newAdminPasscode || undefined,
                          adminLabel: newAdminLabel,
                          adminPermissions: newAdminPerms.length > 0 ? newAdminPerms : ['orders'],
                        }),
                      });
                      setNewAdminName('');
                      setNewAdminEmail('');
                      setNewAdminPass('');
                      setNewAdminPasscode('');
                      setNewAdminLabel('Operations Admin');
                      setNewAdminPerms([...ADMIN_ROLE_PRESETS['Operations Admin']]);
                      onNotify('New admin account created with assigned RBAC permissions.');
                      await onReload(true);
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Unable to create admin account.');
                    }
                  }}
                  className="space-y-3 pt-4 border-t border-[#E4E7EC]"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-7 gap-3 items-end">
                    <div>
                      <label className="block font-semibold mb-1">Admin Name</label>
                      <input required value={newAdminName} onChange={(e) => setNewAdminName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Email</label>
                      <input required type="email" value={newAdminEmail} onChange={(e) => setNewAdminEmail(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Password (min 6)</label>
                      <input required type="password" minLength={6} value={newAdminPass} onChange={(e) => setNewAdminPass(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Passcode (opt, 8+)</label>
                      <input type="password" minLength={8} value={newAdminPasscode} onChange={(e) => setNewAdminPasscode(e.target.value)} placeholder="Optional" className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Role Preset</label>
                      <select
                        value={Object.keys(ADMIN_ROLE_PRESETS).includes(newAdminLabel) ? newAdminLabel : ''}
                        onChange={(e) => {
                          const p = e.target.value;
                          if (!p) return;
                          setNewAdminLabel(p);
                          setNewAdminPerms([...(ADMIN_ROLE_PRESETS[p] || ['orders'])]);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white"
                      >
                        <option value="">Custom</option>
                        {Object.keys(ADMIN_ROLE_PRESETS).map((preset) => (
                          <option key={preset} value={preset}>{preset}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Role Label</label>
                      <input value={newAdminLabel} onChange={(e) => setNewAdminLabel(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC]" />
                    </div>
                    <button type="submit" className="py-2 px-3 rounded-lg bg-[#0B1F3A] text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer">
                      <UserPlus className="w-3.5 h-3.5" /> Add Admin
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC]">
                    <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-white border border-[#E4E7EC] font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newAdminPerms.includes('*')}
                        onChange={(e) => setNewAdminPerms(e.target.checked ? ['*'] : ['orders'])}
                        className="accent-[#1746A2]"
                      />
                      <span>Full Super Admin (*)</span>
                    </label>
                    {!newAdminPerms.includes('*') &&
                      ADMIN_PERMISSION_KEYS.map((permKey) => (
                        <label key={permKey} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-[#E4E7EC] text-[11px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newAdminPerms.includes(permKey)}
                            onChange={(e) =>
                              setNewAdminPerms((prev) =>
                                e.target.checked
                                  ? Array.from(new Set([...prev, permKey]))
                                  : prev.filter((k) => k !== permKey)
                              )
                            }
                            className="accent-[#1746A2]"
                          />
                          <span className="font-mono">{permKey}</span>
                        </label>
                      ))}
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* 18. DATABASE & BACKUP SETTINGS */}
          {activeSection === 'database_backup' && (
            <div className="space-y-5 text-xs">
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="font-display font-bold text-sm text-[#0B1F3A]">Database Backup &amp; Recovery</h4>
                    <p className="text-[#667085] mt-0.5">
                      Export a full redacted JSON database snapshot for safekeeping or restore a previously exported snapshot safely in a transaction.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={backupBusy}
                      onClick={async () => {
                        setBackupBusy(true);
                        try {
                          const { objectUrl } = await fetchAuthorizedBlobUrl('/api/admin/database/backup');
                          const a = document.createElement('a');
                          a.href = objectUrl;
                          a.download = `nexora-backup-${new Date().toISOString().slice(0, 10)}.json`;
                          document.body.appendChild(a);
                          a.click();
                          document.body.removeChild(a);
                          URL.revokeObjectURL(objectUrl);
                          onNotify('Database backup snapshot downloaded.');
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Unable to export backup.');
                        } finally {
                          setBackupBusy(false);
                        }
                      }}
                      className="px-4 py-2 rounded-xl bg-[#1746A2] hover:bg-[#2563EB] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{backupBusy ? 'Exporting...' : 'Download Database Snapshot (.json)'}</span>
                    </button>
                    <label className="px-4 py-2 rounded-xl border border-[#E4E7EC] hover:border-[#1746A2] font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Load Snapshot File</span>
                      <input
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          try {
                            const text = await file.text();
                            const parsed = JSON.parse(text);
                            setRestoreConfirm({ fileName: file.name, snapshot: parsed });
                          } catch {
                            onNotify('Selected file is not valid JSON backup data.');
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>

                {restoreConfirm && (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-bold text-amber-950">Ready to restore snapshot: {restoreConfirm.fileName}</p>
                      <p className="text-amber-900 mt-0.5">
                        This replaces restorable marketplace tables transactionally while preserving current authentication accounts if redacted.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setRestoreConfirm(null)}
                        className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={backupBusy}
                        onClick={async () => {
                          setBackupBusy(true);
                          try {
                            const res = await apiFetch<{ restoredTables: number; restoredRows: number }>('/admin/database/restore', {
                              method: 'POST',
                              body: JSON.stringify({ snapshot: restoreConfirm.snapshot }),
                            });
                            setRestoreConfirm(null);
                            onNotify(`Restored ${res.restoredRows} rows across ${res.restoredTables} tables.`);
                            await onReload(true);
                            onRefreshBootstrap();
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : 'Database restore failed.');
                          } finally {
                            setBackupBusy(false);
                          }
                        }}
                        className="px-3.5 py-1.5 rounded-lg bg-amber-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {backupBusy ? 'Restoring...' : 'Confirm Database Restore'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="font-display font-bold text-sm text-[#0B1F3A]">Settings Change History ({settingsHistory.length})</h4>
                    <p className="text-[#667085]">Every saved configuration update records a timestamped snapshot in the database.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setResetConfirmKeys('all')}
                    className="px-4 py-2 rounded-xl border border-red-200 text-red-600 font-semibold hover:bg-red-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset All Settings to Defaults</span>
                  </button>
                </div>

                <div className="divide-y divide-[#E4E7EC]">
                  {settingsHistory.length === 0 ? (
                    <p className="text-[#667085] py-4">No settings modifications recorded yet.</p>
                  ) : (
                    settingsHistory.map((h) => (
                      <div key={h.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-[#0B1F3A]">{h.summary}</p>
                          <p className="text-[#667085]">By {h.actor_name}</p>
                        </div>
                        <span className="text-[#667085] tabular-nums">{h.created_at}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 19. ACTIVITY LOGS */}
          {activeSection === 'activity_logs' && (() => {
            const q = logSearch.trim().toLowerCase();
            const filteredLogs = activityLogs.filter((l) => {
              if (logRoleFilter !== 'all' && String(l.actor_role || '').toLowerCase() !== logRoleFilter) return false;
              if (!q) return true;
              return (
                l.action.toLowerCase().includes(q) ||
                l.actor_name.toLowerCase().includes(q) ||
                l.details.toLowerCase().includes(q) ||
                l.target_type.toLowerCase().includes(q)
              );
            });
            return (
              <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-[#667085] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      placeholder="Filter logs by actor, action, target, or details..."
                      className="w-full pl-8 pr-3 py-2 rounded-lg border border-[#E4E7EC]"
                    />
                  </div>
                  <select
                    value={logRoleFilter}
                    onChange={(e) => setLogRoleFilter(e.target.value as typeof logRoleFilter)}
                    className="px-3 py-2 rounded-lg border border-[#E4E7EC] bg-white"
                  >
                    <option value="all">All Roles</option>
                    <option value="admin">Admin Only</option>
                    <option value="seller">Seller Only</option>
                    <option value="customer">Customer Only</option>
                    <option value="system">System Only</option>
                  </select>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="border-b border-[#E4E7EC] text-[#475467]">
                      <tr>
                        <th className="py-2 pr-3 font-semibold">Timestamp</th>
                        <th className="py-2 pr-3 font-semibold">Actor</th>
                        <th className="py-2 pr-3 font-semibold">Action</th>
                        <th className="py-2 pr-3 font-semibold">Target</th>
                        <th className="py-2 font-semibold">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E7EC]">
                      {filteredLogs.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-[#667085]">
                            No activity logs match your filter.
                          </td>
                        </tr>
                      ) : (
                        filteredLogs.slice(0, 80).map((l) => (
                          <tr key={l.id}>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-[#667085] whitespace-nowrap">{l.created_at}</td>
                            <td className="py-2.5 pr-3 whitespace-nowrap">
                              <span className="font-semibold text-[#0B1F3A]">{l.actor_name}</span>{' '}
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F8FAFC] border border-[#E4E7EC] uppercase">{l.actor_role}</span>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-[#1746A2] whitespace-nowrap">{l.action}</td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-[#475467] whitespace-nowrap">
                              {l.target_type}#{l.target_id}
                            </td>
                            <td className="py-2.5 text-[#344054]">{l.details}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {/* 20. SYSTEM HEALTH */}
          {activeSection === 'system_health' && (
            <div className="bg-white border border-[#E4E7EC] rounded-2xl p-5 sm:p-6 space-y-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="font-display font-bold text-sm text-[#0B1F3A]">Live Infrastructure &amp; Runtime Diagnostics</h4>
                  <p className="text-[#667085] mt-0.5">Real-time health check across PostgreSQL, schema migrations, file storage, and serverless API runtime.</p>
                </div>
                {onReloadHealth && (
                  <button
                    type="button"
                    onClick={onReloadHealth}
                    className="px-3.5 py-2 rounded-xl border border-[#E4E7EC] hover:border-[#1746A2] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Run Health Check</span>
                  </button>
                )}
              </div>

              {sysHealth ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC]">
                    <p className="text-[11px] text-[#667085]">Database Status</p>
                    <p className={`font-bold text-sm mt-1 ${sysHealth.ok ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {sysHealth.ok ? 'Healthy & Connected' : 'Connection Alert'} ({sysHealth.database.toUpperCase()})
                    </p>
                    <p className="text-[11px] text-[#667085] mt-0.5 tabular-nums">
                      Query Latency: {sysHealth.dbLatencyMs ?? '—'} ms
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC]">
                    <p className="text-[11px] text-[#667085]">Applied Migration Version</p>
                    <p className="font-mono font-bold text-sm text-[#0B1F3A] mt-1">{sysHealth.migrationVersion || 'untracked'}</p>
                    <p className="text-[11px] text-[#667085] mt-0.5">Schema automatically verified on boot</p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC]">
                    <p className="text-[11px] text-[#667085]">Media &amp; Upload Storage</p>
                    <p className="font-bold text-sm text-[#0B1F3A] mt-1">{sysHealth.storage}</p>
                    <p className="text-[11px] text-[#667085] mt-0.5">Runtime: {sysHealth.runtime}</p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC]">
                    <p className="text-[11px] text-[#667085]">Payment Verification Mode</p>
                    <p className="font-bold text-sm text-[#0B1F3A] mt-1">{sysHealth.paymentMode || 'Manual (bKash / Nagad / Rocket / Bank / COD)'}</p>
                    <p className="text-[11px] text-[#667085] mt-0.5">Immutable order snapshot enforcement active</p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC]">
                    <p className="text-[11px] text-[#667085]">Realtime Transport</p>
                    <p className="font-bold text-sm text-[#0B1F3A] mt-1">{sysHealth.realtime}</p>
                    <p className="text-[11px] text-[#667085] mt-0.5">Live catalog, order &amp; settings sync</p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC]">
                    <p className="text-[11px] text-[#667085]">Environment Diagnostics</p>
                    <p className="font-bold text-sm text-[#0B1F3A] mt-1">
                      {sysHealth.envErrors ? `${sysHealth.envErrors} Errors` : '0 Errors'} · {sysHealth.envWarnings || 0} Warnings
                    </p>
                    <p className="text-[11px] text-[#667085] mt-0.5">
                      AI Engine: {sysHealth.geminiConfigured ? 'Gemini Connected' : 'Deterministic Commerce Mode'}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-[#667085] py-4">Click "Run Health Check" to inspect live infrastructure telemetry.</p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Reset Confirmation Modal */}
      {resetConfirmKeys && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E4E7EC] rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-red-600">
              <AlertTriangle className="w-5 h-5" />
              <h3 className="font-display font-bold text-base text-[#0B1F3A]">Confirm Settings Reset</h3>
            </div>
            <p className="text-xs text-[#667085] leading-relaxed">
              {resetConfirmKeys === 'all'
                ? 'This will restore all general, theme, policy, notification, and layout settings to factory NEXORA defaults in the database.'
                : `This will restore the ${resetConfirmKeys.length} setting(s) in this section to factory defaults.`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetConfirmKeys(null)}
                className="px-4 py-2 rounded-xl border border-[#E4E7EC] text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleResetConfirm}
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Resetting...' : 'Confirm Reset'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live Preview Modal */}
      {showPreviewModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div
            className={`w-full max-w-2xl rounded-2xl border overflow-hidden ${
              draft.theme_mode === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-[#E4E7EC] text-[#101828]'
            }`}
          >
            <div className="px-5 py-3.5 border-b border-black/10 flex items-center justify-between">
              <span className="text-xs font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                Live Draft Preview ({draft.theme_mode === 'dark' ? 'Dark Mode' : 'Light Mode'})
              </span>
              <button type="button" onClick={() => setShowPreviewModal(false)} className="p-1 rounded hover:bg-black/10 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div style={{ backgroundColor: draft.theme_mode === 'dark' ? '#0f172a' : String(draft.bg_color || '#F7F8FA') }} className="p-5 space-y-4">
              {headerCfg.show_announcements && (draft.announcements || []).filter(Boolean).length > 0 && (
                <div style={{ backgroundColor: String(draft.primary_color || '#1746A2') }} className="text-white text-[11px] font-medium px-3 py-1.5 rounded-lg text-center">
                  {(draft.announcements || []).filter(Boolean)[0]}
                </div>
              )}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  {draft.site_logo_url ? (
                    <img src={String(draft.site_logo_url)} alt="Preview Logo" className="h-7 object-contain" />
                  ) : (
                    <span style={{ color: String(draft.primary_color || '#1746A2') }} className="font-display font-extrabold text-lg">
                      {draft.site_name || 'NEXORA'}
                    </span>
                  )}
                  <span className="text-[11px] opacity-75">{draft.site_tagline}</span>
                </div>
                <div className="flex gap-2 text-[11px]">
                  {navLinks.filter((n) => n.enabled).slice(0, 4).map((n) => (
                    <span key={n.id} className="font-semibold opacity-80">{n.label}</span>
                  ))}
                </div>
              </div>
              <div
                style={{
                  background: `linear-gradient(120deg, ${String(draft.primary_color || '#1746A2')}, ${String(draft.secondary_color || '#2563EB')})`,
                }}
                className="rounded-xl p-6 text-white space-y-3"
              >
                <p className="text-xs uppercase tracking-wider opacity-80">{draft.currency_code} ({draft.currency_symbol}) Marketplace</p>
                <h4 className="font-display font-bold text-xl">{draft.site_name || 'NEXORA'} — {draft.site_tagline}</h4>
                <div className="flex flex-wrap gap-2">
                  <span style={{ backgroundColor: String(draft.accent_color || '#F97316') }} className="px-4 py-2 rounded-lg text-xs font-bold text-white">
                    {draft.hero_cta_primary_label || 'Shop Now'}
                  </span>
                  <span className="px-4 py-2 rounded-lg bg-white/15 text-xs font-semibold text-white">
                    {draft.hero_cta_secondary_label || 'Explore Categories'}
                  </span>
                </div>
              </div>
              <div className="text-[11px] opacity-75 flex justify-between">
                <span>{footerCfg.copyright_text}</span>
                <span>{draft.support_phone} · {draft.support_email}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
