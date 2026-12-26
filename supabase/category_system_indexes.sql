-- NEXORA Marketplace — Category System Indexes & Safe Integrity Checks (PostgreSQL / Supabase)
-- ==============================================================================================
-- Safe & idempotent: does NOT drop tables, delete rows, or alter existing data.
-- Run this in Supabase Dashboard -> SQL Editor if desired for optimal category & product query speed.

-- 1. Ensure parent_id column exists and speed up parent-child subcategory traversal
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS parent_id INTEGER REFERENCES public.categories(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_categories_parent_id
  ON public.categories (parent_id);

-- 2. Speed up case-insensitive /category/:slug lookups
CREATE INDEX IF NOT EXISTS idx_categories_slug_lower
  ON public.categories (LOWER(slug));

-- 3. Speed up visible category ordering
CREATE INDEX IF NOT EXISTS idx_categories_visible_sort
  ON public.categories (is_visible, sort_order);

-- 4. Speed up approved/published product filtering by category
CREATE INDEX IF NOT EXISTS idx_products_status_cat
  ON public.products (status, category_id);

CREATE INDEX IF NOT EXISTS idx_products_category
  ON public.products (category_id);

-- 5. Speed up storefront product sorting (featured, best seller, rating)
CREATE INDEX IF NOT EXISTS idx_products_home_active
  ON public.products (status, is_featured, is_best_seller, rating_avg);

-- 6. Diagnostic check (read-only): verify no orphaned product categories exist
-- SELECT p.id, p.name, p.category_id
-- FROM public.products p
-- LEFT JOIN public.categories c ON c.id = p.category_id
-- WHERE c.id IS NULL;

-- 7. Diagnostic check (read-only): verify active approved product counts per category
-- SELECT c.id, c.name, c.slug, c.parent_id, c.is_visible,
--        COUNT(DISTINCT CASE WHEN p.status IN ('approved', 'published') AND s.status = 'active' THEN p.id END) AS active_products,
--        COUNT(DISTINCT p.id) AS total_products
-- FROM public.categories c
-- LEFT JOIN public.products p ON p.category_id = c.id
-- LEFT JOIN public.stores s ON s.id = p.store_id
-- GROUP BY c.id
-- ORDER BY c.sort_order ASC, c.id ASC;
