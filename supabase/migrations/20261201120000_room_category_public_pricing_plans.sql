-- Planos tarifários por categoria na página pública (override opcional vs. hotel_settings)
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

COMMENT ON COLUMN public.room_categories.public_pricing_plan_1_inherit IS
  'Quando true, usa public_pricing_plan_1_* de hotel_settings na página pública.';
COMMENT ON COLUMN public.room_categories.public_pricing_plan_2_inherit IS
  'Quando true, usa public_pricing_plan_2_* de hotel_settings na página pública.';