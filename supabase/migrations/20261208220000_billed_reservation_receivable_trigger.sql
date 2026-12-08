-- O faturamento é gravado DEPOIS do create (persistReservationBillingMeta).
-- O trigger antigo só reagia a status/amount/datas — não a billing_mode/crm_company_id.

DROP TRIGGER IF EXISTS trigger_auto_create_receivable_on_reservation_update ON public.reservations;

CREATE TRIGGER trigger_auto_create_receivable_on_reservation_update
  AFTER UPDATE ON public.reservations
  FOR EACH ROW
  WHEN (
    NEW.status IS DISTINCT FROM OLD.status
    OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
    OR NEW.paid_amount IS DISTINCT FROM OLD.paid_amount
    OR NEW.checkin_date IS DISTINCT FROM OLD.checkin_date
    OR NEW.checkout_date IS DISTINCT FROM OLD.checkout_date
    OR NEW.billing_mode IS DISTINCT FROM OLD.billing_mode
    OR NEW.crm_company_id IS DISTINCT FROM OLD.crm_company_id
    OR NEW.billing_details IS DISTINCT FROM OLD.billing_details
  )
  EXECUTE FUNCTION public.auto_create_receivable_from_reservation();

-- Backfill: reservas faturadas sem título empresa (requer 20261208210000 aplicada)
DO $$
DECLARE
  v_id UUID;
  v_finalize BOOLEAN;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'reservations' AND column_name = 'billing_mode'
  ) THEN
    RAISE NOTICE 'Skip backfill billed AR: coluna billing_mode ausente';
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.routines
    WHERE routine_schema = 'public'
      AND routine_name = 'sync_billed_reservation_company_receivable'
  ) THEN
    RAISE NOTICE 'Skip backfill: aplique 20261208210000_sync_company_receivable_on_billed_reservation.sql antes';
    RETURN;
  END IF;

  FOR v_id, v_finalize IN
    SELECT r.id, (r.status = 'checkedout')
    FROM public.reservations r
    WHERE COALESCE(r.billing_mode, 'prepaid') IN ('invoiced', 'mixed')
      AND r.crm_company_id IS NOT NULL
      AND r.status NOT IN ('cancelled', 'no_show')
      AND NOT EXISTS (
        SELECT 1 FROM public.accounts_receivable ar
        WHERE ar.reservation_id = r.id
          AND ar.status <> 'cancelled'
          AND COALESCE(ar.metadata ->> 'billing_scope', '') = 'company'
      )
  LOOP
    PERFORM public.sync_billed_reservation_company_receivable(v_id, NULL, v_finalize);
  END LOOP;
END $$;