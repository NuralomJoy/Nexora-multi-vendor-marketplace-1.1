export type UserRole = 'customer' | 'seller' | 'admin';
export type AuthModalMode = 'login' | 'register-customer' | 'register-seller' | 'seller-login' | 'admin';

export const ADMIN_PERMISSION_KEYS = [
  'orders',
  'products',
  'categories',
  'sellers',
  'customers',
  'payouts',
  'commissions',
  'delivery',
  'coupons',
  'reviews',
  'payments',
  'fraud',
  'reports',
  'audit',
  'content',
  'settings',
  'admins',
  'support',
  'ai_pro',
] as const;

export type AdminPermissionKey = (typeof ADMIN_PERMISSION_KEYS)[number];

export const ADMIN_ROLE_PRESETS: Record<string, string[]> = {
  'Super Admin': ['*'],
  'Operations Admin': ['orders', 'products', 'categories', 'sellers', 'customers', 'delivery', 'reviews', 'support', 'fraud', 'ai_pro'],
  'Finance Admin': ['orders', 'payouts', 'commissions', 'payments', 'reports', 'coupons'],
  'Moderator': ['products', 'reviews', 'sellers', 'customers', 'fraud', 'support', 'ai_pro'],
  'Content Admin': ['content', 'categories', 'coupons'],
};

export interface User {
  id: number;
  name: string;
  email: string;
  username?: string;
  phone: string;
  role: UserRole;
  division: string;
  district: string;
  gender?: string;
  date_of_birth?: string;
  address?: string;
  avatar_url?: string;
  updated_at?: string;
  storeId?: number | null;
  storeStatus?: 'active' | 'pending' | 'suspended' | null;
  admin_label?: string;
  admin_permissions?: string[];
  loyalty_points?: number;
  referral_code?: string;
  is_suspended?: number;
  premium_status?: 'none' | 'active' | 'expired' | string;
  premium_plan_id?: number | null;
  premium_plan_name?: string;
  premium_expires_at?: string;
}

export interface AdminSecuritySummary {
  passcodeConfigured: boolean;
  passcodeSource: 'env' | 'claim' | 'rotated' | 'none';
  passcodeUpdatedAt: string;
  passwordUpdatedAt: string;
  failedAttempts: number;
  lastLoginAt: string;
  lastLoginIp: string;
}

export interface Category {
  id: number;
  name: string;
  slug: string;
  parent_id: number | null;
  icon_name: string;
  image_url: string;
  description: string;
  sort_order: number;
  is_visible: number;
  is_featured: number;
  product_count: number;
  active_product_count?: number;
}

export interface Store {
  id: number;
  owner_user_id: number;
  name: string;
  slug: string;
  description: string;
  tagline?: string;
  banner_url?: string;
  logo_url?: string;
  division: string;
  district: string;
  accent_color: string;
  verified: number;
  verification_note?: string;
  business_doc_ref?: string;
  status: 'active' | 'pending' | 'suspended';
  rating_avg: number;
  product_count?: number;
  owner_name?: string;
  owner_email?: string;
  seller_rank?: string;
  rank_updated_at?: string;
  financials?: SellerFinancials;
}

export type ProductStatus = 'draft' | 'pending' | 'pending_review' | 'approved' | 'rejected' | 'published' | 'archived';

export interface Product {
  id: number;
  seller_id: number;
  store_id: number;
  category_id: number;
  category_name?: string;
  category_slug?: string;
  store_name?: string;
  store_slug?: string;
  store_verified?: number;
  store_description?: string;
  store_division?: string;
  store_rating?: number;
  subcategory: string;
  name: string;
  slug: string;
  brand: string;
  description: string;
  specifications_json: string;
  reference_price: number;
  selling_price: number;
  discount_percent: number;
  stock_qty: number;
  image_url: string;
  gallery_json: string;
  variants_json: string;
  status: ProductStatus;
  verification_status: 'verified_reference' | 'awaiting_verification';
  source_reference: string;
  rejection_reason?: string;
  reviewed_by?: string;
  reviewed_at?: string;
  published_at?: string;
  archived_at?: string;
  seo_title?: string;
  seo_description?: string;
  fb_caption_en?: string;
  fb_caption_bn?: string;
  fb_posted_at?: string;
  fb_post_url?: string;
  fb_page_name?: string;
  fb_post_count?: number;
  is_featured: number;
  is_flash_sale: number;
  is_trending: number;
  is_best_seller: number;
  is_new_arrival: number;
  free_delivery?: number;
  condition?: 'new' | 'refurbished';
  sold_count?: number;
  rating_avg: number;
  review_count: number;
  created_at: string;
  updated_at?: string;
}

