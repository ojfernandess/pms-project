-- Planos tarifários por categoria na página pública (override vs hotel_settings)
-- Aplicar no Postgres de produção se o backend ainda não tiver subido com SchemaReadinessService atualizado.
-- Idêntico a: supabase/migrations/20261201120000_room_category_public_pricing_plans.sql

ALTER TABLE public.room_categories
  ADD COLUMN IF NOT EXISTS public_pricing_plan_1_inherit BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS public_pricing_plan_1_id UUID REFERENCES public.pricing_plans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS public_pricing_plan_1_title TEXT,
  ADD COLUMN IF NOT EXISTS public_pricing_plan_2_inherit BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS public_pricing_plan_2_id UUID REFERENCES public.pricing_plans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS public_pricing_plan_2_title TEXT;

CREATE INDEX IF NOT EXISTS idx_room_categories_public_pricing_plan_1_id
  ON public.room_categories(public_pricing_plan_1_id)
  WHERE public_pricing_plan_1_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_room_categories_public_pricing_plan_2_id
  ON public.room_categories(public_pricing_plan_2_id)
  WHERE public_pricing_plan_2_id IS NOT NULL;