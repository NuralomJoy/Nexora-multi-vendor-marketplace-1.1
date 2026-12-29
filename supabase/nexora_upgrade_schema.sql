-- NEXORA Marketplace Upgrade Schema (Supabase PostgreSQL)
-- Covers:
--   1. Support Ticket System v2 (codes, attachments, customer/seller accounts, threaded messages, waiting_customer)
--   2. Premium Membership Plans & Manual Payment Approval Queue (bKash/Nagad/Rocket)
--   3. Seller AI Support Mode (ai_conversations.mode='seller', ai_messages.sender_role='seller')
--   4. Seller 5-Tier Ranking & Mystery Box Rewards (anti-duplicate UNIQUE(reward_id, store_id))
--   5. Rich Notification Metadata (metadata_json for Seller Order Notifications)

ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_plan_id INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_plan_name TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_expires_at TEXT DEFAULT '';

ALTER TABLE stores ADD COLUMN IF NOT EXISTS seller_rank TEXT NOT NULL DEFAULT 'Bronze Seller';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS rank_updated_at TEXT DEFAULT '';

ALTER TABLE notifications ADD COLUMN IF NOT EXISTS metadata_json TEXT NOT NULL DEFAULT '{}';

ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS ticket_code TEXT DEFAULT '';
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS account_type TEXT NOT NULL DEFAULT 'customer';
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS attachment_url TEXT DEFAULT '';

DO $$ BEGIN
  ALTER TABLE support_tickets DROP CONSTRAINT IF EXISTS support_tickets_status_check;
  ALTER TABLE support_tickets ADD CONSTRAINT support_tickets_status_check
    CHECK(status IN ('open', 'in_progress', 'waiting_customer', 'resolved', 'closed'));
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE ai_conversations DROP CONSTRAINT IF EXISTS ai_conversations_mode_check;
  ALTER TABLE ai_conversations ADD CONSTRAINT ai_conversations_mode_check
    CHECK(mode IN ('customer', 'seller', 'admin'));
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE ai_messages DROP CONSTRAINT IF EXISTS ai_messages_sender_role_check;
  ALTER TABLE ai_messages ADD CONSTRAINT ai_messages_sender_role_check
    CHECK(sender_role IN ('customer', 'seller', 'ai', 'admin'));
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS support_ticket_messages (
  id SERIAL PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  sender_name TEXT NOT NULL,
  sender_role TEXT NOT NULL CHECK(sender_role IN ('customer', 'seller', 'admin', 'system')),
  message TEXT NOT NULL,
  attachment_url TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX IF NOT EXISTS idx_ticket_msgs_ticket ON support_ticket_messages(ticket_id, id);

CREATE TABLE IF NOT EXISTS premium_plans (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  target_role TEXT NOT NULL CHECK(target_role IN ('customer', 'seller')),
  name TEXT NOT NULL,
  price_bdt INTEGER NOT NULL CHECK(price_bdt >= 0),
  duration_days INTEGER NOT NULL DEFAULT 30,
  benefits_json TEXT NOT NULL DEFAULT '[]',
  badge_label TEXT DEFAULT 'PREMIUM',
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS premium_payment_requests (
  id SERIAL PRIMARY KEY,
  request_code TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_role TEXT NOT NULL CHECK(user_role IN ('customer', 'seller')),
  plan_id INTEGER NOT NULL REFERENCES premium_plans(id) ON DELETE RESTRICT,
  plan_name TEXT NOT NULL,
  amount_bdt INTEGER NOT NULL CHECK(amount_bdt > 0),
  payment_method TEXT NOT NULL CHECK(payment_method IN ('bkash', 'nagad', 'rocket')),
  sender_number TEXT NOT NULL,
  trx_id TEXT NOT NULL,
  trx_id_norm TEXT NOT NULL,
  screenshot_url TEXT DEFAULT '',
  note TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
  rejection_reason TEXT DEFAULT '',
  reviewed_by TEXT DEFAULT '',
  reviewed_at TEXT DEFAULT '',
  expires_at TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX IF NOT EXISTS idx_prem_req_user ON premium_payment_requests(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_prem_req_status ON premium_payment_requests(status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_premium_trx_unique
  ON premium_payment_requests(payment_method, trx_id_norm)
  WHERE trx_id_norm <> '' AND status IN ('pending', 'approved');

CREATE TABLE IF NOT EXISTS seller_rank_history (
  id SERIAL PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  previous_rank TEXT NOT NULL,
  new_rank TEXT NOT NULL,
  completed_sales_amount INTEGER NOT NULL DEFAULT 0,
  successful_orders_count INTEGER NOT NULL DEFAULT 0,
  avg_rating DOUBLE PRECISION NOT NULL DEFAULT 0,
  cancellation_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  reason TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX IF NOT EXISTS idx_rank_hist_store ON seller_rank_history(store_id, id);

CREATE TABLE IF NOT EXISTS mystery_box_rewards (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  image_url TEXT DEFAULT '',
  reward_type TEXT NOT NULL DEFAULT 'mystery_box',
  trigger_type TEXT NOT NULL DEFAULT 'sales_milestone' CHECK(trigger_type IN ('sales_milestone', 'orders_milestone', 'rank_tier', 'manual_gift')),
  min_sales_bdt INTEGER NOT NULL DEFAULT 0,
  min_orders_count INTEGER NOT NULL DEFAULT 0,
  required_rank TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS seller_mystery_box_claims (
  id SERIAL PRIMARY KEY,
  reward_id INTEGER NOT NULL REFERENCES mystery_box_rewards(id) ON DELETE CASCADE,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assignment_source TEXT NOT NULL DEFAULT 'milestone' CHECK(assignment_source IN ('milestone', 'admin_direct')),
  status TEXT NOT NULL DEFAULT 'claimed' CHECK(status IN ('eligible', 'claimed', 'approved', 'distributed', 'rejected')),
  admin_note TEXT DEFAULT '',
  delivery_details TEXT DEFAULT '',
  claimed_at TEXT DEFAULT '',
  approved_at TEXT DEFAULT '',
  distributed_at TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  UNIQUE(reward_id, store_id)
);
CREATE INDEX IF NOT EXISTS idx_mystery_claims_store ON seller_mystery_box_claims(store_id, status);

-- Enable RLS for direct Supabase PostgREST protection (server connects via privileged pool)
ALTER TABLE public.support_ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.premium_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.premium_payment_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seller_rank_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mystery_box_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seller_mystery_box_claims ENABLE ROW LEVEL SECURITY;