export interface CartItem {
  id: number;
  product_id: number;
  variant_label: string;
  quantity: number;
  name: string;
  slug: string;
  brand: string;
  selling_price: number;
  discount_percent: number;
  stock_qty: number;
  image_url: string;
  store_name: string;
}

export interface DeliveryZone {
  id: number;
  division: string;
  standard_charge: number;
  express_charge: number;
  estimated_days: string;
  free_threshold: number;
  is_enabled?: number;
  courier_name?: string;
  courier_phone?: string;
  city_area_rules?: string;
  return_policy?: string;
}

export interface BankDetails {
  bankName: string;
  branchName: string;
  accountTitle: string;
  accountNumber: string;
  routingNumber: string;
}

export interface PaymentMethodConfig {
  id: number;
  code: 'cod' | 'bkash' | 'nagad' | 'rocket' | 'bank';
  display_name: string;
  payment_type: 'cod' | 'manual' | 'gateway_ready';
  is_enabled: number;
  sort_order: number;
  merchant_account: string;
  account_type: string;
  instructions: string;
  verification_rules: string;
  bank_details?: string;
  updated_at?: string;
}

export interface FaqItem {
  id: number;
  category: string;
  question: string;
  answer: string;
  sort_order: number;
  is_active: number;
  created_at?: string;
}

export interface SupportTicket {
  id: number;
  ticket_code?: string;
  user_id: number | null;
  account_type?: 'customer' | 'seller';
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  category: string;
  subject: string;
  message: string;
  attachment_url?: string;
  priority?: 'low' | 'medium' | 'high' | 'urgent' | 'normal';
  status: 'open' | 'in_progress' | 'waiting_customer' | 'resolved' | 'closed';
  admin_reply: string;
  replied_by: string;
  assigned_admin_id?: number | null;
  assigned_admin_name?: string;
  source_channel?: string;
  message_count?: number;
  updated_at: string;
  created_at: string;
}

export interface SupportTicketMessage {
  id: number;
  ticket_id: number;
  sender_user_id: number | null;
  sender_name: string;
  sender_role: 'customer' | 'seller' | 'admin';
  message: string;
  attachment_url?: string;
  created_at: string;
}

export interface Campaign {
  id: number;
  title: string;
  subtitle: string;
  badge_text: string;
  discount_label: string;
  target_flag: string;
  start_at: string;
  end_at: string;
  is_active: number;
  sort_order: number;
  created_at?: string;
}

export interface SettingsHistoryEntry {
  id: number;
  actor_id: number | null;
  actor_name: string;
  summary: string;
  created_at: string;
}

export interface AdminUserSummary {
  id: number;
  name: string;
  email: string;
  phone: string;
  admin_label: string;
  admin_permissions?: string[];
  division: string;
  created_at: string;
}

export interface Banner {
  id: number;
  title: string;
  subtitle: string;
  badge_text: string;
  cta_label: string;
  cta_link: string;
  image_url: string;
  theme_variant: string;
  sort_order: number;
  is_active: number;
}

export interface Review {
  id: number;
  product_id: number;
  product_name?: string;
  product_slug?: string;
  user_id: number;
  user_name: string;
  rating: number;
  comment: string;
  status: 'approved' | 'pending' | 'hidden';
  created_at: string;
}

export interface OrderItem {
  id: number;
  order_id: number;
  product_id: number;
  store_id: number;
  product_name: string;
  variant_label: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  commission_rate: number;
  commission_amount: number;
  seller_earning: number;
  fulfillment_status?: 'pending' | 'packed' | 'shipped' | 'delivered';
  tracking_number?: string;
  courier_name?: string;
  fulfilled_at?: string;
  store_name?: string;
  order_number?: string;
  customer_name?: string;
  division?: string;
  district?: string;
  payment_method?: string;
  payment_status?: string;
  order_status?: string;
  created_at?: string;
}

