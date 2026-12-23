import { db } from './db.ts';

export interface HomepageSectionDefault {
  key: string;
  label: string;
  enabled: boolean;
}

export interface NavLinkDefault {
  id: string;
  label: string;
  view: 'home' | 'catalog' | 'compare' | 'track' | 'support';
  flag?: string;
  enabled: boolean;
}

export const DEFAULT_HOMEPAGE_SECTIONS: HomepageSectionDefault[] = [
  { key: 'flash_sale', label: 'Flash Deals', enabled: true },
  { key: 'best_sellers', label: 'Best Selling Products', enabled: true },
  { key: 'recommended', label: 'Recommended For You', enabled: true },
  { key: 'trending', label: 'Trending Products', enabled: true },
  { key: 'new_arrivals', label: 'New Arrivals', enabled: true },
  { key: 'top_rated', label: 'Top Rated Products', enabled: true },
  { key: 'special_offers', label: 'Special Offers', enabled: true },
  { key: 'featured_products', label: 'Featured Products', enabled: true },
  { key: 'featured_brands', label: 'Popular Brands', enabled: true },
  { key: 'popular_stores', label: 'Seller Stores', enabled: true },
];

export const DEFAULT_NAV_LINKS: NavLinkDefault[] = [
  { id: 'home', label: 'Home', view: 'home', enabled: true },
  { id: 'categories', label: 'Categories', view: 'catalog', enabled: true },
  { id: 'flash', label: 'Flash Sale', view: 'catalog', flag: 'flash', enabled: true },
  { id: 'best', label: 'Best Sellers', view: 'catalog', flag: 'best', enabled: true },
  { id: 'new', label: 'New Arrivals', view: 'catalog', flag: 'new', enabled: true },
  { id: 'compare', label: 'Compare', view: 'compare', enabled: true },
];

