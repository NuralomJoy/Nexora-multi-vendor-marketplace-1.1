-- NEXORA Marketplace — Supabase Row Level Security (RLS) Hardening
-- ============================================================================
-- Architecture note:
--   NEXORA accesses Supabase PostgreSQL strictly from the server-side API
--   (Vercel api/index.ts, Netlify Functions, or Node server.ts) via pg + DATABASE_URL.
--   The browser never queries Supabase tables directly using the anon/publishable key.
--
--   Run this optional idempotent script in Supabase Dashboard -> SQL Editor AFTER
--   the first API call initializes all tables (or after tables exist).
--   Enabling RLS with no public anon/authenticated policies blocks direct public
--   PostgREST API access while keeping NEXORA's privileged server connection working.
-- ============================================================================

DO $$
DECLARE
  tbl text;
  nexora_tables text[] := ARRAY[
    'activity_logs',
    'addresses',
    'admin_roles',
    'admin_security',
    'ai_admin_logs',
    'ai_conversations',
    'ai_feedback',
    'ai_knowledge_base',
    'ai_messages',
    'ai_order_requests',
    'ai_response_cache',
    'ai_usage_logs',
    'banners',
    'campaigns',
    'cart_items',
    'categories',
    'coupon_redemptions',
    'coupons',
    'courier_shipments',
    'courier_webhook_logs',
    'customer_ai_preferences',
    'delivery_zones',
    'facebook_connections',
    'facebook_manual_posts',
    'facebook_sync_items',
    'facebook_sync_logs',
    'faqs',
    'fraud_alerts',
    'loyalty_transactions',
    'notifications',
    'order_items',
    'orders',
    'password_reset_tokens',
    'payment_audit_logs',
    'payment_methods',
    'payment_submissions',
    'payment_transactions',
    'payouts',
    'products',
    'profiles',
    'rate_limits',
    'referrals',
    'return_requests',
    'reviews',
    'schema_migrations',
    'seller_ledger',
    'seller_wallets',
    'settings_history',
    'site_settings',
    'stores',
    'support_agents',
    'support_tickets',
    'users',
    'wishlists'
  ];
BEGIN
  FOREACH tbl IN ARRAY nexora_tables LOOP
    IF EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = tbl
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    END IF;
  END LOOP;
END $$;