export interface Order {
  id: number;
  order_number: string;
  customer_id: number | null;
  customer_name: string;
  customer_avatar_url?: string;
  phone: string;
  division: string;
  district: string;
  upazila: string;
  full_address: string;
  delivery_instructions: string;
  payment_method: 'cod' | 'bkash' | string;
  bkash_tx_id: string;
  bkash_sender_number: string;
  payment_status: 'pending' | 'under_review' | 'verified' | 'rejected' | 'failed' | 'refund_pending' | 'refunded';
  order_status: 'pending' | 'confirmed' | 'processing' | 'shipped' | 'out_for_delivery' | 'delivered' | 'cancelled' | 'returned';
  subtotal: number;
  delivery_charge: number;
  discount_amount: number;
  coupon_code: string;
  loyalty_points_used?: number;
  loyalty_discount?: number;
  loyalty_points_earned?: number;
  gateway_session_id?: string;
  additional_fee: number;
  total_amount: number;
  tracking_number?: string;
  courier_name?: string;
  shipment_status?: string;
  shipment_note?: string;
  shipment_updated_at?: string;
  steadfast_consignment_id?: string;
  steadfast_tracking_code?: string;
  steadfast_status?: string;
  ai_order_id?: number | null;
  payment_receipt_url?: string;
  payment_account_snapshot?: string;
  payment_verified_at?: string;
  payment_rejection_reason?: string;
  cod_status?: 'none' | 'pending' | 'collected' | 'reconciled';
  cod_collected_amount?: number;
  cod_collected_by?: string;
  cod_collected_at?: string;
  cod_reconciled_at?: string;
  cod_note?: string;
  created_at: string;
  items?: OrderItem[];
  returns?: Array<{ id: number; reason: string; status: string; created_at: string }>;
  payment_submissions?: PaymentSubmission[];
  courier_shipments?: CourierShipment[];
}

export interface PaymentSubmission {
  id: number;
  order_id: number;
  order_number: string;
  user_id: number | null;
  payment_method: 'cod' | 'bkash' | string;
  expected_amount: number;
  submitted_amount: number;
  received_amount: number;
  sender_number: string;
  trx_id: string;
  trx_id_norm?: string;
  sender_bank_name?: string;
  receipt_url: string;
  payment_account_snapshot?: string;
  note?: string;
  status: 'pending' | 'under_review' | 'verified' | 'rejected' | 'refund_pending' | 'refunded';
  rejection_reason?: string;
  verified_by?: string;
  verified_at?: string;
  created_at: string;
  updated_at?: string;
  customer_name?: string;
  customer_phone?: string;
  order_status?: string;
  order_payment_status?: string;
  duplicate_count?: number;
}

export interface PaymentAuditLog {
  id: number;
  submission_id: number | null;
  order_id: number;
  order_number: string;
  actor_id: number | null;
  actor_name: string;
  actor_role: string;
  action: string;
  previous_status: string;
  new_status: string;
  amount: number;
  details: string;
  created_at: string;
}

export interface SellerFinancials {
  grossSales: number;
  platformCommission: number;
  netEarnings: number;
  pendingEarnings: number;
  verifiedEarnings: number;
  totalPaidOut: number;
  reservedPayouts: number;
  availableBalance: number;
}

export interface SellerWalletSummary {
  store_id: number;
  seller_id: number;
  available_balance: number;
  pending_escrow: number;
  total_earned: number;
  total_paid_out: number;
  updated_at?: string;
}

export interface Payout {
  id: number;
  store_id: number;
  seller_id: number;
  store_name?: string;
  seller_name?: string;
  amount: number;
  method: 'bkash' | 'nagad' | 'rocket' | 'bank';
  account_details: string;
  status: 'pending' | 'approved' | 'paid' | 'rejected';
  requested_at: string;
  processed_at: string;
  admin_note: string;
}

export interface Coupon {
  id: number;
  code: string;
  discount_type: 'percent' | 'fixed';
  discount_value: number;
  min_order_amount: number;
  max_discount: number;
  max_uses?: number;
  used_count?: number;
  per_user_limit?: number;
  is_active: number;
  expires_at: string;
}

export interface HomepageSectionConfig {
  key: string;
  label: string;
  enabled: boolean;
}

export interface NavLinkConfig {
  id: string;
  label: string;
  view: 'home' | 'catalog' | 'compare' | 'track' | 'support' | 'about' | 'contact';
  flag?: string;
  enabled: boolean;
}

export interface HeaderConfig {
  show_announcements: boolean;
  show_category_bar: boolean;
  show_seller_cta: boolean;
  sticky_header: boolean;
}

export interface FooterConfig {
  about_text: string;
  copyright_text: string;
  show_social_links: boolean;
  show_payment_badges: boolean;
}

export interface SiteSettings {
  // General Website
  site_name?: string;
  site_tagline?: string;
  site_description?: string;
  site_logo_url?: string;
  site_favicon_url?: string;
  site_domain?: string;
  currency_code?: string;
  currency_symbol?: string;
  default_language?: 'en' | 'bn';
  timezone?: string;
  maintenance_mode?: boolean;
  maintenance_message?: string;

  // Appearance & Customization
  theme_mode?: 'light' | 'dark';
  primary_color?: string;
  secondary_color?: string;
  accent_color?: string;
  bg_color?: string;
  font_family?: string;
  hero_deal_product_slug?: string;
  hero_cta_primary_label?: string;
  hero_cta_secondary_label?: string;
  hero_show_featured_deal?: boolean;
  homepage_sections?: HomepageSectionConfig[];
  popular_categories_enabled?: boolean;
  popular_categories_auto_rank?: boolean;
  popular_categories_limit?: number;
  nav_links?: NavLinkConfig[];
  header_config?: HeaderConfig;
  footer_config?: FooterConfig;

