-- Garante UNIQUE(reservation_id) exigido por Prisma upsert e Supabase onConflict.
-- Ambientes antigos podem ter só idx_checkin_charges_reservation (não único).

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY reservation_id
      ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
    ) AS rn
  FROM public.checkin_charges
),
dupes AS (SELECT id FROM ranked WHERE rn > 1)
DELETE FROM public.checkin_charge_logs
WHERE checkin_charge_id IN (SELECT id FROM dupes);

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY reservation_id
      ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
    ) AS rn
  FROM public.checkin_charges
)
DELETE FROM public.checkin_charges c
USING ranked r
WHERE c.id = r.id AND r.rn > 1;

DO $$
BEGIN
  ALTER TABLE public.checkin_charges
    ADD CONSTRAINT checkin_charges_reservation_id_key UNIQUE (reservation_id);
EXCEPTION
  WHEN duplicate_object THEN
    NULL;
  WHEN duplicate_table THEN
    NULL;
END $$;