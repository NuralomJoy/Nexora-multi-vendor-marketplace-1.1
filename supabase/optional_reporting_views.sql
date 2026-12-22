-- NEXORA Marketplace — Optional Read-Only Reporting Views (Supabase)
-- ============================================================================
-- Architecture note:
--   NEXORA already stores sellers, payments, and commissions using normalized
--   tables (users + stores + seller_wallets, payment_submissions +
--   payment_transactions + payment_audit_logs, order_items + seller_ledger).
--   DO NOT create duplicate tables.
--
--   This OPTIONAL script defines read-only views strictly for admin BI /
--   Supabase SQL Editor inspection without modifying or dropping any table
--   or data. Do not run unless you want these convenience views.
--   Because views run with invoker permissions in PostgreSQL 15+, RLS on
--   the underlying tables continues to block anonymous PostgREST access.
-- ============================================================================

CREATE OR REPLACE VIEW public.v_sellers
WITH (security_invoker = true) AS
SELECT
  s.id AS store_id,
  s.owner_user_id AS user_id,
  u.name AS owner_name,
  u.email AS owner_email,
  u.phone AS owner_phone,
  s.name AS store_name,
  s.slug AS store_slug,
  s.status AS store_status,
  s.verified,
  s.commission_rate,
  s.division,
  s.district,
  COALESCE(sw.available_balance, 0) AS available_balance,
  COALESCE(sw.pending_balance, 0) AS pending_balance,
  s.created_at
FROM public.stores s
JOIN public.users u ON u.id = s.owner_user_id
LEFT JOIN public.seller_wallets sw ON sw.store_id = s.id;

CREATE OR REPLACE VIEW public.v_payments
WITH (security_invoker = true) AS
SELECT
  ps.id,
  ps.order_id,
  o.order_number,
  ps.payment_method,
  ps.expected_amount,
  ps.submitted_amount,
  ps.received_amount,
  ps.sender_number,
  ps.trx_id,
  ps.sender_bank_name,
  ps.status,
  ps.rejection_reason,
  ps.reviewed_by,
  ps.reviewed_at,
  ps.created_at,
  ps.updated_at
FROM public.payment_submissions ps
JOIN public.orders o ON o.id = ps.order_id;

CREATE OR REPLACE VIEW public.v_commissions
WITH (security_invoker = true) AS
SELECT
  oi.id AS order_item_id,
  oi.order_id,
  o.order_number,
  oi.store_id,
  s.name AS store_name,
  oi.product_id,
  oi.product_name,
  oi.quantity,
  oi.line_total,
  oi.commission_rate,
  oi.commission_amount,
  oi.seller_earning,
  o.payment_status,
  o.order_status,
  o.created_at
FROM public.order_items oi
JOIN public.orders o ON o.id = oi.order_id
JOIN public.stores s ON s.id = oi.store_id;