  // Contact & Support
  support_phone?: string;
  support_email?: string;
  whatsapp_number?: string;
  facebook_page?: string;
  facebook_page_url?: string;
  messenger_link?: string;
  telegram_link?: string;
  instagram_link?: string;
  youtube_link?: string;
  site_address?: string;
  business_hours?: string;
  live_support_enabled?: boolean;
  contact_page_intro?: string;
  support_categories?: string[];

  // Payment legacy key
  bkash_merchant_number?: string;

  // Delivery policy
  return_shipping_policy?: string;

  // SEO & Domain Canonical
  seo_meta_title?: string;
  seo_meta_description?: string;
  seo_keywords?: string;
  seo_og_image_url?: string;
  seo_robots_index?: boolean;
  canonical_base_url?: string;

  // Seller Management
  seller_registration_enabled?: boolean;
  seller_auto_approve?: boolean;
  seller_require_verification_badge?: boolean;
  platform_commission_rate?: string | number;
  commission_calculation_mode?: 'per_order_item' | 'net_after_discount';
  seller_min_withdrawal?: number;
  seller_max_products?: number;
  seller_payout_rules?: string;
  seller_store_policy?: string;
  seller_terms?: string;

  // Product & Order Rules
  seller_product_upload_enabled?: boolean;
  product_require_admin_approval?: boolean;
  product_max_images?: number;
  product_low_stock_threshold?: number;
  order_allow_customer_cancel?: boolean;
  order_min_amount?: number;
  order_max_amount?: number;
  order_return_window_days?: number;
  order_return_policy?: string;
  invoice_header_note?: string;
  invoice_footer_note?: string;
  invoice_show_tax?: boolean;

  // Marketing & Promotions
  announcements?: string[];
  free_shipping_promo_enabled?: boolean;
  free_shipping_promo_min?: number;
  promo_banner_text?: string;

  // Notification Settings
  notify_new_order?: boolean;
  notify_new_seller?: boolean;
  notify_payment_submitted?: boolean;
  notify_support_ticket?: boolean;
  notify_low_stock?: boolean;
  notify_seller_approval?: boolean;
  external_email_enabled?: boolean;
  external_sms_enabled?: boolean;

  // Security & Admin Preferences
  admin_session_hours?: number;
  admin_require_confirm_critical?: boolean;
  allow_guest_checkout?: boolean;
  payment_receipt_upload_enabled?: boolean;
  allow_customer_registration?: boolean;

  // Loyalty & Referral Program
  loyalty_enabled?: boolean;
  loyalty_points_per_100_bdt?: number;
  loyalty_point_value_bdt?: number;
  loyalty_max_redeem_percent?: number;
  referral_bonus_points?: number;

  // AI Assistant & Support Center
  ai_assistant_enabled?: boolean;
  ai_text_enabled?: boolean;
  ai_voice_enabled?: boolean;
  ai_cache_enabled?: boolean;
  ai_default_language?: 'en' | 'bn';
  ai_allowed_languages?: string[];
  ai_reasoning_mode?: string;
  ai_voice_auto_read_default?: boolean;
  ai_welcome_message_en?: string;
  ai_welcome_message_bn?: string;
  ai_response_tone?: 'friendly' | 'concise' | 'detailed';
  ai_auto_escalate_disputes?: boolean;
}

export interface CustomerNotification {
  id: number;
  title: string;
  message: string;
  role_target?: string;
  metadata_json?: string;
  is_read?: number;
  created_at: string;
}

export interface SellerOrderNotificationMeta {
  type: 'seller_order';
  orderId: number;
  orderNumber: string;
  storeId: number;
  storeName: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  paymentMethod: string;
  paymentStatus: string;
  orderStatus: string;
  totalAmountForSeller: number;
  createdAt: string;
  items: Array<{
    productId: number;
    productName: string;
    variantLabel: string;
    imageUrl: string;
    quantity: number;
    originalUnitPrice: number;
    discountPercent: number;
    finalUnitPrice: number;
    lineTotal: number;
  }>;
}

export interface LoyaltyTransaction {
  id: number;
  user_id: number;
  order_id: number | null;
  points_delta: number;
  balance_after: number;
  reason: string;
  created_at: string;
}

export interface ReferralRecord {
  id: number;
  referrer_user_id: number;
  referred_user_id: number;
  referral_code: string;
  bonus_points: number;
  status: 'pending' | 'credited';
  created_at: string;
  credited_at?: string;
  referred_name?: string;
  referred_joined_at?: string;
}

