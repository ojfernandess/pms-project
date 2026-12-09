-- Check-out automático (espelho de supabase/migrations/20261209100000_auto_checkout_settings.sql)

ALTER TABLE public.hotel_settings
  ADD COLUMN IF NOT EXISTS auto_checkout_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.hotel_settings
  ADD COLUMN IF NOT EXISTS auto_checkout_time TIME NOT NULL DEFAULT '12:00:00'::time;

COMMENT ON COLUMN public.hotel_settings.auto_checkout_enabled IS
  'Quando true, reservas em check-in com data de check-out vencida são finalizadas automaticamente após auto_checkout_time (fuso timezone).';

COMMENT ON COLUMN public.hotel_settings.auto_checkout_time IS
  'Horário mínimo (no fuso do estabelecimento) a partir do qual o job de check-out automático pode efetivar saídas no dia do check-out.';

ALTER TABLE public.reservations
  ADD COLUMN IF NOT EXISTS auto_checkout_disabled BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.reservations.auto_checkout_disabled IS
  'Quando true, check-out automático não se aplica (ex.: após extensão de estadia).';

CREATE INDEX IF NOT EXISTS idx_reservations_auto_checkout_candidates
  ON public.reservations (establishment_id, checkout_date)
  WHERE status = 'checkedin' AND auto_checkout_disabled = false AND room_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.trg_reservations_suppress_auto_checkout_on_extension()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.checkout_date IS DISTINCT FROM OLD.checkout_date
     AND NEW.checkout_date > OLD.checkout_date
  THEN
    NEW.auto_checkout_disabled := true;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reservations_suppress_auto_checkout_on_extension ON public.reservations;
CREATE TRIGGER reservations_suppress_auto_checkout_on_extension
  BEFORE UPDATE OF checkout_date ON public.reservations
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_reservations_suppress_auto_checkout_on_extension();

CREATE OR REPLACE FUNCTION public.trg_reservation_extensions_disable_auto_checkout()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'confirmed'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status)
  THEN
    UPDATE public.reservations
    SET auto_checkout_disabled = true,
        updated_at = NOW()
    WHERE id = NEW.reservation_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reservation_extensions_disable_auto_checkout ON public.reservation_extensions;
CREATE TRIGGER reservation_extensions_disable_auto_checkout
  AFTER INSERT OR UPDATE OF status ON public.reservation_extensions
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_reservation_extensions_disable_auto_checkout();