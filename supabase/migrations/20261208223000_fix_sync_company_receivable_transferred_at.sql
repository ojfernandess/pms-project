-- Corrige CASE timestamptz vs text em billing_details.transferred_at (migration 20261208210000).

CREATE OR REPLACE FUNCTION public.sync_billed_reservation_company_receivable(
  p_reservation_id UUID,
  p_actor_id UUID DEFAULT NULL,
  p_finalize BOOLEAN DEFAULT FALSE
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
            'provisional', NOT p_finalize,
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

-- Backfill após corrigir a função (mesma lógica da 20261208220000)
DO $$
DECLARE
  v_id UUID;
  v_finalize BOOLEAN;
BEGIN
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