-- NEXORA 1.1 — Secure Admin Roles & 3-Factor Admin Security Schema
-- ============================================================================
-- Run this idempotent script in Supabase Dashboard -> SQL Editor if you want to
-- provision or inspect the admin_roles and admin_security tables directly.
-- Note: NEXORA also applies migration 008_admin_security_and_roles automatically
-- on API startup via server/db.ts.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.admin_roles (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  role_name TEXT NOT NULL DEFAULT 'Super Admin',
  permissions_json TEXT NOT NULL DEFAULT '["*"]',
  is_active INTEGER NOT NULL DEFAULT 1,
  assigned_by INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS public.admin_security (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  passcode_hash TEXT NOT NULL DEFAULT '',
  passcode_source TEXT NOT NULL DEFAULT 'env' CHECK(passcode_source IN ('env', 'claim', 'rotated')),
  passcode_updated_at TEXT NOT NULL DEFAULT '',
  password_updated_at TEXT NOT NULL DEFAULT '',
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT NOT NULL DEFAULT '',
  last_login_at TEXT NOT NULL DEFAULT '',
  last_login_ip TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE INDEX IF NOT EXISTS idx_admin_roles_user ON public.admin_roles(user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_admin_security_user ON public.admin_security(user_id);

-- Backfill existing admin users idempotently
INSERT INTO public.admin_roles (user_id, role_name, permissions_json, is_active)
SELECT id, COALESCE(NULLIF(admin_label, ''), 'Super Admin'), COALESCE(NULLIF(admin_permissions, ''), '["*"]'),
       CASE WHEN COALESCE(is_suspended, 0) = 0 THEN 1 ELSE 0 END
FROM public.users
WHERE role = 'admin'
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.admin_security (user_id, passcode_hash, passcode_source)
SELECT id, '', 'env'
FROM public.users
WHERE role = 'admin'
ON CONFLICT (user_id) DO NOTHING;

-- Enable Row Level Security (server-side pg connection bypasses RLS; PostgREST anon/authenticated blocked)
ALTER TABLE public.admin_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_security ENABLE ROW LEVEL SECURITY;