export interface FraudAlert {
  id: number;
  order_id: number | null;
  user_id: number | null;
  severity: 'low' | 'medium' | 'high' | 'critical';
  risk_score: number;
  reason: string;
  status: 'open' | 'resolved' | 'dismissed' | 'blocked';
  resolved_by: string;
  resolved_at: string;
  created_at: string;
  order_number?: string;
  total_amount?: number;
  order_status?: string;
  payment_method?: string;
  customer_name?: string;
  customer_email?: string;
}

export interface PaymentTransaction {
  id: number;
  order_id: number;
  gateway_code: string;
  tx_type: 'payment' | 'refund';
  amount: number;
  currency: string;
  merchant_invoice: string;
  gateway_trx_id: string;
  gateway_val_id: string;
  status: 'initiated' | 'verified' | 'failed' | 'refunded' | 'reconciled';
  raw_payload: string;
  created_at: string;
  verified_at: string;
  order_number?: string;
  order_total?: number;
  order_payment_status?: string;
  customer_name?: string;
}

export interface CourierShipment {
  id: number;
  order_id: number;
  order_number: string;
  store_id: number | null;
  courier_code: string;
  courier_name?: string;
  consignment_id?: string;
  tracking_code: string;
  tracking_number?: string;
  invoice: string;
  recipient_name: string;
  recipient_phone: string;
  recipient_address: string;
  cod_amount: number;
  delivery_charge?: number;
  delivery_type: number;
  courier_status: string;
  order_status?: string;
  payment_status?: string;
  payment_method?: string;
  total_amount?: number;
  division?: string;
  district?: string;
  note: string;
  last_synced_at: string;
  created_at: string;
}

export interface AiChatProductCard {
  id: number;
  slug: string;
  name: string;
  brand: string;
  store_name?: string;
  selling_price: number;
  discount_percent: number;
  effective_price: number;
  stock_qty: number;
  rating_avg: number;
  image_url: string;
  free_delivery?: number;
}

export interface AiOrderDraft {
  id?: number;
  product_id: number;
  product_name: string;
  product_slug?: string;
  variant_label: string;
  quantity: number;
  unit_price: number;
  delivery_charge: number;
  total_amount: number;
  customer_name: string;
  customer_phone: string;
  division: string;
  district: string;
  upazila: string;
  full_address: string;
  payment_method: 'cod' | 'bkash' | 'nagad' | 'rocket' | 'bank';
  bkash_tx_id?: string;
  bkash_sender_number?: string;
  status?: 'pending_admin_approval' | 'approved' | 'rejected' | 'converted';
  order_number?: string;
}

export interface AiPaymentGuideItem {
  code: string;
  display_name: string;
  payment_type?: string;
  account_type?: string;
  merchant_account?: string;
  instructions?: string;
  bank_details?: string;
  verification_rules?: string;
}

export interface AiChatMessage {
  id: number;
  conversation_id: number;
  sender_role: 'customer' | 'seller' | 'ai' | 'admin';
  content: string;
  intent?: string;
  model_used?: string;
  cards?: AiChatProductCard[];
  alternatives?: AiChatProductCard[];
  comparison?: AiChatProductCard[];
  payment_guide?: AiPaymentGuideItem[];
  quickReplies?: string[];
  suggestEscalation?: boolean;
  escalationReason?: string;
  langStyle?: 'en' | 'bn' | 'banglish';
  confidence?: 'high' | 'medium' | 'low';
  order_tracking?: {
    order_id?: number;
    order_number: string;
    order_status: string;
    payment_status: string;
    payment_method: string;
    payment_rejection_reason?: string;
    total_amount: number;
    courier_name?: string;
    tracking_number?: string;
    shipment_status?: string;
    delivery_charge?: number;
    estimated_days?: string;
    can_cancel?: boolean;
    can_return?: boolean;
    can_resubmit_payment?: boolean;
  };
  order_draft?: AiOrderDraft;
  feedback?: 'up' | 'down' | null;
  created_at: string;
}

export interface SupportAgent {
  id: number;
  display_name: string;
  email: string;
  specialty: string;
  availability_status: 'online' | 'busy' | 'offline';
  is_active: number;
  max_concurrent_chats: number;
  active_tickets?: number;
  created_at?: string;
  updated_at?: string;
}

export interface AiConversationSummary {
  id: number;
  title?: string;
  mode?: 'customer' | 'seller' | string;
  account_type?: 'customer' | 'seller' | 'guest';
  user_role?: string;
  store_name?: string;
  customer_name?: string;
  customer_email?: string;
  language: string;
  detected_lang_style?: string;
  issue_category?: string;
  urgency?: string;
  ai_paused?: number;
  unanswered_flag?: number;
  escalation_priority?: string;
  escalation_reason?: string;
  escalated_ticket_id: number | null;
  status?: string;
  message_count: number;
  last_message?: string;
  updated_at?: string;
  created_at: string;
}

