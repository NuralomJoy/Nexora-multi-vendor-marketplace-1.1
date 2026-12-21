-- NEXORA Marketplace — Profiles Table & Profile Images Storage Bucket (Supabase)
-- ============================================================================
-- Run this idempotent script in Supabase Dashboard -> SQL Editor.
-- It creates/updates:
--   1. public.users.username column + case-insensitive unique index
--   2. public.profiles table (full profile details & avatar_url) + backfill
--   3. Row Level Security on public.profiles (blocks direct PostgREST access)
--   4. Private Supabase Storage bucket 'profile-images' (max 4 MB, JPG/PNG/WEBP)
--      plus service_role access policy on storage.objects
-- ============================================================================

-- 1. Ensure username column and unique index exist on public.users
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS username TEXT DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique
  ON public.users (LOWER(username))
  WHERE username IS NOT NULL AND username <> '';

-- 2. Create public.profiles table
CREATE TABLE IF NOT EXISTS public.profiles (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT DEFAULT '',
  gender TEXT DEFAULT '',
  date_of_birth TEXT DEFAULT '',
  address TEXT DEFAULT '',
  avatar_url TEXT DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE INDEX IF NOT EXISTS idx_profiles_user_id
  ON public.profiles(user_id);

-- Backfill any existing users missing a profile row
INSERT INTO public.profiles (user_id, full_name, email, phone)
SELECT u.id, COALESCE(u.name, ''), COALESCE(u.email, ''), COALESCE(u.phone, '')
FROM public.users u
WHERE NOT EXISTS (
  SELECT 1 FROM public.profiles p WHERE p.user_id = u.id
);

-- Enable Row Level Security on public.profiles (server-side API connects via pg/service role)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- 3. Provision Supabase Storage bucket for profile photos
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'profile-images',
  'profile-images',
  false,
  4194304,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 4. Scoped Storage RLS policy (safe in Supabase SQL Editor)
DO $$
BEGIN
  DROP POLICY IF EXISTS "nexora_profile_images_service_role" ON storage.objects;
  CREATE POLICY "nexora_profile_images_service_role"
    ON storage.objects
    FOR ALL
    TO service_role
    USING (bucket_id = 'profile-images')
    WITH CHECK (bucket_id = 'profile-images');
EXCEPTION
  WHEN insufficient_privilege THEN
    NULL;
END $$;
