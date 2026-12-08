-- Reserva Faturada — Fase 3: City Ledger (transferência idempotente no checkout + sync por escopo)

CREATE OR REPLACE FUNCTION public.reservation_billing_alloc_payer(
  p_mode TEXT,
  p_allocation JSONB,
  p_key TEXT
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN COALESCE(p_mode, 'prepaid') = 'prepaid' THEN 'guest'
    WHEN COALESCE(p_allocation ->> p_key, 'company') = 'guest' THEN 'guest'
    ELSE 'company'
  END;
$$;

CREATE OR REPLACE FUNCTION public.reservation_billing_split_amounts(p_reservation_id UUID)
RETURNS TABLE (
  company_amount NUMERIC(12, 2),
  guest_amount NUMERIC(12, 2),
  total_amount NUMERIC(12, 2)
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_res public.reservations%ROWTYPE;
  v_alloc JSONB;
  v_mode TEXT;
  v_base NUMERIC(12, 2);
  v_company NUMERIC(12, 2) := 0;
  v_guest NUMERIC(12, 2) := 0;
  v_line NUMERIC(12, 2);
  v_key TEXT;
  v_payer TEXT;
  r_fee RECORD;
BEGIN
  SELECT * INTO v_res FROM public.reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN
    company_amount := 0;
    guest_amount := 0;
    total_amount := 0;
    RETURN NEXT;
    RETURN;
  END IF;

  v_mode := COALESCE(v_res.billing_mode, 'prepaid');
  v_alloc := COALESCE(v_res.billing_details -> 'allocation', '{}'::jsonb);
  v_base := ROUND(COALESCE(v_res.total_amount, 0), 2);

  v_payer := public.reservation_billing_alloc_payer(v_mode, v_alloc, 'base');
  IF v_base > 0 THEN
    IF v_payer = 'company' THEN v_company := v_company + v_base;
    ELSE v_guest := v_guest + v_base;
    END IF;
  END IF;

  FOR r_fee IN
    SELECT
      rsf.id,
      ROUND(COALESCE(rsf.amount, 0) * COALESCE(rsf.quantity, 1), 2) AS line_amount
    FROM public.reservation_service_fees rsf
    WHERE rsf.reservation_id = p_reservation_id
  LOOP
    v_line := GREATEST(0, r_fee.line_amount);
    IF v_line <= 0 THEN
      CONTINUE;
    END IF;
    v_key := 'fee-' || r_fee.id::text;
    v_payer := public.reservation_billing_alloc_payer(v_mode, v_alloc, v_key);
    IF v_payer = 'company' THEN v_company := v_company + v_line;
    ELSE v_guest := v_guest + v_line;
    END IF;
  END LOOP;

  company_amount := ROUND(v_company, 2);
  guest_amount := ROUND(v_guest, 2);
  total_amount := ROUND(v_company + v_guest, 2);
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.reservation_receivable_for_scope(
  p_reservation_id UUID,
  p_scope TEXT
)
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT ar.id
  FROM public.accounts_receivable ar
  WHERE ar.reservation_id = p_reservation_id
    AND ar.origin = 'reservation'
    AND ar.status <> 'cancelled'
    AND COALESCE(ar.metadata ->> 'billing_scope', CASE WHEN p_scope = 'guest' THEN 'guest' ELSE 'company' END) = p_scope
  ORDER BY ar.created_at DESC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.recalculate_accounts_receivable_paid(p_ar_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ar public.accounts_receivable%ROWTYPE;
  v_res_paid NUMERIC(12, 2) := 0;
  v_settlement_paid NUMERIC(12, 2);
  v_total_paid NUMERIC(12, 2);
  v_status TEXT;
  v_scope TEXT;
  v_guest_part NUMERIC(12, 2);
  v_split RECORD;
BEGIN
  SELECT * INTO v_ar FROM public.accounts_receivable WHERE id = p_ar_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_scope := COALESCE(v_ar.metadata ->> 'billing_scope', '');

  IF v_ar.reservation_id IS NOT NULL AND v_scope <> 'company' THEN
    SELECT COALESCE(paid_amount, 0) INTO v_res_paid
    FROM public.reservations
    WHERE id = v_ar.reservation_id;

    IF v_scope = 'guest' THEN
      SELECT guest_amount INTO v_guest_part
      FROM public.reservation_billing_split_amounts(v_ar.reservation_id);
      v_res_paid := LEAST(GREATEST(v_res_paid, 0), COALESCE(v_guest_part, 0));
    END IF;
  END IF;

  v_settlement_paid := financial_settlement_sum_for_receivable(p_ar_id);
  v_total_paid := LEAST(v_ar.amount, GREATEST(v_res_paid, 0) + GREATEST(v_settlement_paid, 0));

  IF v_total_paid <= 0.02 THEN
    v_status := CASE WHEN v_ar.due_date < CURRENT_DATE THEN 'overdue' ELSE 'pending' END;
  ELSIF v_total_paid + 0.02 >= v_ar.amount THEN
    v_status := 'paid';
  ELSIF v_ar.due_date < CURRENT_DATE THEN
    v_status := 'overdue';
  ELSE
    v_status := 'partial';
  END IF;

  UPDATE public.accounts_receivable
  SET paid_amount = v_total_paid,
      status = v_status,
      paid_date = CASE WHEN v_status = 'paid' THEN COALESCE(paid_date, CURRENT_DATE) ELSE paid_date END,
      updated_at = NOW()
  WHERE id = p_ar_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_reservation_guest_receivable(p_res public.reservations)
RETURNS VOID
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_guest_amt NUMERIC(12, 2);
  v_paid NUMERIC(12, 2);
  v_guest_paid NUMERIC(12, 2);
  v_balance NUMERIC(12, 2);
  v_existing_id UUID;
  v_guest_name TEXT;
  v_guest_client UUID;
  v_status TEXT;
  v_due DATE;
  v_eps CONSTANT NUMERIC := 0.02;
BEGIN
  SELECT guest_amount INTO v_guest_amt
  FROM public.reservation_billing_split_amounts(p_res.id);

  v_existing_id := public.reservation_receivable_for_scope(p_res.id, 'guest');
  v_guest_client := COALESCE(p_res.guest_id, p_res.client_id);

  IF COALESCE(v_guest_amt, 0) <= v_eps THEN
    IF v_existing_id IS NOT NULL THEN
      UPDATE public.accounts_receivable
      SET status = 'cancelled', updated_at = NOW()
      WHERE id = v_existing_id AND status <> 'cancelled';
    END IF;
    RETURN;
  END IF;

  v_paid := COALESCE(p_res.paid_amount, 0);
  v_guest_paid := LEAST(v_paid, v_guest_amt);
  v_balance := GREATEST(0, ROUND(v_guest_amt - v_guest_paid, 2));
  v_due := COALESCE(p_res.checkin_date, CURRENT_DATE);

  SELECT full_name INTO v_guest_name
  FROM public.clients
  WHERE id = v_guest_client
  LIMIT 1;

  IF v_balance <= v_eps THEN
    IF v_existing_id IS NOT NULL THEN
      UPDATE public.accounts_receivable
      SET amount = v_guest_amt,
          paid_amount = v_guest_paid,
          status = 'paid',
          paid_date = COALESCE(paid_date, CURRENT_DATE),
          updated_at = NOW()
      WHERE id = v_existing_id;
    END IF;
    RETURN;
  END IF;

  IF v_guest_paid > v_eps THEN
    v_status := 'partial';
  ELSE
    v_status := 'pending';
  END IF;
  IF v_due < CURRENT_DATE THEN
    v_status := 'overdue';
  END IF;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.accounts_receivable
    SET amount = v_guest_amt,
        client_id = v_guest_client,
        debtor_type = 'guest',
        debtor_name = COALESCE(v_guest_name, p_res.guest_name, 'Hóspede'),
        due_date = v_due,
        description = COALESCE(
          'Reserva ' || p_res.reservation_code || ' — saldo hóspede',
          description
        ),
        metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
          'billing_scope', 'guest',
          'reservation_code', p_res.reservation_code,
          'guest_portion', v_guest_amt,
          'open_balance', v_balance
        ),
        updated_at = NOW()
    WHERE id = v_existing_id;
    PERFORM public.recalculate_accounts_receivable_paid(v_existing_id);
    RETURN;
  END IF;

  INSERT INTO public.accounts_receivable (
    establishment_id,
    reservation_id,
    client_id,
    debtor_type,
    debtor_name,
    description,
    amount,
    paid_amount,
    due_date,
    issue_date,
    origin,
    type,
    status,
    metadata,
    created_by
  ) VALUES (
    p_res.establishment_id,
    p_res.id,
    v_guest_client,
    'guest',
    COALESCE(v_guest_name, p_res.guest_name, 'Hóspede'),
    'Reserva ' || p_res.reservation_code || ' — saldo hóspede',
    v_guest_amt,
    v_guest_paid,
    v_due,
    CURRENT_DATE,
    'reservation',
    'reservation',
    v_status,
    jsonb_build_object(
      'billing_scope', 'guest',
      'reservation_code', p_res.reservation_code,
      'guest_portion', v_guest_amt,
      'open_balance', v_balance
    ),
    p_res.created_by
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_reservation_to_receivable(
  p_reservation_id UUID,
  p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_res public.reservations%ROWTYPE;
  v_company_amt NUMERIC(12, 2);
  v_existing_id UUID;
  v_client_id UUID;
  v_crm public.crm_companies%ROWTYPE;
  v_bill_name TEXT;
  v_bill_document TEXT;
  v_guest_name TEXT;
  v_due DATE;
  v_issue DATE;
  v_status TEXT;
  v_details JSONB;
  v_eps CONSTANT NUMERIC := 0.02;
  v_ar_id UUID;
  v_idempotent BOOLEAN := false;
BEGIN
  SELECT * INTO v_res FROM public.reservations WHERE id = p_reservation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reserva não encontrada';
  END IF;

  IF COALESCE(v_res.billing_mode, 'prepaid') NOT IN ('invoiced', 'mixed') THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'not_billed_mode');
  END IF;

  IF v_res.crm_company_id IS NULL THEN
    RAISE EXCEPTION 'Reserva faturada sem empresa vinculada';
  END IF;

  IF v_res.status <> 'checkedout' THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'not_checked_out');
  END IF;

  IF is_parking_mirror_reservation(v_res) THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'parking_mirror');
  END IF;

  SELECT company_amount INTO v_company_amt
  FROM public.reservation_billing_split_amounts(v_res.id);

  v_details := COALESCE(v_res.billing_details, '{}'::jsonb);
  v_existing_id := public.reservation_receivable_for_scope(v_res.id, 'company');

  IF COALESCE(v_company_amt, 0) <= v_eps THEN
    IF v_existing_id IS NOT NULL THEN
      v_idempotent := true;
      v_ar_id := v_existing_id;
    ELSE
      v_details := v_details || jsonb_build_object(
        'company_billing_status', 'nothing_to_invoice',
        'transferred_at', NOW()
      );
      UPDATE public.reservations
      SET billing_details = v_details, updated_at = NOW()
      WHERE id = v_res.id;
      RETURN jsonb_build_object('skipped', true, 'reason', 'zero_company_amount');
    END IF;
  ELSE
    SELECT client_id INTO v_client_id
    FROM public.crm_company_billing_clients
    WHERE crm_company_id = v_res.crm_company_id
      AND establishment_id = v_res.establishment_id;

    IF v_client_id IS NULL THEN
      v_client_id := v_res.client_id;
    END IF;

    IF v_client_id IS NULL THEN
      RAISE EXCEPTION 'Cliente financeiro da empresa não encontrado — sincronize em CRM/Empresas';
    END IF;

    SELECT * INTO v_crm FROM public.crm_companies WHERE id = v_res.crm_company_id;

    SELECT full_name, document_number INTO v_bill_name, v_bill_document
    FROM public.clients WHERE id = v_client_id;

    SELECT full_name INTO v_guest_name
    FROM public.clients
    WHERE id = COALESCE(v_res.guest_id, v_res.client_id)
    LIMIT 1;

    v_issue := CURRENT_DATE;
    v_due := NULLIF(v_details ->> 'due_date', '')::date;
    IF v_due IS NULL THEN
      v_due := COALESCE(v_res.checkout_date, v_res.checkin_date, CURRENT_DATE);
    END IF;

    v_status := CASE WHEN v_due < CURRENT_DATE THEN 'overdue' ELSE 'pending' END;

    IF v_existing_id IS NOT NULL THEN
      UPDATE public.accounts_receivable
      SET amount = v_company_amt,
          client_id = v_client_id,
          debtor_type = 'company',
          debtor_name = COALESCE(v_bill_name, v_crm.trade_name, v_crm.legal_name),
          debtor_document = v_bill_document,
          due_date = v_due,
          issue_date = COALESCE(issue_date, v_issue),
          description = 'Reserva ' || v_res.reservation_code || ' — faturado ' ||
            COALESCE(v_crm.trade_name, v_crm.legal_name, '') ||
            ' (' || COALESCE(v_guest_name, v_res.guest_name, 'Hóspede') || ')',
          status = CASE
            WHEN paid_amount + 0.02 >= v_company_amt THEN 'paid'
            WHEN paid_amount > 0.02 THEN status
            ELSE v_status
          END,
          metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
            'billing_scope', 'company',
            'crm_company_id', v_res.crm_company_id,
            'billing_mode', v_res.billing_mode,
            'reservation_code', v_res.reservation_code,
            'company_portion', v_company_amt,
            'purchase_order', NULLIF(v_details ->> 'purchase_order', ''),
            'cost_center', NULLIF(v_details ->> 'cost_center', ''),
            'billing_notes', NULLIF(v_details ->> 'billing_notes', '')
          ),
          updated_at = NOW()
      WHERE id = v_existing_id;
      PERFORM public.recalculate_accounts_receivable_paid(v_existing_id);
      v_ar_id := v_existing_id;
      v_idempotent := true;
    ELSE
      INSERT INTO public.accounts_receivable (
        establishment_id,
        reservation_id,
        client_id,
        debtor_type,
        debtor_name,
        debtor_document,
        description,
        amount,
        paid_amount,
        due_date,
        issue_date,
        origin,
        type,
        status,
        metadata,
        created_by
      ) VALUES (
        v_res.establishment_id,
        v_res.id,
        v_client_id,
        'company',
        COALESCE(v_bill_name, v_crm.trade_name, v_crm.legal_name),
        v_bill_document,
        'Reserva ' || v_res.reservation_code || ' — faturado ' ||
          COALESCE(v_crm.trade_name, v_crm.legal_name, '') ||
          ' (' || COALESCE(v_guest_name, v_res.guest_name, 'Hóspede') || ')',
        v_company_amt,
        0,
        v_due,
        v_issue,
        'reservation',
        'reservation',
        v_status,
        jsonb_build_object(
          'billing_scope', 'company',
          'crm_company_id', v_res.crm_company_id,
          'billing_mode', v_res.billing_mode,
          'reservation_code', v_res.reservation_code,
          'company_portion', v_company_amt,
          'purchase_order', NULLIF(v_details ->> 'purchase_order', ''),
          'cost_center', NULLIF(v_details ->> 'cost_center', ''),
          'billing_notes', NULLIF(v_details ->> 'billing_notes', ''),
          'transferred_by', p_actor_id
        ),
        COALESCE(p_actor_id, v_res.created_by)
      )
      RETURNING id INTO v_ar_id;
    END IF;
  END IF;

  v_details := v_details || jsonb_build_object(
    'company_receivable_id', v_ar_id,
    'company_billing_status', 'invoiced',
    'transferred_at', NOW(),
    'company_portion', v_company_amt
  );

  UPDATE public.reservations
  SET billing_details = v_details,
      updated_at = NOW()
  WHERE id = v_res.id;

  RETURN jsonb_build_object(
    'receivable_id', v_ar_id,
    'amount', v_company_amt,
    'idempotent', v_idempotent,
    'company_billing_status', 'invoiced'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_accounts_receivable_for_reservation(p_res public.reservations)
RETURNS VOID
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_gross NUMERIC(12, 2);
  v_paid NUMERIC(12, 2);
  v_balance NUMERIC(12, 2);
  v_existing_id UUID;
  v_guest_name TEXT;
  v_bill_name TEXT;
  v_bill_document TEXT;
  v_debtor_type TEXT;
  v_bill_client UUID;
  v_status TEXT;
  v_due DATE;
  v_eps CONSTANT NUMERIC := 0.02;
  v_mode TEXT;
BEGIN
  IF is_parking_mirror_reservation(p_res) THEN
    RETURN;
  END IF;

  v_mode := COALESCE(p_res.billing_mode, 'prepaid');

  IF p_res.status = 'cancelled' THEN
    UPDATE public.accounts_receivable
    SET status = 'cancelled',
        updated_at = NOW()
    WHERE reservation_id = p_res.id
      AND origin = 'reservation'
      AND status <> 'cancelled';
    RETURN;
  END IF;

  IF p_res.status NOT IN ('confirmed', 'checkedin', 'checkedout', 'pending', 'unpaid') THEN
    RETURN;
  END IF;

  IF v_mode IN ('invoiced', 'mixed') THEN
    PERFORM public.sync_reservation_guest_receivable(p_res);
    RETURN;
  END IF;

  v_gross := COALESCE(reservation_gross_amount(p_res.id), 0);
  v_paid := COALESCE(p_res.paid_amount, 0);
  v_balance := GREATEST(0, ROUND(v_gross - v_paid, 2));
  v_due := COALESCE(p_res.checkin_date, CURRENT_DATE);
  v_bill_client := COALESCE(p_res.client_id, p_res.guest_id);

  v_debtor_type := CASE
    WHEN p_res.client_id IS NOT NULL AND p_res.client_id IS DISTINCT FROM p_res.guest_id THEN 'company'
    ELSE 'guest'
  END;

  SELECT full_name INTO v_guest_name
  FROM public.clients
  WHERE id = COALESCE(p_res.guest_id, p_res.client_id)
  LIMIT 1;

  SELECT full_name, document_number INTO v_bill_name, v_bill_document
  FROM public.clients
  WHERE id = v_bill_client
  LIMIT 1;

  SELECT id INTO v_existing_id
  FROM public.accounts_receivable
  WHERE reservation_id = p_res.id
    AND origin = 'reservation'
    AND status <> 'cancelled'
    AND COALESCE(metadata ->> 'billing_scope', 'guest') = 'guest'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_gross <= v_eps THEN
    RETURN;
  END IF;

  IF v_balance <= v_eps AND v_existing_id IS NULL THEN
    RETURN;
  END IF;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.accounts_receivable
    SET amount = v_gross,
        due_date = v_due,
        client_id = v_bill_client,
        debtor_type = v_debtor_type,
        debtor_name = COALESCE(v_bill_name, v_guest_name, p_res.guest_name, 'Hóspede'),
        debtor_document = v_bill_document,
        description = COALESCE(
          'Reserva ' || p_res.reservation_code || ' - ' || COALESCE(v_guest_name, p_res.guest_name, 'Hóspede'),
          description
        ),
        metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
          'billing_scope', 'guest',
          'reservation_code', p_res.reservation_code,
          'checkin_date', p_res.checkin_date,
          'checkout_date', p_res.checkout_date,
          'channel', p_res.channel,
          'gross_amount', v_gross,
          'reservation_paid', v_paid
        ),
        updated_at = NOW()
    WHERE id = v_existing_id;

    PERFORM recalculate_accounts_receivable_paid(v_existing_id);
    RETURN;
  END IF;

  IF v_balance <= v_eps THEN
    RETURN;
  END IF;

  IF v_paid > v_eps THEN
    v_status := 'partial';
  ELSE
    v_status := 'pending';
  END IF;
  IF v_due < CURRENT_DATE THEN
    v_status := 'overdue';
  END IF;

  INSERT INTO public.accounts_receivable (
    establishment_id,
    reservation_id,
    client_id,
    debtor_type,
    debtor_name,
    debtor_document,
    description,
    amount,
    paid_amount,
    due_date,
    issue_date,
    origin,
    type,
    status,
    metadata,
    created_by
  ) VALUES (
    p_res.establishment_id,
    p_res.id,
    v_bill_client,
    v_debtor_type,
    COALESCE(v_bill_name, v_guest_name, p_res.guest_name, 'Hóspede'),
    v_bill_document,
    COALESCE(
      'Reserva ' || p_res.reservation_code || ' - ' || COALESCE(v_guest_name, p_res.guest_name, 'Hóspede'),
      'Reserva ' || p_res.reservation_code
    ),
    v_gross,
    LEAST(v_paid, v_gross),
    v_due,
    CURRENT_DATE,
    'reservation',
    'reservation',
    v_status,
    jsonb_build_object(
      'billing_scope', 'guest',
      'reservation_code', p_res.reservation_code,
      'checkin_date', p_res.checkin_date,
      'checkout_date', p_res.checkout_date,
      'channel', p_res.channel,
      'gross_amount', v_gross,
      'reservation_paid', v_paid
    ),
    p_res.created_by
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.auto_transfer_billed_reservation_on_checkout()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF NEW.status = 'checkedout'
     AND OLD.status IS DISTINCT FROM NEW.status
     AND COALESCE(NEW.billing_mode, 'prepaid') IN ('invoiced', 'mixed')
  THEN
    v_result := public.transfer_reservation_to_receivable(NEW.id, NEW.created_by);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_transfer_billed_reservation_on_checkout ON public.reservations;
CREATE TRIGGER trigger_transfer_billed_reservation_on_checkout
  AFTER UPDATE OF status ON public.reservations
  FOR EACH ROW
  EXECUTE FUNCTION public.auto_transfer_billed_reservation_on_checkout();

COMMENT ON FUNCTION public.transfer_reservation_to_receivable IS
  'Checkout City Ledger: cria/atualiza AR empresa (billing_scope=company). Idempotente. Não altera paid_amount da reserva.';

GRANT EXECUTE ON FUNCTION public.transfer_reservation_to_receivable(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reservation_billing_split_amounts(UUID) TO authenticated, service_role;