export interface AiPreferences {
  personalizationConsent: boolean;
  preferredLanguage: 'auto' | 'en' | 'bn' | 'banglish';
  recentlyViewedIds: number[];
}

export interface AiOrderRequestRecord {
  id: number;
  conversation_id: number | null;
  customer_id: number | null;
  customer_name: string;
  customer_phone: string;
  division: string;
  district: string;
  upazila: string;
  full_address: string;
  product_id: number;
  product_name: string;
  variant_label: string;
  quantity: number;
  unit_price: number;
  delivery_charge: number;
  total_amount: number;
  payment_method: 'cod' | 'bkash' | 'nagad' | 'rocket' | 'bank';
  bkash_tx_id: string;
  bkash_sender_number: string;
  ai_summary: string;
  status: 'pending_admin_approval' | 'approved' | 'rejected' | 'converted';
  reviewed_by: string;
  admin_note: string;
  converted_order_id: number | null;
  converted_order_number: string;
  created_at: string;
  reviewed_at: string;
}

export interface AiKnowledgeArticle {
  id: number;
  category: string;
  language: 'en' | 'bn';
  title: string;
  keywords: string;
  content: string;
  is_active: number;
  updated_at: string;
}

export interface SellerAnalyticsResponse {
  days: number;
  summary: {
    totalOrders: number;
    unitsSold: number;
    grossRevenue: number;
    commissionTotal: number;
    netRevenue: number;
    averageOrderValue: number;
    cancelledOrReturnedCount: number;
    lowStockCount: number;
    lowStockThreshold: number;
  };
  fulfillmentBreakdown: Record<string, number>;
  dailySeries: Array<{ date: string; gross: number; net: number; units: number }>;
  categoryBreakdown: Array<{ category_name: string; gross_sales: number; units_sold: number; net_earning: number }>;
  lowStockProducts: Array<{ id: number; name: string; slug: string; stock_qty: number; selling_price: number; status: string }>;
}

export interface FinancialReportResponse {
  from: string | null;
  to: string | null;
  summary: {
    orderCount: number;
    grossGmv: number;
    verifiedRevenue: number;
    refundedTotal: number;
    totalDiscounts: number;
    totalCommission: number;
    totalSellerNet: number;
    paidPayouts: number;
    pendingPayouts: number;
  };
  byPaymentMethod: Array<{ method: string; orders: number; total: number }>;
  byStore: Array<{ store_id: number; store_name: string; gross_sales: number; commission_amount: number; seller_earning: number }>;
  dailySeries: Array<{ date: string; orders: number; gross: number; verified: number }>;
}

export interface AdminAnalyticsResponse {
  range: 'today' | '7d' | '30d' | '90d' | 'custom';
  from: string;
  to: string;
  label: string;
  kpis: {
    totalSales: number;
    prevSales: number;
    salesGrowthPct: number;
    allTimeSales: number;
    totalOrders: number;
    prevOrders: number;
    ordersGrowthPct: number;
    allTimeOrders: number;
    totalCustomers: number;
    newCustomers: number;
    prevNewCustomers: number;
    customersGrowthPct: number;
    totalSellers: number;
    activeSellers: number;
    newSellers: number;
    prevNewSellers: number;
    sellersGrowthPct: number;
    averageRating: number;
    ratingCount: number;
    sparklines: {
      sales: number[];
      orders: number[];
      customers: number[];
      sellers: number[];
    };
  };
  series: Array<{
    key: string;
    label: string;
    sales: number;
    orders: number;
  }>;
  topCategoriesScope: 'period' | 'all_time';
  topCategories: Array<{
    categoryId: number | null;
    name: string;
    revenue: number;
    units: number;
    sharePct: number;
  }>;
  topProducts: Array<{
    id: number;
    name: string;
    brand: string;
    image_url: string;
    category_name: string;
    store_name: string;
    units_sold: number;
    revenue: number;
    stock_qty: number;
  }>;
  orderStatusBreakdown: {
    pending: number;
    confirmed: number;
    processing: number;
    shipped: number;
    out_for_delivery: number;
    delivered: number;
    cancelled: number;
    returned: number;
  };
  paymentMethodBreakdown: Array<{
    method: string;
    orders: number;
    amount: number;
  }>;
  recentActivities: Array<{
    id: string;
    type: 'order' | 'seller' | 'review' | 'admin';
    title: string;
    detail: string;
    created_at: string;
  }>;
}

