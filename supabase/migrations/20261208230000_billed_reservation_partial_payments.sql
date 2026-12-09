-- Pagamento parcial na reserva não refletia no AR empresa: recalculate ignorava paid_amount quando billing_scope=company.

CREATE OR REPLACE FUNCTION public.reservation_paid_allocated_to_scope(
  p_reservation_id UUID,
  p_scope TEXT
)
RETURNS NUMERIC(12, 2)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_res_paid NUMERIC(12, 2);
  v_guest NUMERIC(12, 2);
  v_company NUMERIC(12, 2);
  v_to_guest NUMERIC(12, 2);
BEGIN
  SELECT COALESCE(r.paid_amount, 0) INTO v_res_paid
  FROM public.reservations r
  WHERE r.id = p_reservation_id;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  v_res_paid := GREATEST(v_res_paid, 0);

  SELECT guest_amount, company_amount
  INTO v_guest, v_company
  FROM public.reservation_billing_split_amounts(p_reservation_id);

  v_guest := COALESCE(v_guest, 0);
  v_company := COALESCE(v_company, 0);

  v_to_guest := LEAST(v_res_paid, v_guest);

  IF p_scope = 'company' THEN
    RETURN LEAST(GREATEST(v_res_paid - v_to_guest, 0), v_company);
  END IF;

  RETURN v_to_guest;
END;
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
BEGIN
  SELECT * INTO v_ar FROM public.accounts_receivable WHERE id = p_ar_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_scope := COALESCE(v_ar.metadata ->> 'billing_scope', '');

  IF v_ar.reservation_id IS NOT NULL THEN
    IF v_scope = 'company' THEN
      v_res_paid := public.reservation_paid_allocated_to_scope(v_ar.reservation_id, 'company');
    ELSIF v_scope = 'guest' OR v_scope = '' THEN
      v_res_paid := public.reservation_paid_allocated_to_scope(v_ar.reservation_id, 'guest');
    ELSE
      SELECT COALESCE(paid_amount, 0) INTO v_res_paid
      FROM public.reservations
      WHERE id = v_ar.reservation_id;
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

-- Sempre recalcula paid_amount do título após upsert empresa (inclui INSERT)
CREATE OR REPLACE FUNCTION public.sync_billed_reservation_company_receivable(
  p_reservation_id UUID,
  p_actor_id UUID DEFAULT NULL,
  p_finalize BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
  v_billing_status TEXT;
BEGIN
  SELECT * INTO v_res FROM public.reservations WHERE id = p_reservation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reserva não encontrada';
  END IF;

  IF COALESCE(v_res.billing_mode, 'prepaid') NOT IN ('invoiced', 'mixed') THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'not_billed_mode');
  END IF;

  IF v_res.crm_company_id IS NULL THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'no_crm_company');
  END IF;

  IF v_res.status IN ('cancelled', 'no_show') THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'inactive_status');
  END IF;

  IF is_parking_mirror_reservation(v_res) THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'parking_mirror');
  END IF;

  SELECT company_amount INTO v_company_amt
  FROM public.reservation_billing_split_amounts(v_res.id);

  v_details := COALESCE(v_res.billing_details, '{}'::jsonb);
  v_existing_id := public.reservation_receivable_for_scope(v_res.id, 'company');
  v_billing_status := CASE WHEN p_finalize THEN 'invoiced' ELSE 'awaiting' END;

  IF COALESCE(v_company_amt, 0) <= v_eps THEN
    IF v_existing_id IS NOT NULL THEN
      v_idempotent := true;
      v_ar_id := v_existing_id;
    ELSE
      v_details := v_details || jsonb_build_object(
        'company_billing_status', 'nothing_to_invoice',
        'company_portion', COALESCE(v_company_amt, 0)
      );
      IF p_finalize THEN
        v_details := v_details || jsonb_build_object('transferred_at', to_jsonb(NOW()));
      END IF;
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
      RETURN jsonb_build_object('skipped', true, 'reason', 'no_billing_client');
    END IF;

    SELECT * INTO v_crm FROM public.crm_companies WHERE id = v_res.crm_company_id;

    SELECT full_name, document_number INTO v_bill_name, v_bill_document
    FROM public.clients WHERE id = v_client_id;

    SELECT full_name INTO v_guest_name
    FROM public.clients
    WHERE id = COALESCE(v_res.guest_id, v_res.client_id)
    LIMIT 1;

    v_issue := COALESCE(v_res.checkout_date, v_res.checkin_date, CURRENT_DATE);
    v_due := NULLIF(v_details ->> 'due_date', '')::date;
    IF v_due IS NULL AND NULLIF(v_details ->> 'payment_term_days', '') IS NOT NULL THEN
      v_due := COALESCE(v_res.checkout_date, v_res.checkin_date, CURRENT_DATE)
        + (NULLIF(v_details ->> 'payment_term_days', ''))::int;
    END IF;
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
          metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
            'billing_scope', 'company',
            'crm_company_id', v_res.crm_company_id,
            'billing_mode', v_res.billing_mode,
            'reservation_code', v_res.reservation_code,
            'company_portion', v_company_amt,
            'provisional', NOT p_finalize,
            'purchase_order', NULLIF(v_details ->> 'purchase_order', ''),
            'cost_center', NULLIF(v_details ->> 'cost_center', ''),
            'billing_notes', NULLIF(v_details ->> 'billing_notes', '')
          ),
          updated_at = NOW()
      WHERE id = v_existing_id;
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
          'provisional', NOT p_finalize,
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

  IF v_ar_id IS NOT NULL THEN
    PERFORM public.recalculate_accounts_receivable_paid(v_ar_id);
    SELECT status INTO v_status FROM public.accounts_receivable WHERE id = v_ar_id;
    IF v_status = 'partial' THEN
      v_billing_status := 'partial';
    ELSIF v_status = 'paid' THEN
      v_billing_status := CASE WHEN p_finalize THEN 'invoiced' ELSE 'received' END;
    END IF;
  END IF;

  v_details := v_details || jsonb_build_object(
    'company_receivable_id', v_ar_id,
    'company_billing_status', v_billing_status,
    'company_portion', v_company_amt
  );
  IF p_finalize THEN
    v_details := v_details || jsonb_build_object('transferred_at', to_jsonb(NOW()));
  END IF;

  UPDATE public.reservations
  SET billing_details = v_details,
      updated_at = NOW()
  WHERE id = v_res.id;

  RETURN jsonb_build_object(
    'receivable_id', v_ar_id,
    'amount', v_company_amt,
    'idempotent', v_idempotent,
    'company_billing_status', v_billing_status,
    'finalized', p_finalize
  );
END;
$$;

-- Recalcular títulos de reserva (empresa + hóspede)
DO $$
DECLARE
  v_ar_id UUID;
BEGIN
  FOR v_ar_id IN
    SELECT ar.id
    FROM public.accounts_receivable ar
    WHERE ar.reservation_id IS NOT NULL
      AND ar.status <> 'cancelled'
      AND ar.origin = 'reservation'
  LOOP
    PERFORM public.recalculate_accounts_receivable_paid(v_ar_id);
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION public.reservation_paid_allocated_to_scope(UUID, TEXT) TO authenticated, service_role;

COMMENT ON FUNCTION public.reservation_paid_allocated_to_scope IS
  'Aloca reservations.paid_amount entre guest_amount e company_amount (Reserva Faturada).';