export const DEFAULT_SITE_SETTINGS: Record<string, unknown> = {
  // General Website
  site_name: 'NEXORA',
  site_tagline: 'Shop Smart. Sell More. Grow Together.',
  site_description:
    'Bangladesh multi-vendor marketplace connecting buyers with verified domestic merchants in transparent BDT (৳).',
  site_logo_url: '',
  site_favicon_url: '/favicon.ico',
  site_domain: 'nexora-multi-vendor-marketplace-1-1.vercel.app',
  currency_code: 'BDT',
  currency_symbol: '৳',
  default_language: 'en',
  timezone: 'Asia/Dhaka',
  maintenance_mode: false,
  maintenance_message: 'NEXORA is undergoing scheduled maintenance. Please check back shortly.',

  // Appearance & Customization
  theme_mode: 'light',
  primary_color: '#0755E9',
  secondary_color: '#071B42',
  accent_color: '#F97316',
  bg_color: '#F7F9FD',
  font_family: 'Plus Jakarta Sans',
  hero_deal_product_slug: '',
  hero_cta_primary_label: 'Shop Now',
  hero_cta_secondary_label: 'Explore Categories',
  hero_show_featured_deal: true,
  homepage_sections: DEFAULT_HOMEPAGE_SECTIONS,
  popular_categories_enabled: true,
  popular_categories_auto_rank: true,
  popular_categories_limit: 10,
  nav_links: DEFAULT_NAV_LINKS,
  header_config: {
    show_announcements: true,
    show_category_bar: true,
    show_seller_cta: true,
    sticky_header: true,
  },
  footer_config: {
    about_text:
      'Bangladesh multi-vendor marketplace connecting buyers with verified domestic merchants in transparent BDT (৳).',
    copyright_text: 'NEXORA Marketplace Bangladesh. All rights reserved.',
    show_social_links: true,
    show_payment_badges: true,
  },

  // Contact & Support
  support_phone: '+880 1700-000000',
  support_email: 'support@nexora.com.bd',
  whatsapp_number: '+880 1700-000000',
  facebook_page: 'https://facebook.com/nexorabd',
  facebook_page_url: 'https://facebook.com/nexorabd',
  messenger_link: 'https://m.me/nexorabd',
  telegram_link: 'https://t.me/nexorabd',
  instagram_link: '',
  youtube_link: '',
  site_address: 'House 42, Road 11, Banani, Dhaka 1213, Bangladesh',
  business_hours: 'Saturday – Thursday, 9:00 AM – 9:00 PM (BST)',
  live_support_enabled: true,
  contact_page_intro:
    'Need help with an order, bKash verification, or seller onboarding? Reach our Dhaka support team or open a support ticket below.',
  support_categories: ['Order Issue', 'Payment & bKash', 'Delivery & Courier', 'Return & Refund', 'Seller Account', 'General Inquiry'],

  // Payment legacy key kept in sync
  bkash_merchant_number: '',

  // Delivery policy defaults
  return_shipping_policy:
    'Eligible unopened or defective items can be returned within 7 days of delivery. Free return pickup on verified seller defects.',

  // SEO & Domain Canonical
  seo_meta_title: '',
  seo_meta_description: '',
  seo_keywords: 'NEXORA, Bangladesh Marketplace, Online Shopping Bangladesh, Electronics, Fashion, bKash, Cash on Delivery',
  seo_og_image_url: '',
  seo_robots_index: true,
  canonical_base_url: '',

  // Seller Management
  seller_registration_enabled: true,
  seller_auto_approve: false,
  seller_require_verification_badge: false,
  platform_commission_rate: 0.1,
  commission_calculation_mode: 'per_order_item',
  seller_min_withdrawal: 500,
  seller_max_products: 500,
  seller_payout_rules:
    'Payouts are processed within 2–3 business days after order delivery and payment verification via bKash or Bank Transfer.',
  seller_store_policy:
    'Sellers must list authentic products with accurate stock counts, clear descriptions, and transparent BDT pricing.',
  seller_terms:
    'By registering as a NEXORA merchant, you agree to fulfill confirmed orders within 48 hours and honor platform return policies.',

  // Product & Order Rules
  seller_product_upload_enabled: true,
  product_require_admin_approval: true,
  product_max_images: 6,
  product_low_stock_threshold: 5,
  order_allow_customer_cancel: true,
  order_min_amount: 0,
  order_max_amount: 500000,
  order_return_window_days: 7,
  order_return_policy:
    'Returns accepted within 7 days for damaged, wrong, or defective items. Refunds processed via original payment channel.',
  invoice_header_note: 'NEXORA Bangladesh Marketplace — Official Order Invoice',
  invoice_footer_note: 'Thank you for shopping with NEXORA. Keep your Order Number for tracking & support.',
  invoice_show_tax: false,

  // Marketing & Promotions
  announcements: [],
  free_shipping_promo_enabled: false,
  free_shipping_promo_min: 3000,
  promo_banner_text: '',

  // Loyalty & Referral Program
  loyalty_enabled: true,
  loyalty_points_per_100_bdt: 2,
  loyalty_point_value_bdt: 1,
  loyalty_max_redeem_percent: 25,
  referral_bonus_points: 50,

  // Notification Settings (In-app active; external disabled unless configured)
  notify_new_order: true,
  notify_new_seller: true,
  notify_payment_submitted: true,
  notify_support_ticket: true,
  notify_low_stock: true,
  notify_seller_approval: true,
  external_email_enabled: false,
  external_sms_enabled: false,

  // Security & Admin Preferences
  admin_session_hours: 168,
  admin_require_confirm_critical: true,
  allow_guest_checkout: true,
  allow_customer_registration: true,

  // Manual Payment Workflow (Transaction ID only by default; screenshot upload disabled)
  payment_receipt_upload_enabled: false,

  // NEXORA AI PRO Governance (Zero API keys stored in DB or exposed to UI)
  ai_assistant_enabled: true,
  ai_text_enabled: true,
  ai_voice_enabled: true,
  ai_default_language: 'en',
  ai_allowed_languages: ['en', 'bn', 'banglish'],
  ai_reasoning_mode: 'advanced',
  ai_cache_enabled: true,
  ai_voice_auto_read_default: false,
  ai_welcome_message_en:
    'Welcome to NEXORA AI Support! Ask me in English, বাংলা, or Banglish to find verified products, compare prices, check payments, track orders, or connect with human support.',
  ai_welcome_message_bn:
    'NEXORA AI সাপোর্টে স্বাগতম! বাংলা, English বা Banglish-এ জিজ্ঞাসা করুন — যাচাইকৃত পণ্য খোঁজা, তুলনা, পেমেন্ট গাইড, অর্ডার ট্র্যাকিং বা মানব সহায়তার জন্য আমি আছি।',
  ai_response_tone: 'friendly',
  ai_auto_escalate_disputes: true,
};