export interface BootstrapData {
  categories: Category[];
  popularCategories?: Category[];
  banners: Banner[];
  stores: Store[];
  deliveryZones: DeliveryZone[];
  paymentMethods: PaymentMethodConfig[];
  faqs: FaqItem[];
  campaigns: Campaign[];
  settings: SiteSettings;
  stats: {
    total_products: number;
    verified_count: number;
    awaiting_count: number;
  };
  recentReviews: Review[];
  homeProducts?: Product[];
}

export interface FacebookConnectionSummary {
  id: number;
  page_id: string;
  page_name: string;
  page_category: string;
  page_picture_url: string;
  page_link: string;
  status: 'connected' | 'token_expired' | 'revoked' | 'disconnected';
  auto_sync_enabled: boolean;
  webhook_subscribed: boolean;
  token_configured: boolean;
  default_store_id: number | null;
  last_checked_at: string;
  last_synced_at: string;
  last_error: string;
  updated_at: string;
}

export interface FacebookSyncItem {
  id: number;
  connection_id: number | null;
  fb_page_id: string;
  fb_post_id: string;
  fb_post_url: string;
  post_message: string;
  post_images: string[];
  post_created_time: string;
  extracted_name: string;
  extracted_description: string;
  extracted_price_bdt: number | null;
  extracted_category_id: number | null;
  extracted_category_name: string;
  extracted_brand: string;
  extracted_stock_qty: number | null;
  ai_confidence: 'high' | 'medium' | 'low';
  ai_model_used: string;
  missing_fields: string[];
  status: 'pending' | 'approved' | 'rejected' | 'failed';
  rejection_reason: string;
  last_error: string;
  retry_count: number;
  published_product_id: number | null;
  published_product_slug?: string;
  reviewed_by: string;
  reviewed_at: string;
  created_at: string;
  updated_at: string;
}

export interface FacebookSyncLog {
  id: number;
  connection_id: number | null;
  trigger_source: string;
  fb_post_id: string;
  status: 'success' | 'partial' | 'failed' | 'skipped';
  items_detected: number;
  items_created: number;
  items_skipped: number;
  items_failed: number;
  error_message: string;
  raw_summary: string;
  created_at: string;
}

export interface FacebookSyncOverview {
  connection: FacebookConnectionSummary | null;
  counts: {
    pending: number;
    approved: number;
    rejected: number;
    failed: number;
    total: number;
  };
  webhookConfig: {
    callbackPath: string;
    verifyTokenConfigured: boolean;
    appSecretConfigured: boolean;
    geminiConfigured: boolean;
  };
  items: FacebookSyncItem[];
  logs: FacebookSyncLog[];
}

export interface FacebookManualPost {
  id: number;
  product_id: number;
  product_name?: string;
  product_slug?: string;
  product_image_url?: string;
  product_selling_price?: number;
  language: 'en' | 'bn' | 'both';
  caption_text: string;
  product_url?: string;
  fb_post_url: string;
  note: string;
  posted_by: string;
  created_at: string;
}

export interface FacebookPublisherProductItem {
  id: number;
  name: string;
  slug: string;
  brand: string;
  description: string;
  category_name: string;
  store_name: string;
  selling_price: number;
  reference_price: number;
  discount_percent: number;
  stock_qty: number;
  condition?: 'new' | 'refurbished';
  free_delivery?: number;
  image_url: string;
  gallery_json?: string;
  status: ProductStatus;
  fb_caption_en: string;
  fb_caption_bn: string;
  fb_posted_at: string;
  fb_post_url: string;
  fb_post_count: number;
  product_url: string;
}

export interface FacebookPublisherOverview {
  facebookPageUrl: string;
  canonicalBaseUrl: string;
  stats: {
    liveReadyCount: number;
    postedLiveCount: number;
    unpostedLiveCount: number;
    totalPostsLogged: number;
  };
  products: FacebookPublisherProductItem[];
  history: FacebookManualPost[];
}

export interface ProductAssistantOutput {
  description: string;
  seoTitle: string;
  seoDescription: string;
  captionEn: string;
  captionBn: string;
  suggestedCategoryName: string;
  modelUsed: string;
  usedFallback: boolean;
}

export type AppView =
  | { name: 'home' }
  | { name: 'catalog'; category?: string; brand?: string; query?: string; flag?: string; store?: string }
  | { name: 'product'; slug: string }
  | { name: 'store'; slug: string }
  | { name: 'wishlist' }
  | { name: 'cart' }
  | { name: 'about' }
  | { name: 'contact' }
  | { name: 'checkout'; directProduct?: { product: Product; quantity: number; variantLabel: string } }
  | { name: 'account'; tab?: 'profile' | 'orders' | 'track' | 'wishlist' | 'reviews' | 'coupons' | 'addresses' | 'loyalty' | 'support' | 'premium' }
  | { name: 'seller' }
  | { name: 'admin' }
  | { name: 'compare' }
  | { name: 'auth'; mode: AuthModalMode | 'forgot' }
  | { name: 'notfound' };

