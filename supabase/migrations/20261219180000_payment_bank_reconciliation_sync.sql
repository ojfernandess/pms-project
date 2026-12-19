-- Pagamentos de reserva (portador + tipo com dias=0) → linha em bank_reconciliation na conta vinculada.

ALTER TABLE public.payment_carriers
  ADD COLUMN IF NOT EXISTS bank_account_id UUID REFERENCES public.bank_accounts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_payment_carriers_bank_account
  ON public.payment_carriers(bank_account_id)
  WHERE bank_account_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.normalize_bank_digits(p_text TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT NULLIF(regexp_replace(COALESCE(p_text, ''), '[^0-9]', '', 'g'), '');
$$;

CREATE OR REPLACE FUNCTION public.resolve_bank_account_for_carrier(
  p_carrier_id UUID,
  p_establishment_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pc public.payment_carriers%ROWTYPE;
  v_bank_id UUID;
  v_est UUID;
BEGIN
  IF p_carrier_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_pc FROM public.payment_carriers WHERE id = p_carrier_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_est := COALESCE(p_establishment_id, v_pc.establishment_id);
  IF v_est IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_pc.bank_account_id IS NOT NULL
     AND public.establishment_can_use_bank_account(v_pc.bank_account_id, v_est) THEN
    RETURN v_pc.bank_account_id;
  END IF;

  SELECT ba.id INTO v_bank_id
  FROM public.bank_accounts ba
  WHERE ba.is_active = true
    AND public.establishment_can_use_bank_account(ba.id, v_est)
    AND public.normalize_bank_digits(ba.agency_number) IS NOT NULL
    AND public.normalize_bank_digits(ba.account_number) IS NOT NULL
    AND public.normalize_bank_digits(ba.agency_number) = public.normalize_bank_digits(v_pc.agency)
    AND public.normalize_bank_digits(ba.account_number) = public.normalize_bank_digits(v_pc.account)
  ORDER BY (ba.establishment_id = v_est) DESC, ba.is_default DESC
  LIMIT 1;

  RETURN v_bank_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_payment_to_bank_reconciliation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_establishment_id UUID;
  v_payment_days INT := 0;
  v_bank_id UUID;
  v_ba public.bank_accounts%ROWTYPE;
  v_tx_date DATE;
  v_res_code TEXT;
  v_status TEXT;
  v_type TEXT;
  v_desc TEXT;
BEGIN
  IF COALESCE(NEW.is_refund, false) THEN
    RETURN NEW;
  END IF;

  IF NEW.carrier_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bank_reconciliation br WHERE br.matched_payment_id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  v_establishment_id := NEW.establishment_id;
  IF v_establishment_id IS NULL THEN
    SELECT r.establishment_id INTO v_establishment_id
    FROM public.reservations r
    WHERE r.id = NEW.reservation_id;
  END IF;

  IF v_establishment_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.payment_type_id IS NOT NULL THEN
    SELECT COALESCE(pt.payment_days, 0) INTO v_payment_days
    FROM public.payment_types pt
    WHERE pt.id = NEW.payment_type_id;
  END IF;

  v_bank_id := public.resolve_bank_account_for_carrier(NEW.carrier_id, v_establishment_id);
  IF v_bank_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_ba FROM public.bank_accounts WHERE id = v_bank_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  v_tx_date := (NEW.payment_date)::date + v_payment_days;

  SELECT r.reservation_code INTO v_res_code
  FROM public.reservations r
  WHERE r.id = NEW.reservation_id;

  v_desc := COALESCE(
    NULLIF(trim(NEW.notes), ''),
  format('Pagamento reserva %s', COALESCE(v_res_code, NEW.reservation_id::text)));

  v_type := CASE WHEN COALESCE(NEW.amount, 0) < 0 THEN 'debit' ELSE 'credit' END;
  v_status := CASE
    WHEN v_payment_days = 0 THEN 'auto_matched'
    ELSE 'pending'
  END;

  INSERT INTO public.bank_reconciliation (
    establishment_id,
    bank_account_id,
    bank_name,
    account_number,
    transaction_date,
    amount,
    description,
    transaction_type,
    import_source,
    import_date,
    matched_payment_id,
    reconciliation_status,
    matched_at,
    matching_rules,
    metadata
  ) VALUES (
    v_establishment_id,
    v_bank_id,
    v_ba.bank_name,
    v_ba.account_number,
    v_tx_date,
    ABS(NEW.amount),
    v_desc,
    v_type,
    'pms_payment',
    NOW(),
    NEW.id,
    v_status,
    CASE WHEN v_status = 'auto_matched' THEN NOW() ELSE NULL END,
    CASE WHEN v_status = 'auto_matched' THEN '["Pagamento PMS vinculado ao portador/conta"]'::jsonb ELSE NULL END,
    jsonb_build_object(
      'payment_id', NEW.id,
      'reservation_id', NEW.reservation_id,
      'payment_days', v_payment_days,
      'carrier_id', NEW.carrier_id
    )
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_sync_payment_to_bank_reconciliation ON public.payments;
CREATE TRIGGER trigger_sync_payment_to_bank_reconciliation
  AFTER INSERT ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_payment_to_bank_reconciliation();

COMMENT ON FUNCTION public.sync_payment_to_bank_reconciliation IS
  'Cria linha em bank_reconciliation quando o portador resolve uma conta bancária (PIX 0 dias → auto_matched).';

-- Pagamentos já existentes (últimos 90 dias, dias=0, com portador)
INSERT INTO public.bank_reconciliation (
  establishment_id,
  bank_account_id,
  bank_name,
  account_number,
  transaction_date,
  amount,
  description,
  transaction_type,
  import_source,
  import_date,
  matched_payment_id,
  reconciliation_status,
  matched_at,
  matching_rules,
  metadata
)
SELECT
  COALESCE(p.establishment_id, r.establishment_id),
  ba_id.bank_id,
  ba.bank_name,
  ba.account_number,
  (p.payment_date)::date + COALESCE(pt.payment_days, 0),
  ABS(p.amount),
  COALESCE(NULLIF(trim(p.notes), ''), format('Pagamento reserva %s', COALESCE(r.reservation_code, p.reservation_id::text))),
  'credit',
  'pms_payment',
  NOW(),
  p.id,
  CASE WHEN COALESCE(pt.payment_days, 0) = 0 THEN 'auto_matched' ELSE 'pending' END,
  CASE WHEN COALESCE(pt.payment_days, 0) = 0 THEN NOW() ELSE NULL END,
  CASE WHEN COALESCE(pt.payment_days, 0) = 0 THEN '["Backfill pagamento PMS"]'::jsonb ELSE NULL END,
  jsonb_build_object('payment_id', p.id, 'backfill', true)
FROM public.payments p
JOIN public.reservations r ON r.id = p.reservation_id
LEFT JOIN public.payment_types pt ON pt.id = p.payment_type_id
CROSS JOIN LATERAL (
  SELECT public.resolve_bank_account_for_carrier(p.carrier_id, COALESCE(p.establishment_id, r.establishment_id)) AS bank_id
) ba_id
JOIN public.bank_accounts ba ON ba.id = ba_id.bank_id
WHERE COALESCE(p.is_refund, false) = false
  AND p.carrier_id IS NOT NULL
  AND ba_id.bank_id IS NOT NULL
  AND p.payment_date >= (CURRENT_DATE - INTERVAL '90 days')
  AND NOT EXISTS (
    SELECT 1 FROM public.bank_reconciliation br WHERE br.matched_payment_id = p.id
  );