export const ALLOWED_SETTINGS_KEYS = new Set(Object.keys(DEFAULT_SITE_SETTINGS));

// Only keys safe & intended for public storefront display
export const PUBLIC_SETTINGS_KEYS = new Set([
  'site_name',
  'site_tagline',
  'site_description',
  'site_logo_url',
  'site_favicon_url',
  'site_domain',
  'currency_code',
  'currency_symbol',
  'default_language',
  'timezone',
  'maintenance_mode',
  'maintenance_message',
  'theme_mode',
  'primary_color',
  'secondary_color',
  'accent_color',
  'bg_color',
  'font_family',
  'hero_deal_product_slug',
  'hero_cta_primary_label',
  'hero_cta_secondary_label',
  'hero_show_featured_deal',
  'homepage_sections',
  'popular_categories_enabled',
  'popular_categories_auto_rank',
  'popular_categories_limit',
  'nav_links',
  'header_config',
  'footer_config',
  'support_phone',
  'support_email',
  'whatsapp_number',
  'facebook_page',
  'messenger_link',
  'telegram_link',
  'instagram_link',
  'youtube_link',
  'site_address',
  'business_hours',
  'live_support_enabled',
  'contact_page_intro',
  'support_categories',
  'bkash_merchant_number',
  'return_shipping_policy',
  'seller_registration_enabled',
  'seller_store_policy',
  'seller_terms',
  'seo_meta_title',
  'seo_meta_description',
  'seo_keywords',
  'seo_og_image_url',
  'seo_robots_index',
  'canonical_base_url',
  'platform_commission_rate',
  'commission_calculation_mode',
  'seller_min_withdrawal',
  'seller_max_products',
  'seller_product_upload_enabled',
  'product_require_admin_approval',
  'product_low_stock_threshold',
  'order_allow_customer_cancel',
  'order_min_amount',
  'order_max_amount',
  'order_return_window_days',
  'order_return_policy',
  'invoice_header_note',
  'invoice_footer_note',
  'invoice_show_tax',
  'announcements',
  'free_shipping_promo_enabled',
  'free_shipping_promo_min',
  'promo_banner_text',
  'loyalty_enabled',
  'loyalty_points_per_100_bdt',
  'loyalty_point_value_bdt',
  'loyalty_max_redeem_percent',
  'referral_bonus_points',
  'allow_guest_checkout',
  'allow_customer_registration',
  'payment_receipt_upload_enabled',
  'ai_assistant_enabled',
  'ai_text_enabled',
  'ai_voice_enabled',
  'ai_default_language',
  'ai_allowed_languages',
  'ai_reasoning_mode',
  'ai_cache_enabled',
  'ai_voice_auto_read_default',
  'ai_welcome_message_en',
  'ai_welcome_message_bn',
  'ai_response_tone',
  'ai_auto_escalate_disputes',
]);

export function parseStoredSetting(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export async function getAllSettingsMap(
  executor: { all: <T = Record<string, unknown>>(sql: string, ...params: unknown[]) => Promise<T[]> } = db
): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = { ...DEFAULT_SITE_SETTINGS };
  const rows = await executor.all<{ key: string; value: string }>('SELECT key, value FROM site_settings');
  for (const r of rows) {
    const parsed = parseStoredSetting(r.value);
    if (ALLOWED_SETTINGS_KEYS.has(r.key)) {
      result[r.key] = parsed;
    }
  }
  return result;
}

export async function getPublicSettingsMap(): Promise<Record<string, unknown>> {
  const all = await getAllSettingsMap();
  const pub: Record<string, unknown> = {};
  for (const key of PUBLIC_SETTINGS_KEYS) {
    pub[key] = all[key];
  }
  return pub;
}