export interface PremiumPlan {
  id: number;
  slug: string;
  target_role: 'customer' | 'seller';
  name: string;
  price_bdt: number;
  duration_days: number;
  badge_label: string;
  benefits_json?: string;
  benefits: string[];
  is_active: number;
  sort_order: number;
}

export interface PremiumPaymentRequest {
  id: number;
  request_code: string;
  user_id: number;
  user_role: 'customer' | 'seller';
  plan_id: number;
  plan_name: string;
  amount_bdt: number;
  payment_method: 'bkash' | 'nagad' | 'rocket';
  sender_number: string;
  trx_id: string;
  screenshot_url: string;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  rejection_reason: string;
  reviewed_by: string;
  reviewed_at: string;
  expires_at: string;
  created_at: string;
  updated_at?: string;
  user_name?: string;
  user_email?: string;
  user_phone?: string;
  store_name?: string;
  duration_days?: number;
  badge_label?: string;
}

export interface OrderReceiptLine {
  productId: number;
  productName: string;
  variantLabel: string;
  storeId: number;
  storeName: string;
  imageUrl: string;
  quantity: number;
  originalUnitPrice: number;
  discountPercent: number;
  discountAmount: number;
  finalUnitPrice: number;
  lineTotal: number;
  fulfillmentStatus: string;
}

export interface OrderReceiptData {
  orderId: number;
  orderNumber: string;
  createdAt: string;
  scope: 'customer' | 'seller';
  sellerStoreName?: string;
  customerName: string;
  phone: string;
  division: string;
  district: string;
  upazila: string;
  fullAddress: string;
  deliveryInstructions: string;
  paymentMethod: string;
  paymentStatus: string;
  orderStatus: string;
  transactionId: string;
  courierName: string;
  trackingNumber: string;
  items: OrderReceiptLine[];
  originalSubtotal: number;
  productDiscountTotal: number;
  couponDiscount: number;
  loyaltyDiscount: number;
  deliveryCharge: number;
  totalPayable: number;
}

export interface SellerRankTier {
  rank: 'Bronze Seller' | 'Silver Seller' | 'Gold Seller' | 'Platinum Seller' | 'Diamond Seller';
  level: number;
  minSalesBdt: number;
  minOrders: number;
  minRating: number;
  maxCancellationRate: number;
  badgeColor: string;
  perks: string[];
}

export interface SellerRankingSummary {
  storeId: number;
  storeName: string;
  sellerId: number;
  sellerName: string;
  currentRank: SellerRankTier['rank'];
  completedSalesBdt: number;
  successfulOrders: number;
  totalOrders: number;
  cancelledOrders: number;
  returnedOrders: number;
  fraudExcludedOrders: number;
  approvedProducts: number;
  avgRating: number;
  reviewCount: number;
  cancellationRate: number;
  deliveryPerformanceRate: number;
  responseRate: number;
  nextRank: SellerRankTier | null;
  progressPercent: number;
  remainingSalesBdt: number;
  remainingOrders: number;
}

export interface SellerRankHistoryEntry {
  id: number;
  store_id: number;
  store_name?: string;
  previous_rank: string;
  new_rank: string;
  completed_sales_amount: number;
  successful_orders_count: number;
  avg_rating: number;
  cancellation_rate: number;
  reason: string;
  created_at: string;
}

export interface MysteryBoxReward {
  id: number;
  title: string;
  description: string;
  image_url: string;
  reward_type: string;
  trigger_type: 'sales_milestone' | 'orders_milestone' | 'rank_tier' | 'manual_gift';
  min_sales_bdt: number;
  min_orders_count: number;
  required_rank: string;
  is_active: number;
  created_by: string;
  created_at: string;
  claim_status?: 'locked' | 'eligible' | 'claimed' | 'approved' | 'distributed' | 'rejected';
  claim_id?: number | null;
  claim_details?: SellerMysteryBoxClaim | null;
}

export interface SellerMysteryBoxClaim {
  id: number;
  reward_id: number;
  store_id: number;
  seller_id: number;
  assignment_source: 'milestone' | 'admin_direct';
  status: 'eligible' | 'claimed' | 'approved' | 'distributed' | 'rejected';
  admin_note: string;
  delivery_details: string;
  claimed_at: string;
  approved_at: string;
  distributed_at: string;
  created_at: string;
  reward_title?: string;
  reward_description?: string;
  reward_image_url?: string;
  reward_type?: string;
  trigger_type?: string;
  store_name?: string;
  seller_rank?: string;
  seller_name?: string;
  seller_email?: string;
}

